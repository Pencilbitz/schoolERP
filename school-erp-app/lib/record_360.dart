import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import 'app_state.dart';
import 'portal_data.dart' show rupees;
import 'record_data.dart';
import 'record_form.dart';
import 'theme.dart';
import 'web_parity.dart';
import 'widgets.dart';

/// A student's 360 and a colleague's 360 — the web's student page, on a phone.
///
/// ── What the student screen mirrors ────────────────────────────────────────
/// The web's `/students/[id]`: a header strip that says which child this is on
/// every tab, then Dashboard · Record · Documents · Health · Conduct · Notes ·
/// Siblings · Leave. The Dashboard answers the four questions somebody opens a
/// child's page for — attendance, money, paperwork, conduct — as tiles that
/// say in words, not only in colour, whether the answer is a problem. Every
/// figure comes from the server's `/api/mobile/students/overview`, built by the
/// web's own loaders, so the phone and the browser cannot quote two different
/// balances for one child.
///
/// ── What the staff screen adds ─────────────────────────────────────────────
/// The web's staff page is only the form. The phone's colleague 360 puts what
/// the school already holds about the person in front of it — attendance this
/// year, leave balances and requests, the sections they are class teacher of —
/// above the same record.
///
/// ── Changing a record ──────────────────────────────────────────────────────
/// "Edit" opens [RecordFormScreen], the school's own form, and only for a
/// login whose role may edit the page (`can(page, 'edit')`, the web's grant).
/// The server checks the same grant again on save.
///
/// ── When the server is older than the app ──────────────────────────────────
/// The 360 needs routes a site deploy adds. An app that reaches a site without
/// them falls back to the basic record this screen replaced, rather than to an
/// error, so the update order between the two does not matter.

String _s(Object? v) => v == null ? '' : v.toString().trim();
num _n(Object? v) => v is num ? v : num.tryParse(_s(v)) ?? 0;
List<Map<String, dynamic>> _list(Object? v) => [
      if (v is List)
        for (final e in v)
          if (e is Map) e.cast<String, dynamic>(),
    ];
Map<String, dynamic> _map(Object? v) => v is Map ? v.cast<String, dynamic>() : const {};

String _days(num v) => v == v.roundToDouble() ? v.round().toString() : v.toStringAsFixed(1);

// ═══════════════════════════ Student 360 ═══════════════════════════

class Student360Screen extends StatefulWidget {
  const Student360Screen({super.key, required this.id, required this.name, this.preloaded});
  final String id, name;

  /// An answer to draw instead of asking the server — tests only.
  @visibleForTesting
  final Loaded360? preloaded;

  @override
  State<Student360Screen> createState() => _Student360ScreenState();
}

class _Student360ScreenState extends State<Student360Screen> {
  Loaded360? _res;
  String _tab = 'dashboard';

  @override
  void initState() {
    super.initState();
    if (widget.preloaded != null) {
      _res = widget.preloaded;
    } else {
      _load();
    }
  }

  Future<void> _load() async {
    final res = await RecordApi.studentOverview(widget.id);
    if (mounted) setState(() => _res = res);
  }

  Future<void> _edit(String name) async {
    final saved = await Navigator.of(context).push<String>(MaterialPageRoute(
      builder: (_) => RecordFormScreen(kind: RecordKind.student, id: widget.id, name: name),
    ));
    if (saved != null && mounted) {
      // The list behind this screen reads the same row.
      AppState.I.studentRecords.remove(widget.id);
      setState(() => _res = null);
      await _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    final res = _res;
    final o = res?.overview;
    final student = _map(o?['student']);
    final name = _s(student['name']).isEmpty ? widget.name : _s(student['name']);
    final mayEdit = AppState.I.can('students', 'edit');

    return SRScaffold(
      header: PageHead(
        title: name.isEmpty ? 'Student' : name,
        sub: 'Student 360 · what the school holds',
        glyph: 'students',
        trailing: o != null && mayEdit
            ? _EditButton(onTap: () => _edit(name))
            : null,
      ),
      children: [
        if (res == null)
          const _Loading('Reading the record…')
        else if (o == null)
          ..._fallback(context, res, StudentRecord(studentId: widget.id))
        else ...[
          _StudentHeader(o: o),
          if (o['exit'] != null) ...[
            const SizedBox(height: 12),
            _Notice(
              icon: Icons.logout,
              tone: Tone.warning,
              text: _map(o['exit'])['status'] == 'requested'
                  ? 'This student is leaving. The request is waiting for approval.'
                  : 'This student is leaving — approved; the transfer certificate has not been issued, so they are still on the roll.',
            ),
          ],
          const SizedBox(height: 14),
          _Tabs(
            value: _tab,
            onChanged: (t) => setState(() => _tab = t),
            tabs: [
              ('dashboard', 'Dashboard'),
              ('record', 'Record'),
              ('documents', _count('Documents', _map(o['counts'])['documentsOutstanding'])),
              ('health', 'Health'),
              ('conduct', _count('Conduct', _map(o['counts'])['incidentsOpen'])),
              ('notes', _count('Notes', _map(o['counts'])['notes'])),
              ('siblings', _count('Siblings', _list(o['siblings']).length + _list(o['externalSiblings']).length)),
              ('leave', _count('Leave', _list(o['leave']).length)),
            ],
          ),
          const SizedBox(height: 14),
          switch (_tab) {
            'record' => _RecordTab(groups: _list(o['record'])),
            'documents' => _DocumentsTab(rows: _list(o['documents'])),
            'health' => _HealthTab(health: _map(o['health'])),
            'conduct' => _ConductTab(rows: _list(o['incidents'])),
            'notes' => _NotesTab(rows: _list(o['notes'])),
            'siblings' => _SiblingsTab(o: o),
            'leave' => _StudentLeaveTab(rows: _list(o['leave'])),
            _ => _StudentDashboard(o: o, open: (t) => setState(() => _tab = t)),
          },
        ],
      ],
    );
  }
}

String _count(String label, Object? n) {
  final v = _n(n);
  return v > 0 ? '$label (${_days(v)})' : label;
}

List<Widget> _fallback(BuildContext context, Loaded360 res, Widget basic) {
  final c = context.sr;
  if (res.serverMissing) {
    return [
      Text('Showing the basic record. The full 360 arrives with the school\'s next server update.',
          style: TextStyle(fontSize: 11.5, color: c.faint)),
      const SizedBox(height: 10),
      basic,
    ];
  }
  return [
    SRCard(
      child: Text(res.error ?? 'Could not open the record.',
          style: TextStyle(fontSize: 13, color: c.muted, height: 1.4)),
    ),
  ];
}

class _StudentHeader extends StatelessWidget {
  const _StudentHeader({required this.o});
  final Map<String, dynamic> o;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final s = _map(o['student']);
    final status = _s(s['status']);
    final klass = _s(s['classSection']);
    final roll = _s(s['rollNo']);
    return SRCard(
      child: Row(children: [
        _Photo(url: _s(s['photoUrl']), name: _s(s['name']), size: 62),
        const SizedBox(width: 14),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(_s(s['name']),
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontSize: 16.5, fontWeight: FontWeight.w700)),
            const SizedBox(height: 2),
            Text(
                [klass.isEmpty ? 'Not assigned to a class' : klass, if (roll.isNotEmpty) 'Roll $roll'].join(' · '),
                style: TextStyle(fontSize: 12.5, color: c.muted)),
            const SizedBox(height: 6),
            Wrap(spacing: 6, runSpacing: 6, children: [
              if (_s(s['admissionNo']).isNotEmpty) Pill('Adm. ${_s(s['admissionNo'])}', tone: Tone.info),
              Pill(status == 'active' ? 'Active' : 'Inactive',
                  tone: status == 'active' ? Tone.success : Tone.neutral, dot: true),
              if (s['promoted'] == true) const Pill('Promoted', tone: Tone.warning),
            ]),
          ]),
        ),
      ]),
    );
  }
}

class _StudentDashboard extends StatelessWidget {
  const _StudentDashboard({required this.o, required this.open});
  final Map<String, dynamic> o;
  final void Function(String tab) open;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final att = _map(o['attendance']);
    final rate = att['rate'] == null ? null : _n(att['rate']);
    final fees = o['fees'] == null ? null : _map(o['fees']);
    final counts = _map(o['counts']);
    final docsOut = _n(counts['documentsOutstanding']);
    final docsReq = _n(counts['documentsRequired']);
    final incidents = _n(counts['incidentsOpen']);
    final student = _map(o['student']);

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      _TileGrid(tiles: [
        _Tile(
          icon: Icons.event_available_outlined,
          label: 'Attendance',
          value: rate == null ? '—' : '${_days(rate)}%',
          note: rate == null
              ? 'Nothing marked yet'
              : rate < 75
                  ? 'Below the 75% line · ${_days(_n(att['absent']))} absent'
                  : '${_days(_n(att['present']))} of ${_days(_n(att['working']))} working days',
          tone: rate == null ? Tone.neutral : (rate < 75 ? Tone.destructive : Tone.success),
        ),
        if (o['canSeeFees'] == true && fees != null)
          _Tile(
            icon: Icons.currency_rupee,
            label: 'Fee outstanding',
            value: rupees(_n(fees['balance'])),
            note: _n(fees['balance']) > 0
                ? '${rupees(_n(fees['received']))} of ${rupees(_n(fees['payable']))} received'
                : _n(fees['payable']) > 0
                    ? 'Fully collected'
                    : 'Nothing charged this year',
            tone: _n(fees['payable']) == 0
                ? Tone.neutral
                : (_n(fees['balance']) > 0 ? Tone.warning : Tone.success),
          )
        else
          const _Tile(
            icon: Icons.currency_rupee,
            label: 'Fee outstanding',
            value: 'Hidden',
            note: 'You are not allowed to see fees.',
            tone: Tone.neutral,
          ),
        _Tile(
          icon: Icons.assignment_late_outlined,
          label: 'Documents pending',
          value: _days(docsOut),
          note: docsOut > 0
              ? 'Required papers not collected'
              : docsReq > 0
                  ? 'The file is complete'
                  : 'No document is required of this class',
          tone: docsOut > 0 ? Tone.warning : (docsReq > 0 ? Tone.success : Tone.neutral),
          onTap: () => open('documents'),
        ),
        _Tile(
          icon: Icons.shield_outlined,
          label: 'Open incidents',
          value: _days(incidents),
          note: incidents > 0 ? 'Still awaiting an outcome' : 'Nothing open',
          tone: incidents > 0 ? Tone.destructive : Tone.success,
          onTap: () => open('conduct'),
        ),
      ]),
      const SizedBox(height: 14),
      _ToneCard(
        hue: _Hue.violet,
        icon: Icons.person_outline,
        title: 'About this student',
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          if (student['promoted'] == true) ...[
            _Notice(
              icon: Icons.warning_amber_rounded,
              tone: Tone.warning,
              text: 'Promoted out of this year, so this is history and cannot be edited.',
            ),
            const SizedBox(height: 12),
          ],
          _FactGrid(facts: _list(o['about'])),
          if (_s(o['address']).isNotEmpty) ...[
            Divider(height: 24, color: c.hairline),
            Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Icon(Icons.place_outlined, size: 17, color: c.muted),
              const SizedBox(width: 8),
              Expanded(child: Text(_s(o['address']), style: const TextStyle(fontSize: 13, height: 1.35))),
            ]),
          ],
        ]),
      ),
      const SizedBox(height: 14),
      _ToneCard(
        hue: _Hue.rose,
        icon: Icons.groups_outlined,
        title: 'Family & contacts',
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          if (_list(o['contacts']).isEmpty)
            Text('No family contact is on record.', style: TextStyle(fontSize: 13, color: c.muted)),
          for (final p in _list(o['contacts'])) _ContactRow(person: p),
          if (_s(o['primaryContact']).isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Text.rich(TextSpan(
                style: TextStyle(fontSize: 12, color: c.muted),
                children: [
                  const TextSpan(text: 'Primary contact for this family: '),
                  TextSpan(
                      text: _s(o['primaryContact']),
                      style: TextStyle(fontWeight: FontWeight.w600, color: c.ink)),
                ],
              )),
            ),
        ]),
      ),
      const SizedBox(height: 14),
      _StandingCard(o: o, open: open),
      const SizedBox(height: 14),
      _FeeCard(o: o),
      const SizedBox(height: 14),
      _AttendanceCard(att: att),
    ]);
  }
}

class _StandingCard extends StatelessWidget {
  const _StandingCard({required this.o, required this.open});
  final Map<String, dynamic> o;
  final void Function(String tab) open;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final s = _map(o['student']);
    final inactive = o['inactive'] == null ? null : _map(o['inactive']);
    final history = _list(o['standingHistory']);
    final counts = _map(o['counts']);
    final siblings = _list(o['siblings']).length + _list(o['externalSiblings']).length;
    final leave = _list(o['leave']).length;
    final notes = _n(counts['notes']);
    return _ToneCard(
      hue: _Hue.teal,
      icon: Icons.verified_outlined,
      title: 'Standing',
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text('Status on the roll', style: TextStyle(fontSize: 11.5, color: c.muted)),
        const SizedBox(height: 2),
        Text(_s(s['standingLine']), style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600)),
        if (inactive != null) ...[
          const SizedBox(height: 10),
          Container(
            padding: const EdgeInsets.all(11),
            decoration: BoxDecoration(
              color: s['status'] == 'active' ? c.toneBg[Tone.warning] : c.toneBg[Tone.neutral],
              borderRadius: BorderRadius.circular(10),
            ),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              if (_s(inactive['label']).isNotEmpty)
                Text(_s(inactive['label']), style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
              if (_s(inactive['reason']).isNotEmpty)
                Text(_s(inactive['reason']), style: TextStyle(fontSize: 12.5, color: c.muted)),
              Text(_s(inactive['when']), style: TextStyle(fontSize: 11.5, color: c.muted)),
              if (_s(inactive['pendingNote']).isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Text(_s(inactive['pendingNote']),
                      style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600, color: c.tone[Tone.warning])),
                ),
            ]),
          ),
        ],
        if (history.isNotEmpty) ...[
          Divider(height: 22, color: c.hairline),
          Text('Standing history', style: TextStyle(fontSize: 11.5, color: c.muted, fontWeight: FontWeight.w600)),
          const SizedBox(height: 6),
          for (final h in history)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Container(
                  margin: const EdgeInsets.only(top: 5, right: 9),
                  width: 7,
                  height: 7,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: h['becameInactive'] == true ? c.faint : c.tone[Tone.success],
                  ),
                ),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(
                        '${h['becameInactive'] == true ? 'Marked inactive' : 'Made active again'} by '
                        '${_s(h['actor']).isEmpty ? 'a deleted user' : _s(h['actor'])}'
                        '${_s(h['role']).isEmpty ? '' : ' (${_s(h['role'])})'}',
                        style: const TextStyle(fontSize: 12.5)),
                    Text(_s(h['at']), style: TextStyle(fontSize: 11.5, color: c.muted)),
                    if (h['becameInactive'] == true && _s(h['summary']).isNotEmpty)
                      Text(_s(h['summary']), style: TextStyle(fontSize: 11.5, color: c.muted)),
                  ]),
                ),
              ]),
            ),
        ],
        Divider(height: 22, color: c.hairline),
        _Line('Class-Section', _s(s['classSection']).isEmpty ? '—' : _s(s['classSection'])),
        _Line('Class teacher', _s(o['classTeacher']).isEmpty ? 'Not assigned' : _s(o['classTeacher'])),
        _Line('Siblings linked', siblings > 0 ? '$siblings' : 'None',
            onTap: siblings > 0 ? () => open('siblings') : null),
        _Line('Leave requests', leave > 0 ? '$leave' : 'None', onTap: leave > 0 ? () => open('leave') : null),
        _Line('Notes on file', notes > 0 ? _days(notes) : 'None', onTap: notes > 0 ? () => open('notes') : null),
      ]),
    );
  }
}

class _FeeCard extends StatelessWidget {
  const _FeeCard({required this.o});
  final Map<String, dynamic> o;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final fees = o['fees'] == null ? null : _map(o['fees']);
    if (o['canSeeFees'] != true || fees == null) {
      return _ToneCard(
        hue: _Hue.amber,
        icon: Icons.currency_rupee,
        title: 'Fee',
        child: Text('You are not allowed to see this student\'s fees.',
            style: TextStyle(fontSize: 13, color: c.muted)),
      );
    }
    final payable = _n(fees['payable']);
    final balance = _n(fees['balance']);
    final share = _n(fees['collectedShare']);
    final heads = _list(fees['heads']);
    return _ToneCard(
      hue: _Hue.amber,
      icon: Icons.currency_rupee,
      title: 'Fee',
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(rupees(payable), style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w700)),
        Text('Total payable this year', style: TextStyle(fontSize: 11.5, color: c.muted)),
        // No meter where there is no ratio — an empty bar under "0% collected"
        // reads as "collected in full".
        if (payable > 0) ...[
          const SizedBox(height: 10),
          _Bar(value: share / 100, tone: balance > 0 ? Tone.warning : Tone.success),
          const SizedBox(height: 4),
          Text('${share.round()}% collected', style: TextStyle(fontSize: 11.5, color: c.muted)),
        ],
        const SizedBox(height: 10),
        _Line('Received', rupees(_n(fees['received'])), color: c.tone[Tone.success]),
        _Line('Still receivable', rupees(balance)),
        if (_n(fees['overdueAmount']) > 0)
          _Line('Overdue (${_days(_n(fees['overdueCount']))} instalments)', rupees(_n(fees['overdueAmount'])),
              color: c.tone[Tone.destructive]),
        if (_n(fees['lateFee']) > 0) _Line('Late fee', rupees(_n(fees['lateFee']))),
        if (_n(fees['refunded']) > 0) _Line('Refunded', rupees(_n(fees['refunded']))),
        if (heads.isNotEmpty) ...[
          Divider(height: 22, color: c.hairline),
          Text('By fee head', style: TextStyle(fontSize: 11.5, color: c.muted, fontWeight: FontWeight.w600)),
          const SizedBox(height: 6),
          for (final h in heads)
            Padding(
              padding: const EdgeInsets.only(bottom: 7),
              child: Row(children: [
                Expanded(
                  child: Text(_s(h['name']), style: const TextStyle(fontSize: 12.5), overflow: TextOverflow.ellipsis),
                ),
                Text(
                  _n(h['due']) > 0 ? '${rupees(_n(h['due']))} due' : 'Paid',
                  style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w600,
                    color: _n(h['due']) > 0 ? c.tone[Tone.warning] : c.tone[Tone.success],
                  ),
                ),
                const SizedBox(width: 8),
                Text('of ${rupees(_n(h['payable']))}', style: TextStyle(fontSize: 11.5, color: c.muted)),
              ]),
            ),
        ],
      ]),
    );
  }
}

class _AttendanceCard extends StatelessWidget {
  const _AttendanceCard({required this.att, this.title = 'Attendance', this.extra = const [], this.since});
  final Map<String, dynamic> att;
  final String title;
  final List<(String, num, Tone?)> extra;
  final String? since;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final working = _n(att['working']);
    final rate = att['rate'] == null ? null : _n(att['rate']);
    return _ToneCard(
      hue: _Hue.sky,
      icon: Icons.event_available_outlined,
      title: title,
      child: working == 0 || rate == null
          ? Text('Nothing has been marked yet${since == null ? '' : ' since $since'}.',
              style: TextStyle(fontSize: 13, color: c.muted))
          : Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Text('${_days(rate)}%', style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w700)),
              Text('Present across ${_days(working)} working days${since == null ? '' : ' since $since'}',
                  style: TextStyle(fontSize: 11.5, color: c.muted)),
              const SizedBox(height: 10),
              _Bar(value: rate / 100, tone: rate < 75 ? Tone.destructive : Tone.success),
              const SizedBox(height: 4),
              Text(rate < 75 ? 'Below the 75% line' : 'At or above the 75% line',
                  style: TextStyle(fontSize: 11.5, color: c.muted)),
              const SizedBox(height: 12),
              Row(children: [
                _Figure('Working', working),
                const SizedBox(width: 8),
                _Figure('Present', _n(att['present']), tone: Tone.success),
                const SizedBox(width: 8),
                _Figure('Absent', _n(att['absent']), tone: Tone.destructive),
                for (final (label, value, tone) in extra) ...[
                  const SizedBox(width: 8),
                  _Figure(label, value, tone: tone),
                ],
              ]),
              const SizedBox(height: 10),
              Text('Holidays are left out — they are not working days for anybody.',
                  style: TextStyle(fontSize: 11, color: c.faint)),
            ]),
    );
  }
}

// ─────────────────────────── Student tabs ───────────────────────────

class _RecordTab extends StatefulWidget {
  const _RecordTab({required this.groups});
  final List<Map<String, dynamic>> groups;

  @override
  State<_RecordTab> createState() => _RecordTabState();
}

class _RecordTabState extends State<_RecordTab> {
  // The web's form shows every field, filled in or not, and has no switch.
  // See `web_parity.dart`.
  bool _all = !appOnlyExtras;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    if (widget.groups.isEmpty) return const _Empty('The school\'s form has no fields to show.');
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Row(children: [
        Expanded(
          child: Text('The school\'s own form, as on the web.',
              style: TextStyle(fontSize: 12, color: c.muted)),
        ),
        if (appOnlyExtras) ...[
          Text('Show empty', style: TextStyle(fontSize: 12, color: c.muted)),
          Switch(value: _all, onChanged: (v) => setState(() => _all = v)),
        ],
      ]),
      const SizedBox(height: 6),
      for (final g in widget.groups) ...[
        Builder(builder: (context) {
          final fields = _list(g['fields']);
          final filled = [for (final f in fields) if (_s(f['value']).isNotEmpty) f];
          final shown = _all ? fields : filled;
          final empty = fields.length - filled.length;
          return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            if (shown.isEmpty)
              _SectionLabel(_s(g['title']), trailing: '$empty not filled in')
            else
              FactGroup(
                title: _s(g['title']),
                facts: [for (final f in shown) Fact(_s(f['label']), f['value']?.toString())],
              ),
            if (!_all && empty > 0 && shown.isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(top: 6, left: 2),
                child: Text('$empty more not filled in', style: TextStyle(fontSize: 11, color: c.faint)),
              ),
            const SizedBox(height: 16),
          ]);
        }),
      ],
    ]);
  }
}

class _DocumentsTab extends StatelessWidget {
  const _DocumentsTab({required this.rows});
  final List<Map<String, dynamic>> rows;

  static const _groups = [
    ('admission', 'Admission documents', 'What the family handed over before the seat was confirmed.'),
    ('student', 'Student documents', 'What this file is expected to contain now the child is enrolled.'),
    ('other', 'Also on file', 'Attached against this child alone, on neither checklist.'),
  ];

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    if (rows.isEmpty) {
      return const _Empty('No document is asked for or on file. A school sets its checklist on the web.');
    }
    final collected = rows.where((r) => r['status'] == 'collected').length;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text('$collected of ${rows.length} collected', style: TextStyle(fontSize: 12, color: c.muted)),
      const SizedBox(height: 10),
      for (final (key, title, blurb) in _groups)
        if (rows.any((r) => r['group'] == key)) ...[
          _SectionLabel(title, sub: blurb),
          SRCard(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
            child: Column(children: [
              for (final (i, r) in rows.where((r) => r['group'] == key).indexed) ...[
                if (i > 0) Divider(height: 1, color: c.hairline),
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 10),
                  child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(_s(r['name']), style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600)),
                        if (r['required'] == true)
                          Text('Required', style: TextStyle(fontSize: 11, color: c.tone[Tone.warning])),
                        if (_s(r['note']).isNotEmpty)
                          Text(_s(r['note']), style: TextStyle(fontSize: 12, color: c.muted)),
                        if (_s(r['issuedOn']).isNotEmpty || _s(r['expiresOn']).isNotEmpty)
                          Text(
                            [
                              if (_s(r['issuedOn']).isNotEmpty) 'Issued ${_s(r['issuedOn'])}',
                              if (_s(r['expiresOn']).isNotEmpty) 'Expires ${_s(r['expiresOn'])}',
                            ].join(' · '),
                            style: TextStyle(fontSize: 11.5, color: c.faint),
                          ),
                      ]),
                    ),
                    const SizedBox(width: 8),
                    switch (_s(r['status'])) {
                      'collected' => const Pill('Collected', tone: Tone.success),
                      'soft_copy' => const Pill('Soft copy', tone: Tone.info),
                      _ => const Pill('Pending', tone: Tone.warning),
                    },
                  ]),
                ),
              ],
            ]),
          ),
          const SizedBox(height: 16),
        ],
    ]);
  }
}

class _HealthTab extends StatelessWidget {
  const _HealthTab({required this.health});
  final Map<String, dynamic> health;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final medical = _list(health['medical']);
    final checkups = _list(health['checkups']);
    final visits = _list(health['nurseVisits']);
    final shots = _list(health['immunizations']);
    final clinic = health['canSeeClinic'] == true;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      _SectionLabel('Standing medical facts'),
      SRCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          for (final f in medical)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Expanded(child: Text(_s(f['label']), style: TextStyle(fontSize: 12.5, color: c.muted))),
                const SizedBox(width: 10),
                Flexible(
                  child: Text(
                    _s(f['value']).isEmpty ? 'Not asked' : _s(f['value']),
                    textAlign: TextAlign.right,
                    style: TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                      fontStyle: _s(f['value']).isEmpty ? FontStyle.italic : FontStyle.normal,
                      color: _s(f['value']).isEmpty
                          ? c.faint
                          : (f['critical'] == true && _s(f['value']) != 'No' ? c.tone[Tone.destructive] : c.ink),
                    ),
                  ),
                ),
              ]),
            ),
        ]),
      ),
      const SizedBox(height: 16),
      _SectionLabel('Health checkups', trailing: checkups.isEmpty ? 'None recorded' : null),
      for (final k in checkups)
        _ListCard(
          title: _s(k['on']),
          lines: [
            [
              if (k['heightCm'] != null) 'Height ${_s(k['heightCm'])} cm',
              if (k['weightKg'] != null) 'Weight ${_s(k['weightKg'])} kg',
            ].join(' · '),
            if (_s(k['vision']).isNotEmpty) 'Vision ${_s(k['vision'])}',
            if (_s(k['hearing']).isNotEmpty) 'Hearing ${_s(k['hearing'])}',
            if (_s(k['dental']).isNotEmpty) 'Dental: ${_s(k['dental'])}',
            [
              if (_s(k['bp']).isNotEmpty) 'BP ${_s(k['bp'])}',
              if (k['pulse'] != null) 'Pulse ${_s(k['pulse'])}',
            ].join(' · '),
            if (_s(k['remarks']).isNotEmpty) _s(k['remarks']),
          ],
        ),
      const SizedBox(height: 16),
      _SectionLabel('Sick-room visits', trailing: clinic && visits.isEmpty ? 'None recorded' : null),
      if (!clinic)
        const _Empty('Sick-room visits and vaccinations need the Health permission.')
      else
        for (final v in visits)
          _ListCard(
            title: _s(v['at']),
            pill: Pill(_s(v['severity']).isEmpty ? 'Visit' : _cap(_s(v['severity'])),
                tone: v['severity'] == 'major'
                    ? Tone.destructive
                    : v['severity'] == 'moderate'
                        ? Tone.warning
                        : Tone.neutral),
            lines: [
              if (_s(v['symptoms']).isNotEmpty) _s(v['symptoms']),
              if (_s(v['temperature']).isNotEmpty) 'Temperature ${_s(v['temperature'])}',
              if (_s(v['actionTaken']).isNotEmpty) 'Action: ${_s(v['actionTaken'])}',
              if ((v['medicines'] as List?)?.isNotEmpty ?? false)
                'Given: ${(v['medicines'] as List).join(', ')}',
              if (_s(v['outcome']).isNotEmpty) _s(v['outcome']),
            ],
          ),
      if (clinic) ...[
        const SizedBox(height: 16),
        _SectionLabel('Vaccinations', trailing: shots.isEmpty ? 'None recorded' : null),
        for (final s in shots)
          _ListCard(
            title: _s(s['vaccine']),
            lines: [
              'Given ${_s(s['given'])}',
              if (_s(s['nextDue']).isNotEmpty) 'Next due ${_s(s['nextDue'])}',
              if (_s(s['notes']).isNotEmpty) _s(s['notes']),
            ],
          ),
      ],
    ]);
  }
}

class _ConductTab extends StatelessWidget {
  const _ConductTab({required this.rows});
  final List<Map<String, dynamic>> rows;

  @override
  Widget build(BuildContext context) {
    if (rows.isEmpty) return const _Empty('Nothing is in the conduct register for this student.');
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      for (final r in rows)
        _ListCard(
          title: '${_s(r['category'])} · ${_s(r['on'])}',
          pill: r['open'] == true
              ? const Pill('Open', tone: Tone.destructive)
              : const Pill('Resolved', tone: Tone.success),
          lines: [
            'Severity: ${_s(r['severity'])}',
            _s(r['description']),
            if (_s(r['actionTaken']).isNotEmpty) 'Action taken: ${_s(r['actionTaken'])}',
            if (r['parentsInformed'] == true) 'Parents informed',
            if (_s(r['resolution']).isNotEmpty)
              'Resolved${_s(r['resolvedOn']).isEmpty ? '' : ' ${_s(r['resolvedOn'])}'}: ${_s(r['resolution'])}',
          ],
        ),
    ]);
  }
}

class _NotesTab extends StatelessWidget {
  const _NotesTab({required this.rows});
  final List<Map<String, dynamic>> rows;

  @override
  Widget build(BuildContext context) {
    if (rows.isEmpty) return const _Empty('No notes on file for this student.');
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      for (final r in rows)
        _ListCard(
          title: _s(r['on']),
          pill: Pill(_s(r['category']), tone: Tone.info),
          lines: [
            _s(r['body']),
            if (_s(r['author']).isNotEmpty) '— ${_s(r['author'])}',
          ],
        ),
    ]);
  }
}

class _SiblingsTab extends StatelessWidget {
  const _SiblingsTab({required this.o});
  final Map<String, dynamic> o;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final linked = _list(o['siblings']);
    final external = _list(o['externalSiblings']);
    if (linked.isEmpty && external.isEmpty) {
      return const _Empty(
          'No siblings recorded. Linking them lets a sibling concession and a family message find both children.');
    }
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (linked.isNotEmpty) ...[
        _SectionLabel('At this school'),
        SRCard(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
          child: Column(children: [
            for (final (i, s) in linked.indexed) ...[
              if (i > 0) Divider(height: 1, color: c.hairline),
              InkWell(
                onTap: () => Navigator.of(context).push(MaterialPageRoute(
                  builder: (_) => Student360Screen(id: _s(s['studentId']), name: _s(s['name'])),
                )),
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 10),
                  child: Row(children: [
                    _Photo(url: _s(s['photoUrl']), name: _s(s['name']), size: 38),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(_s(s['name']), style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600)),
                        Text(
                          [_s(s['classSection']), _s(s['admissionNo'])].where((e) => e.isNotEmpty).join(' · '),
                          style: TextStyle(fontSize: 12, color: c.muted),
                        ),
                      ]),
                    ),
                    Icon(Icons.chevron_right, size: 18, color: c.faint),
                  ]),
                ),
              ),
            ],
          ]),
        ),
        const SizedBox(height: 16),
      ],
      if (external.isNotEmpty) ...[
        _SectionLabel('Elsewhere'),
        for (final s in external)
          _ListCard(
            title: _s(s['name']),
            lines: [
              [_s(s['course']), _s(s['institution'])].where((e) => e.isNotEmpty).join(' · '),
            ],
          ),
      ],
    ]);
  }
}

class _StudentLeaveTab extends StatelessWidget {
  const _StudentLeaveTab({required this.rows});
  final List<Map<String, dynamic>> rows;

  @override
  Widget build(BuildContext context) {
    if (rows.isEmpty) return const _Empty('No leave has been asked for this student.');
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      for (final r in rows)
        _ListCard(
          title: _s(r['type']),
          pill: _statusPill(_s(r['status'])),
          lines: [
            '${_s(r['from'])} → ${_s(r['to'])} · ${_days(_n(r['days']))} day${_n(r['days']) == 1 ? '' : 's'}',
            if (_s(r['reason']).isNotEmpty) _s(r['reason']),
            if (_s(r['decidedBy']).isNotEmpty) 'Decided by ${_s(r['decidedBy'])}',
            if (_s(r['decisionNote']).isNotEmpty) _s(r['decisionNote']),
          ],
        ),
    ]);
  }
}

Pill _statusPill(String status) => switch (status) {
      'approved' => const Pill('Approved', tone: Tone.success),
      'rejected' => const Pill('Rejected', tone: Tone.destructive),
      'cancelled' => const Pill('Cancelled', tone: Tone.neutral),
      'pending' => const Pill('Pending', tone: Tone.warning),
      _ => Pill(_cap(status.replaceAll('_', ' ')), tone: Tone.info),
    };

String _cap(String s) => s.isEmpty ? s : s[0].toUpperCase() + s.substring(1);

// ═══════════════════════════ Staff 360 ═══════════════════════════

class Staff360Screen extends StatefulWidget {
  const Staff360Screen({super.key, required this.id, required this.name, this.preloaded});
  final String id, name;

  /// An answer to draw instead of asking the server — tests only.
  @visibleForTesting
  final Loaded360? preloaded;

  @override
  State<Staff360Screen> createState() => _Staff360ScreenState();
}

class _Staff360ScreenState extends State<Staff360Screen> {
  Loaded360? _res;
  // The web's staff page is the record form (`staff/[id]/page.tsx`), with no
  // dashboard or leave tab, so the record opens on the form. See
  // `web_parity.dart`.
  String _tab = appOnlyExtras ? 'dashboard' : 'record';

  @override
  void initState() {
    super.initState();
    if (widget.preloaded != null) {
      _res = widget.preloaded;
    } else {
      _load();
    }
  }

  Future<void> _load() async {
    final res = await RecordApi.staffOverview(widget.id);
    if (mounted) setState(() => _res = res);
  }

  Future<void> _edit(String name) async {
    final saved = await Navigator.of(context).push<String>(MaterialPageRoute(
      builder: (_) => RecordFormScreen(kind: RecordKind.staff, id: widget.id, name: name),
    ));
    if (saved != null && mounted) {
      setState(() => _res = null);
      await _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final res = _res;
    final o = res?.overview;
    final staff = _map(o?['staff']);
    final name = _s(staff['name']).isEmpty ? widget.name : _s(staff['name']);
    final mayEdit = AppState.I.can('staff', 'edit');

    return SRScaffold(
      header: PageHead(
        title: name.isEmpty ? 'Employee' : name,
        sub: 'Staff 360 · what the school holds',
        glyph: 'staff',
        trailing: o != null && mayEdit ? _EditButton(onTap: () => _edit(name)) : null,
      ),
      children: [
        if (res == null)
          const _Loading('Reading the record…')
        else if (o == null)
          ..._fallback(context, res, StaffRecord(staffId: widget.id))
        else ...[
          SRCard(
            child: Row(children: [
              _Photo(url: _s(staff['photoUrl']), name: name, size: 62),
              const SizedBox(width: 14),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(name, style: const TextStyle(fontSize: 16.5, fontWeight: FontWeight.w700)),
                  const SizedBox(height: 2),
                  Text(_s(staff['post']).isEmpty ? '—' : _s(staff['post']),
                      style: TextStyle(fontSize: 12.5, color: c.muted)),
                  const SizedBox(height: 6),
                  Wrap(spacing: 6, runSpacing: 6, children: [
                    if (_s(staff['employeeNo']).isNotEmpty) Pill(_s(staff['employeeNo']), tone: Tone.info),
                    Pill(staff['status'] == 'active' ? 'Active' : 'Relieved',
                        tone: staff['status'] == 'active' ? Tone.success : Tone.neutral, dot: true),
                  ]),
                ]),
              ),
            ]),
          ),
          if (o['exit'] != null) ...[
            const SizedBox(height: 12),
            _Notice(
              icon: Icons.logout,
              tone: Tone.warning,
              text: _map(o['exit'])['status'] == 'requested'
                  ? 'This person is leaving. The resignation is waiting for a decision.'
                  : 'This person is leaving — agreed'
                      '${_s(_map(o['exit'])['lastWorkingDay']).isEmpty ? '' : '; last working day ${_s(_map(o['exit'])['lastWorkingDay'])}'}.',
            ),
          ],
          const SizedBox(height: 14),
          _Tabs(
            value: _tab,
            onChanged: (t) => setState(() => _tab = t),
            tabs: [
              if (appOnlyExtras) ('dashboard', 'Dashboard'),
              ('record', 'Record'),
              if (appOnlyExtras) ('leave', _count('Leave', _list(o['leave']).length)),
              ('documents', _count('Documents', _list(o['documents']).length)),
            ],
          ),
          const SizedBox(height: 14),
          switch (_tab) {
            'record' => _RecordTab(groups: _list(o['record'])),
            'leave' => _StaffLeaveTab(o: o),
            'documents' => _StaffDocumentsTab(rows: _list(o['documents'])),
            _ => _StaffDashboard(o: o, open: (t) => setState(() => _tab = t)),
          },
        ],
      ],
    );
  }
}

class _StaffDashboard extends StatelessWidget {
  const _StaffDashboard({required this.o, required this.open});
  final Map<String, dynamic> o;
  final void Function(String tab) open;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final att = _map(o['attendance']);
    final rate = att['rate'] == null ? null : _n(att['rate']);
    final leave = _list(o['leave']);
    final pending = leave.where((l) => l['status'] == 'pending').length;
    final balances = _list(o['leaveBalances']);
    final available = balances.fold<num>(0, (sum, b) => sum + (b['available'] == null ? 0 : _n(b['available'])));
    final classes = [for (final k in (o['classes'] as List? ?? const [])) k.toString()];
    final docs = _list(o['documents']);

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      _TileGrid(tiles: [
        _Tile(
          icon: Icons.event_available_outlined,
          label: 'Attendance',
          value: rate == null ? '—' : '${_days(rate)}%',
          note: rate == null
              ? 'Nothing marked since ${_s(att['since'])}'
              : '${_days(_n(att['present']))} of ${_days(_n(att['working']))} days · ${_days(_n(att['late']))} late',
          tone: rate == null ? Tone.neutral : (rate < 75 ? Tone.destructive : Tone.success),
        ),
        _Tile(
          icon: Icons.beach_access_outlined,
          label: 'Leave available',
          value: balances.isEmpty ? '—' : _days(available),
          note: pending > 0
              ? '$pending request${pending == 1 ? '' : 's'} waiting'
              : balances.isEmpty
                  ? 'No leave policy applies'
                  : 'days across ${balances.length} types',
          tone: pending > 0 ? Tone.warning : Tone.neutral,
          onTap: () => open('leave'),
        ),
        _Tile(
          icon: Icons.class_outlined,
          label: 'Class teacher of',
          value: '${classes.length}',
          note: classes.isEmpty ? 'No section of their own' : classes.join(', '),
          tone: classes.isEmpty ? Tone.neutral : Tone.info,
        ),
        _Tile(
          icon: Icons.folder_outlined,
          label: 'Documents',
          value: '${docs.length}',
          note: docs.isEmpty ? 'Nothing on file' : 'on file',
          tone: Tone.neutral,
          onTap: () => open('documents'),
        ),
      ]),
      const SizedBox(height: 14),
      _ToneCard(
        hue: _Hue.violet,
        icon: Icons.person_outline,
        title: 'About',
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          _FactGrid(facts: _list(o['about'])),
          if (_s(o['address']).isNotEmpty) ...[
            Divider(height: 24, color: c.hairline),
            Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Icon(Icons.place_outlined, size: 17, color: c.muted),
              const SizedBox(width: 8),
              Expanded(child: Text(_s(o['address']), style: const TextStyle(fontSize: 13, height: 1.35))),
            ]),
          ],
        ]),
      ),
      const SizedBox(height: 14),
      _ToneCard(
        hue: _Hue.rose,
        icon: Icons.contact_phone_outlined,
        title: 'Reaching them',
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          if (_list(o['contacts']).isEmpty)
            Text('No number or email is on record.', style: TextStyle(fontSize: 13, color: c.muted)),
          for (final p in _list(o['contacts'])) _ContactRow(person: p),
        ]),
      ),
      const SizedBox(height: 14),
      _AttendanceCard(
        att: att,
        title: 'Attendance this year',
        since: _s(att['since']).isEmpty ? null : _s(att['since']),
        extra: [('Leave', _n(att['leave']), Tone.info), ('Late', _n(att['late']), Tone.warning)],
      ),
      const SizedBox(height: 14),
      _ToneCard(
        hue: _Hue.teal,
        icon: Icons.beach_access_outlined,
        title: 'Leave balance',
        child: balances.isEmpty
            ? Text('No leave policy gives this person a balance.', style: TextStyle(fontSize: 13, color: c.muted))
            : Column(children: [
                for (final b in balances)
                  _Line(_s(b['name']), b['available'] == null ? 'Unlimited' : '${_days(_n(b['available']))} days'),
              ]),
      ),
      if (o['canSeePayroll'] != true) ...[
        const SizedBox(height: 10),
        Text('Payroll and bank details need the Payroll permission, and Aadhaar is never shown on a phone.',
            style: TextStyle(fontSize: 11, color: c.faint)),
      ],
    ]);
  }
}

class _StaffLeaveTab extends StatelessWidget {
  const _StaffLeaveTab({required this.o});
  final Map<String, dynamic> o;

  @override
  Widget build(BuildContext context) {
    final rows = _list(o['leave']);
    if (rows.isEmpty) return const _Empty('No leave requests on record.');
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      for (final r in rows)
        _ListCard(
          title: _s(r['type']),
          pill: _statusPill(_s(r['status'])),
          lines: [
            '${_s(r['from'])} → ${_s(r['to'])} · ${_days(_n(r['days']))} day${_n(r['days']) == 1 ? '' : 's'}',
            if (_s(r['reason']).isNotEmpty) _s(r['reason']),
            if (_s(r['decisionNote']).isNotEmpty) _s(r['decisionNote']),
          ],
        ),
    ]);
  }
}

class _StaffDocumentsTab extends StatelessWidget {
  const _StaffDocumentsTab({required this.rows});
  final List<Map<String, dynamic>> rows;

  @override
  Widget build(BuildContext context) {
    if (rows.isEmpty) return const _Empty('No documents are on file. They are uploaded on the web.');
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      for (final r in rows)
        _ListCard(
          title: _s(r['name']),
          lines: [
            [_s(r['type']), if (_s(r['uploadedOn']).isNotEmpty) 'Uploaded ${_s(r['uploadedOn'])}']
                .where((e) => e.isNotEmpty)
                .join(' · '),
          ],
        ),
    ]);
  }
}

// ═══════════════════════════ Building blocks ═══════════════════════════

class _EditButton extends StatelessWidget {
  const _EditButton({required this.onTap});
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return TextButton.icon(
      onPressed: onTap,
      style: TextButton.styleFrom(foregroundColor: c.brandInk),
      icon: const Icon(Icons.edit_outlined, size: 17),
      label: const Text('Edit'),
    );
  }
}

class _Loading extends StatelessWidget {
  const _Loading(this.text);
  final String text;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return SRCard(
      child: Row(children: [
        SizedBox(width: 15, height: 15, child: CircularProgressIndicator(strokeWidth: 2, color: c.brandSolid)),
        const SizedBox(width: 11),
        Text(text, style: TextStyle(fontSize: 13, color: c.muted)),
      ]),
    );
  }
}

class _Empty extends StatelessWidget {
  const _Empty(this.text);
  final String text;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return SRCard(child: Text(text, style: TextStyle(fontSize: 13, color: c.muted, height: 1.4)));
  }
}

class _Notice extends StatelessWidget {
  const _Notice({required this.icon, required this.tone, required this.text});
  final IconData icon;
  final Tone tone;
  final String text;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: c.toneBg[tone],
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: c.tone[tone]!.withValues(alpha: 0.35)),
      ),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Icon(icon, size: 17, color: c.tone[tone]),
        const SizedBox(width: 9),
        Expanded(child: Text(text, style: TextStyle(fontSize: 12.5, height: 1.35, color: c.tone[tone]))),
      ]),
    );
  }
}

class _Photo extends StatelessWidget {
  const _Photo({required this.url, required this.name, required this.size});
  final String url, name;
  final double size;

  @override
  Widget build(BuildContext context) {
    final initials = Avatar(AppState.initialsOf(name.isEmpty ? '?' : name), size: size);
    if (url.isEmpty) return initials;
    return ClipRRect(
      borderRadius: BorderRadius.circular(size * 0.3),
      child: Image.network(
        url,
        width: size,
        height: size,
        fit: BoxFit.cover,
        errorBuilder: (_, _, _) => initials,
      ),
    );
  }
}

class _Tabs extends StatelessWidget {
  const _Tabs({required this.value, required this.onChanged, required this.tabs});
  final String value;
  final ValueChanged<String> onChanged;
  final List<(String, String)> tabs;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: Row(children: [
        for (final (key, label) in tabs) ...[
          GestureDetector(
            onTap: () => onChanged(key),
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 160),
              padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 8),
              decoration: BoxDecoration(
                color: key == value ? c.brandSolid : c.card,
                borderRadius: BorderRadius.circular(99),
                border: Border.all(color: key == value ? c.brandSolid : c.hairline),
              ),
              child: Text(label,
                  style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w600,
                    color: key == value ? Colors.white : c.ink,
                  )),
            ),
          ),
          const SizedBox(width: 7),
        ],
      ]),
    );
  }
}

class _Tile {
  const _Tile({
    required this.icon,
    required this.label,
    required this.value,
    required this.note,
    required this.tone,
    this.onTap,
  });
  final IconData icon;
  final String label, value, note;
  final Tone tone;
  final VoidCallback? onTap;
}

/// The four headline numbers, two to a row. Colour is never the only signal:
/// each tile says in words whether its number is a problem.
class _TileGrid extends StatelessWidget {
  const _TileGrid({required this.tiles});
  final List<_Tile> tiles;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return LayoutBuilder(builder: (context, box) {
      final cols = box.maxWidth > 560 ? 4 : 2;
      const gap = 10.0;
      final w = (box.maxWidth - gap * (cols - 1)) / cols;
      return Wrap(spacing: gap, runSpacing: gap, children: [
        for (final t in tiles)
          SizedBox(
            width: w,
            child: SRCard(
              padding: const EdgeInsets.all(13),
              onTap: t.onTap,
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Expanded(
                    child: Text(t.label,
                        style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600, color: c.muted)),
                  ),
                  Container(
                    width: 30,
                    height: 30,
                    decoration: BoxDecoration(color: c.toneBg[t.tone], borderRadius: BorderRadius.circular(9)),
                    child: Icon(t.icon, size: 16, color: c.tone[t.tone]),
                  ),
                ]),
                const SizedBox(height: 4),
                FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerLeft,
                  child: Text(t.value, style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w700)),
                ),
                const SizedBox(height: 4),
                Text(t.note,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: 11, height: 1.3, color: c.muted)),
              ]),
            ),
          ),
      ]);
    });
  }
}

enum _Hue {
  violet(Color(0xFF8B5CF6)),
  rose(Color(0xFFF43F5E)),
  teal(Color(0xFF14B8A6)),
  amber(Color(0xFFF59E0B)),
  sky(Color(0xFF0EA5E9));

  const _Hue(this.color);
  final Color color;
}

/// A card with a tinted header band — the web dashboard's section tones, kept
/// apart from the status tones so nothing decorative borrows a warning colour.
class _ToneCard extends StatelessWidget {
  const _ToneCard({required this.hue, required this.icon, required this.title, required this.child});
  final _Hue hue;
  final IconData icon;
  final String title;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return SRCard(
      padding: EdgeInsets.zero,
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
          decoration: BoxDecoration(
            color: hue.color.withValues(alpha: 0.09),
            borderRadius: const BorderRadius.vertical(top: Radius.circular(16)),
          ),
          child: Row(children: [
            Container(
              width: 28,
              height: 28,
              decoration: BoxDecoration(color: hue.color, borderRadius: BorderRadius.circular(8)),
              child: Icon(icon, size: 15, color: Colors.white),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Text(title, style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w700)),
            ),
          ]),
        ),
        Padding(padding: const EdgeInsets.all(14), child: child),
      ]),
    );
  }
}

/// Label over value, two to a row; "Not on record" where the school holds
/// nothing, as the web card says it.
class _FactGrid extends StatelessWidget {
  const _FactGrid({required this.facts});
  final List<Map<String, dynamic>> facts;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return LayoutBuilder(builder: (context, box) {
      final cols = box.maxWidth > 520 ? 3 : 2;
      const gap = 12.0;
      final w = (box.maxWidth - gap * (cols - 1)) / cols;
      return Wrap(spacing: gap, runSpacing: 12, children: [
        for (final f in facts)
          SizedBox(
            width: w,
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(_s(f['label']), style: TextStyle(fontSize: 11, color: c.muted)),
              const SizedBox(height: 1),
              Text(
                _s(f['value']).isEmpty ? 'Not on record' : _s(f['value']),
                style: TextStyle(
                  fontSize: 13,
                  fontWeight: _s(f['value']).isEmpty ? FontWeight.w400 : FontWeight.w600,
                  fontStyle: _s(f['value']).isEmpty ? FontStyle.italic : FontStyle.normal,
                  color: _s(f['value']).isEmpty ? c.faint : c.ink,
                ),
              ),
            ]),
          ),
      ]);
    });
  }
}

/// One person to reach, with the number and the address as buttons — a desk
/// ringing a parent should not retype ten digits off a screen.
class _ContactRow extends StatelessWidget {
  const _ContactRow({required this.person});
  final Map<String, dynamic> person;

  Future<void> _open(BuildContext context, Uri uri) async {
    final ok = await launchUrl(uri, mode: LaunchMode.externalApplication);
    if (!ok && context.mounted) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Nothing on this phone can open that.')));
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final phone = _s(person['phone']);
    final email = _s(person['email']);
    return Container(
      margin: const EdgeInsets.only(bottom: 9),
      padding: const EdgeInsets.all(11),
      decoration: BoxDecoration(
        color: c.page,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: c.hairline),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(_s(person['role']), style: TextStyle(fontSize: 11, color: c.muted)),
        Text(_s(person['name']).isEmpty ? 'Name not on record' : _s(person['name']),
            style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600)),
        if (_s(person['occupation']).isNotEmpty)
          Text(_s(person['occupation']), style: TextStyle(fontSize: 11.5, color: c.muted)),
        if (phone.isNotEmpty || email.isNotEmpty) ...[
          const SizedBox(height: 8),
          Wrap(spacing: 8, runSpacing: 8, children: [
            if (phone.isNotEmpty)
              _ChipButton(
                icon: Icons.call_outlined,
                label: phone,
                onTap: () => _open(context, Uri(scheme: 'tel', path: phone.replaceAll(RegExp(r'\s'), ''))),
              ),
            if (email.isNotEmpty)
              _ChipButton(
                icon: Icons.mail_outline,
                label: email,
                onTap: () => _open(context, Uri(scheme: 'mailto', path: email)),
              ),
          ]),
        ],
      ]),
    );
  }
}

class _ChipButton extends StatelessWidget {
  const _ChipButton({required this.icon, required this.label, required this.onTap});
  final IconData icon;
  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(9),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
        decoration: BoxDecoration(
          color: c.card,
          borderRadius: BorderRadius.circular(9),
          border: Border.all(color: c.hairline),
        ),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          Icon(icon, size: 15, color: c.brandInk),
          const SizedBox(width: 6),
          ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 200),
            child: Text(label,
                overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12, color: c.ink)),
          ),
        ]),
      ),
    );
  }
}

class _Line extends StatelessWidget {
  const _Line(this.label, this.value, {this.color, this.onTap});
  final String label, value;
  final Color? color;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 4),
        child: Row(children: [
          Expanded(child: Text(label, style: TextStyle(fontSize: 12.5, color: c.muted))),
          Text(value,
              style: TextStyle(
                fontSize: 13,
                fontWeight: FontWeight.w600,
                color: color ?? (onTap != null ? c.brandInk : c.ink),
                decoration: onTap != null ? TextDecoration.underline : null,
              )),
        ]),
      ),
    );
  }
}

class _Bar extends StatelessWidget {
  const _Bar({required this.value, required this.tone});
  final double value;
  final Tone tone;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return ClipRRect(
      borderRadius: BorderRadius.circular(99),
      child: Container(
        height: 8,
        color: c.toneBg[tone],
        child: FractionallySizedBox(
          alignment: Alignment.centerLeft,
          widthFactor: value.clamp(0, 1).toDouble(),
          child: Container(color: c.tone[tone]),
        ),
      ),
    );
  }
}

class _Figure extends StatelessWidget {
  const _Figure(this.label, this.value, {this.tone});
  final String label;
  final num value;
  final Tone? tone;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Expanded(
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 8),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: c.hairline),
        ),
        child: Column(children: [
          Text(_days(value),
              style: TextStyle(
                fontSize: 16,
                fontWeight: FontWeight.w700,
                color: tone == null || value == 0 ? c.ink : c.tone[tone],
              )),
          Text(label, style: TextStyle(fontSize: 10.5, color: c.muted)),
        ]),
      ),
    );
  }
}

class _SectionLabel extends StatelessWidget {
  const _SectionLabel(this.title, {this.sub, this.trailing});
  final String title;
  final String? sub, trailing;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Padding(
      padding: const EdgeInsets.only(bottom: 8, left: 2),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(
            child: Text(title.toUpperCase(),
                style: TextStyle(fontSize: 10.5, fontWeight: FontWeight.w700, letterSpacing: 0.9, color: c.muted)),
          ),
          if (trailing != null) Text(trailing!, style: TextStyle(fontSize: 11, color: c.faint)),
        ]),
        if (sub != null) Text(sub!, style: TextStyle(fontSize: 11.5, color: c.faint)),
      ]),
    );
  }
}

class _ListCard extends StatelessWidget {
  const _ListCard({required this.title, this.pill, this.lines = const []});
  final String title;
  final Widget? pill;
  final List<String> lines;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final shown = lines.where((l) => l.trim().isNotEmpty).toList();
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: SRCard(
        padding: const EdgeInsets.all(13),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Expanded(child: Text(title, style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600))),
            if (pill != null) ...[const SizedBox(width: 8), pill!],
          ]),
          for (final l in shown)
            Padding(
              padding: const EdgeInsets.only(top: 3),
              child: Text(l, style: TextStyle(fontSize: 12.5, height: 1.35, color: c.muted)),
            ),
        ]),
      ),
    );
  }
}
