import 'package:flutter/material.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'app_state.dart';
import 'leave_data.dart';
import 'theme.dart';
import 'widgets.dart';

/// One leave application, opened: what was asked, and everything that happened
/// to it — who it went to, who approved or refused at each level, when, and
/// what they wrote.
///
/// Before this a decided request could not be opened anywhere on the phone.
/// The approvals screen drew it as a card with the word "Answered" on it and
/// nothing to tap, so "who approved this?" had no answer — least of all for an
/// administrator looking at leave somebody else had signed off. The web's
/// counterpart is `features/leave/leave-request-dialog.tsx`; the two say the
/// same things in the same order.
///
/// It reads on opening rather than riding on the list: the chain is a second
/// table, and a list that carried every chain would pay for it on every card
/// nobody opens.

/* -------------------------------------------------------------------------- */
/* The trail                                                                  */
/* -------------------------------------------------------------------------- */

/// One level of a staff request's approval chain.
class LeaveTrailStep {
  const LeaveTrailStep({
    required this.level,
    required this.status,
    required this.role,
    this.approver,
    this.decider,
    this.at,
    this.note = '',
  });

  final int level;

  /// `pending`, `approved`, `rejected` or `skipped`.
  final String status;

  /// What the level is — "Reporting head", "HR".
  final String role;

  /// Who the level names, and who actually answered it. They differ when an
  /// administrator settled a level that named somebody else (0262's override).
  final String? approver, decider;
  final DateTime? at;
  final String note;

  /// The person behind the step: whoever decided it, else whoever it names,
  /// else its role.
  String get who => decider ?? approver ?? role;

  bool get onBehalf => decider != null && approver != null && decider != approver;
}

class LeaveTrail {
  const LeaveTrail({
    this.error,
    this.status = 'pending',
    this.type = '',
    this.from,
    this.to,
    this.days = 0,
    this.halfSession,
    this.reason = '',
    this.decisionNote = '',
    this.appliedAt,
    this.decidedBy,
    this.decidedAt,
    this.cancelledBy,
    this.cancelledAt,
    this.cancelReason = '',
    this.currentLevel,
    this.steps = const [],
  });

  /// Set when the request could not be read; everything else is then empty.
  final String? error;
  final String status, type, reason, decisionNote, cancelReason;
  final DateTime? from, to, appliedAt, decidedAt, cancelledAt;
  final double days;

  /// `first_half` / `second_half` for a half day, else null.
  final String? halfSession;
  final String? decidedBy, cancelledBy;
  final int? currentLevel;
  final List<LeaveTrailStep> steps;

  int get levels => steps.map((s) => s.level).toSet().length;

  String get statusLabel => switch (status) {
        'approved' => 'Approved',
        'rejected' => 'Not approved',
        'cancelled' => 'Withdrawn',
        _ => 'Waiting',
      };

  Tone get tone => switch (status) {
        'approved' => Tone.success,
        'rejected' => Tone.destructive,
        'cancelled' => Tone.neutral,
        _ => Tone.warning,
      };

  /// Who gave the final answer: the request's own decider, else whoever
  /// answered its highest level (by name, or by that level's role).
  String? get finalDecider {
    if (decidedBy != null) return decidedBy;
    final answered = steps.where((s) => s.status == 'approved' || s.status == 'rejected').toList()
      ..sort((a, b) => b.level.compareTo(a.level));
    return answered.isEmpty ? null : answered.first.who;
  }
}

/// Reads one request's trail. Every read is one the reader's own RLS already
/// allows — the applicant, anybody in its chain, the module's administrators —
/// and names a reader may not look up fall back to the level's role rather
/// than to a guess.
class LeaveHistory {
  LeaveHistory._();

  static SupabaseClient? get _c => AppState.I.client;

  static DateTime? _when(Object? v) {
    final s = (v ?? '').toString();
    return s.isEmpty ? null : DateTime.tryParse(s)?.toLocal();
  }

  static String _s(Object? v) => (v ?? '').toString().trim();
  static String? _sn(Object? v) {
    final s = _s(v);
    return s.isEmpty ? null : s;
  }

  static double _d(Object? v) =>
      v is num ? v.toDouble() : double.tryParse(_s(v)) ?? 0;

  /// Staff names by login (`profiles.id`), for who withdrew or cancelled.
  static Future<Map<String, String>> _namesByLogin(SupabaseClient c, Set<String> ids) async {
    ids.removeWhere((id) => id.isEmpty);
    if (ids.isEmpty) return const {};
    try {
      final rows = await c
          .from('staff')
          .select('profile_id, first_name, last_name')
          .inFilter('profile_id', ids.toList()) as List<dynamic>;
      return {
        for (final r in rows)
          _s((r as Map)['profile_id']):
              [_s(r['first_name']), _s(r['last_name'])].where((p) => p.isNotEmpty).join(' '),
      };
    } catch (_) {
      return const {};
    }
  }

  /// A colleague's leave, with its chain.
  static Future<LeaveTrail> staff(String id) async {
    final c = _c;
    if (c == null) return const LeaveTrail(error: 'Not signed in.');
    try {
      final row = await c
          .from('leave_requests')
          .select('id, leave_type, start_date, end_date, total_days, days, is_half_day, '
              'half_day_session, reason, status, current_level, decided_by, decided_at, '
              'decision_note, cancelled_at, cancelled_by, cancel_reason, created_at')
          .eq('id', id)
          .maybeSingle();
      if (row == null) {
        return const LeaveTrail(error: 'This application could not be found.');
      }
      final steps = await c
          .from('leave_request_approvals')
          .select('level, approver_role, approver_id, status, decided_by, decided_at, note')
          .eq('leave_request_id', id)
          .order('level') as List<dynamic>;
      final stepRows = [for (final s in steps) (s as Map).cast<String, dynamic>()];

      final names = await LeaveDesk.staffNames(c, {
        _s(row['decided_by']),
        for (final s in stepRows) ...[_s(s['approver_id']), _s(s['decided_by'])],
      });
      final byLogin = await _namesByLogin(c, {_s(row['cancelled_by'])});
      String? name(Object? id) => _sn(id) == null ? null : names[_s(id)];

      return LeaveTrail(
        status: _s(row['status']),
        type: _s(row['leave_type']),
        from: parseDate(row['start_date']),
        to: parseDate(row['end_date']),
        days: _d(row['total_days'] ?? row['days']),
        halfSession: row['is_half_day'] == true ? _sn(row['half_day_session']) : null,
        reason: _s(row['reason']),
        decisionNote: _s(row['decision_note']),
        appliedAt: _when(row['created_at']),
        decidedBy: name(row['decided_by']),
        decidedAt: _when(row['decided_at']),
        cancelledAt: _when(row['cancelled_at']),
        cancelledBy: byLogin[_s(row['cancelled_by'])],
        cancelReason: _s(row['cancel_reason']),
        currentLevel: row['current_level'] == null ? null : _d(row['current_level']).round(),
        steps: [
          for (final s in stepRows)
            LeaveTrailStep(
              level: _d(s['level']).round(),
              status: _s(s['status']),
              role: leaveApproverRoleLabel(_s(s['approver_role'])),
              approver: name(s['approver_id']),
              decider: name(s['decided_by']),
              at: _when(s['decided_at']),
              note: _s(s['note']),
            ),
        ],
      );
    } catch (e) {
      debugPrint('[leave history] staff $id failed: $e');
      return LeaveTrail(error: LeaveData.reason(e));
    }
  }

  /// A child's leave: no chain — the class teacher (or the office) answers it
  /// in one step.
  static Future<LeaveTrail> student(String id) async {
    final c = _c;
    if (c == null) return const LeaveTrail(error: 'Not signed in.');
    try {
      final row = await c
          .from('student_leave_requests')
          .select('id, leave_type, start_date, end_date, days, reason, status, decided_by, '
              'decided_at, decision_note, cancelled_at, cancelled_by, cancel_reason, created_at')
          .eq('id', id)
          .maybeSingle();
      if (row == null) {
        return const LeaveTrail(error: 'This application could not be found.');
      }
      final names = await LeaveDesk.staffNames(c, {_s(row['decided_by'])});
      final byLogin = await _namesByLogin(c, {_s(row['cancelled_by'])});
      return LeaveTrail(
        status: _s(row['status']),
        type: _s(row['leave_type']),
        from: parseDate(row['start_date']),
        to: parseDate(row['end_date']),
        days: _d(row['days']),
        reason: _s(row['reason']),
        decisionNote: _s(row['decision_note']),
        appliedAt: _when(row['created_at']),
        decidedBy: _sn(row['decided_by']) == null
            ? null
            : (names[_s(row['decided_by'])] ?? 'the class teacher'),
        decidedAt: _when(row['decided_at']),
        cancelledAt: _when(row['cancelled_at']),
        cancelledBy: byLogin[_s(row['cancelled_by'])],
        cancelReason: _s(row['cancel_reason']),
      );
    } catch (e) {
      debugPrint('[leave history] student $id failed: $e');
      return LeaveTrail(error: LeaveData.reason(e));
    }
  }
}

/* -------------------------------------------------------------------------- */
/* The sheet                                                                  */
/* -------------------------------------------------------------------------- */

const _months = [
  '', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/// "14 Oct 2026, 3:00 PM".
String leaveStamp(DateTime? t) {
  if (t == null) return '';
  final h = t.hour % 12 == 0 ? 12 : t.hour % 12;
  final m = t.minute.toString().padLeft(2, '0');
  return '${t.day} ${_months[t.month]} ${t.year}, $h:$m ${t.hour < 12 ? 'AM' : 'PM'}';
}

/// One line of the history.
class _Event {
  const _Event(this.icon, this.tone, this.title, {this.detail = '', this.at, this.note = ''});
  final IconData icon;
  final Tone tone;
  final String title, detail, note;
  final DateTime? at;
}

List<_Event> _eventsOf(LeaveTrail t, {required String applicant, required bool own}) {
  final events = <_Event>[
    _Event(Icons.send_outlined, Tone.brand, own ? 'You applied' : 'Applied by $applicant',
        at: t.appliedAt),
  ];
  final levels = t.levels;
  final steps = [...t.steps]..sort((a, b) => a.level.compareTo(b.level));

  for (final s in steps) {
    final where = levels > 1 ? 'Level ${s.level} of $levels' : 'Approval';
    final role = s.approver != null && s.role != 'Named approver' ? ' · ${s.role}' : '';
    final behalf = s.onBehalf ? ' · on behalf of ${s.approver}' : '';
    final detail = '$where$role$behalf';
    switch (s.status) {
      case 'approved':
        events.add(_Event(Icons.check_circle_outline, Tone.success, 'Approved by ${s.who}',
            detail: detail, at: s.at, note: s.note));
      case 'rejected':
        events.add(_Event(Icons.cancel_outlined, Tone.destructive, 'Not approved by ${s.who}',
            detail: detail, at: s.at, note: s.note));
      case 'pending' when t.status == 'pending':
        final here = s.level == t.currentLevel;
        events.add(_Event(
            here ? Icons.hourglass_top : Icons.radio_button_unchecked,
            here ? Tone.warning : Tone.neutral,
            here ? 'Waiting on ${s.approver ?? s.role}' : 'Next: ${s.approver ?? s.role}',
            detail: detail));
      default:
        // Skipped — an earlier level refused, so this one was never asked —
        // or still open on a request withdrawn before it got here.
        events.add(_Event(Icons.radio_button_unchecked, Tone.neutral,
            '${s.approver ?? s.role} · not reached',
            detail: detail));
    }
  }

  // Decided without a chain row: a child's leave, or staff leave granted
  // outright. Still says who.
  if (steps.isEmpty && (t.status == 'approved' || t.status == 'rejected')) {
    final ok = t.status == 'approved';
    events.add(_Event(
        ok ? Icons.check_circle_outline : Icons.cancel_outlined,
        ok ? Tone.success : Tone.destructive,
        '${ok ? 'Approved' : 'Not approved'}${t.decidedBy == null ? '' : ' by ${t.decidedBy}'}',
        at: t.decidedAt,
        note: t.decisionNote));
  }

  if (t.status == 'cancelled') {
    final wasApproved = t.decidedAt != null;
    final verb = wasApproved ? 'Leave cancelled' : 'Withdrawn';
    events.add(_Event(wasApproved ? Icons.event_busy_outlined : Icons.undo, Tone.neutral,
        t.cancelledBy == null ? verb : '$verb by ${t.cancelledBy}',
        at: t.cancelledAt, note: t.cancelReason));
  }
  return events;
}

/// Opens one request's details and history in a bottom sheet.
///
/// [kind] is `staff` or `student` — the two live in different tables. [who]
/// is the applicant's name as the list already knows it; [own] says it is the
/// reader's own application, which reads "You applied" (a Teacher may not
/// read the `staff` table, so her own name is not always to hand).
class LeaveHistorySheet extends StatefulWidget {
  const LeaveHistorySheet({
    super.key,
    required this.id,
    required this.kind,
    required this.who,
    required this.title,
    this.own = false,
    this.loader,
  });

  final String id, kind, who, title;
  final bool own;

  /// For tests: what to read instead of the server.
  final Future<LeaveTrail> Function()? loader;

  static Future<void> open(
    BuildContext context, {
    required String id,
    required String kind,
    required String who,
    required String title,
    bool own = false,
  }) =>
      showModalBottomSheet<void>(
        context: context,
        backgroundColor: Colors.transparent,
        isScrollControlled: true,
        useSafeArea: true,
        builder: (_) => LeaveHistorySheet(id: id, kind: kind, who: who, title: title, own: own),
      );

  @override
  State<LeaveHistorySheet> createState() => _LeaveHistorySheetState();
}

class _LeaveHistorySheetState extends State<LeaveHistorySheet> {
  // Read once, when the sheet opens — not again on every rebuild.
  late final Future<LeaveTrail> _future = widget.loader?.call() ??
      (widget.kind == 'student'
          ? LeaveHistory.student(widget.id)
          : LeaveHistory.staff(widget.id));

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Container(
      constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.88),
      decoration: BoxDecoration(
        color: c.card,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      ),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        const SizedBox(height: 12),
        Container(
          width: 38,
          height: 4,
          decoration: BoxDecoration(color: c.hairline, borderRadius: BorderRadius.circular(99)),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 14, 12, 4),
          child: Row(children: [
            Container(
              width: 36,
              height: 36,
              decoration: BoxDecoration(
                  color: c.toneBg[Tone.brand], borderRadius: BorderRadius.circular(11)),
              child: Icon(Icons.history, size: 19, color: c.tone[Tone.brand]),
            ),
            const SizedBox(width: 11),
            Expanded(
              child: Text(widget.title,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
            ),
            IconButton(
              tooltip: 'Close',
              onPressed: () => Navigator.of(context).maybePop(),
              icon: Icon(Icons.close, size: 20, color: c.faint),
            ),
          ]),
        ),
        Flexible(
          child: FutureBuilder<LeaveTrail>(
            future: _future,
            builder: (context, snap) {
              if (!snap.hasData) {
                return const Padding(
                  padding: EdgeInsets.all(36),
                  child: Center(child: CircularProgressIndicator()),
                );
              }
              final t = snap.data!;
              if (t.error != null) {
                return Padding(
                  padding: const EdgeInsets.fromLTRB(20, 8, 20, 28),
                  child: Text(t.error!,
                      style: TextStyle(fontSize: 13, height: 1.45, color: c.muted)),
                );
              }
              return SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(20, 6, 20, 24),
                child: LeaveTrailView(trail: t, applicant: widget.who, own: widget.own),
              );
            },
          ),
        ),
      ]),
    );
  }
}

/// The body of the sheet: the facts, then the history. Separate so a test can
/// build it from a fixture without a server.
class LeaveTrailView extends StatelessWidget {
  const LeaveTrailView({super.key, required this.trail, required this.applicant, this.own = false});

  final LeaveTrail trail;
  final String applicant;
  final bool own;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final t = trail;
    final decided = t.status == 'approved' || t.status == 'rejected';
    final events = _eventsOf(t, applicant: applicant, own: own);

    Widget fact(String label, Widget value) => Padding(
          padding: const EdgeInsets.only(bottom: 11),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(label, style: TextStyle(fontSize: 11.5, color: c.faint)),
            const SizedBox(height: 3),
            value,
          ]),
        );
    Text strong(String s) =>
        Text(s, style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600, color: c.ink));

    final span = t.halfSession == null
        ? daysLabel(t.days)
        : '½ day · ${t.halfSession == 'first_half' ? '1st' : '2nd'} half';

    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Container(
        width: double.infinity,
        padding: const EdgeInsets.fromLTRB(14, 13, 14, 2),
        decoration: BoxDecoration(
          color: c.canvas,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: c.hairline),
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Expanded(
              child: fact('Leave', strong(t.type.isEmpty ? 'Leave' : t.type)),
            ),
            const SizedBox(width: 10),
            Pill(t.statusLabel, tone: t.tone, dot: t.status == 'pending'),
          ]),
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Expanded(child: fact('Dates', strong(dateRange(t.from, t.to)))),
            const SizedBox(width: 10),
            Expanded(child: fact('Days', strong(span))),
          ]),
          fact('Applied', strong(leaveStamp(t.appliedAt))),
          if (decided)
            fact(
              t.status == 'approved' ? 'Approved by' : 'Decided by',
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                strong(t.finalDecider ?? '—'),
                if (t.decidedAt != null)
                  Text(leaveStamp(t.decidedAt),
                      style: TextStyle(fontSize: 11.5, color: c.muted)),
              ]),
            ),
          fact(
            'Reason',
            Text(t.reason.isEmpty ? 'No reason given.' : t.reason,
                style: TextStyle(
                    fontSize: 13, height: 1.45, color: t.reason.isEmpty ? c.faint : c.ink)),
          ),
          if (t.decisionNote.isNotEmpty)
            fact(
              'Decision note',
              Text('“${t.decisionNote}”',
                  style: TextStyle(fontSize: 13, height: 1.45, color: c.ink)),
            ),
        ]),
      ),
      const SizedBox(height: 18),
      Row(children: [
        Icon(Icons.history, size: 15, color: c.faint),
        const SizedBox(width: 6),
        Text('HISTORY',
            style: TextStyle(
                fontSize: 11.5, fontWeight: FontWeight.w700, letterSpacing: 0.8, color: c.faint)),
      ]),
      const SizedBox(height: 12),
      for (var i = 0; i < events.length; i++)
        _EventRow(event: events[i], last: i == events.length - 1),
    ]);
  }
}

class _EventRow extends StatelessWidget {
  const _EventRow({required this.event, required this.last});
  final _Event event;
  final bool last;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final e = event;
    final sub = [if (e.detail.isNotEmpty) e.detail, if (e.at != null) leaveStamp(e.at)].join(' · ');
    return IntrinsicHeight(
      child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        SizedBox(
          width: 32,
          child: Column(children: [
            Container(
              width: 30,
              height: 30,
              decoration: BoxDecoration(color: c.toneBg[e.tone], shape: BoxShape.circle),
              child: Icon(e.icon, size: 16, color: c.tone[e.tone]),
            ),
            if (!last)
              Expanded(child: Container(width: 1.5, color: c.hairline)),
          ]),
        ),
        const SizedBox(width: 11),
        Expanded(
          child: Padding(
            padding: EdgeInsets.only(top: 5, bottom: last ? 0 : 16),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(e.title,
                  style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600, color: c.ink)),
              if (sub.isNotEmpty) ...[
                const SizedBox(height: 2),
                Text(sub, style: TextStyle(fontSize: 11.5, height: 1.35, color: c.muted)),
              ],
              if (e.note.isNotEmpty) ...[
                const SizedBox(height: 7),
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 8),
                  decoration: BoxDecoration(
                    color: c.canvas,
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Text('“${e.note}”',
                      style: TextStyle(fontSize: 12.5, height: 1.45, color: c.ink)),
                ),
              ],
            ]),
          ),
        ),
      ]),
    );
  }
}

/// The History button a leave card carries: a clock and the word, small.
class LeaveHistoryButton extends StatelessWidget {
  const LeaveHistoryButton({super.key, required this.onTap});
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Semantics(
      button: true,
      label: 'Details and history',
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(99),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 5),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            Icon(Icons.history, size: 16, color: c.brandInk),
            const SizedBox(width: 4),
            Text('History',
                style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: c.brandInk)),
          ]),
        ),
      ),
    );
  }
}
