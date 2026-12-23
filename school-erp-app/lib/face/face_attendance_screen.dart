import 'dart:async';

import 'package:flutter/material.dart';

import '../app_state.dart';
import '../theme.dart';
import '../web_parity.dart';
import '../widgets.dart';
import 'face_attendance.dart';
import 'face_enrolment_screen.dart';
import 'face_location.dart';
import 'face_scan_screen.dart';
import 'face_status.dart';

/// The route the entry points open. Ungoverned in `routePageKeys`, like
/// `/staff/my-attendance`: punching your own attendance is a record about you,
/// not a module you administer — the server checks everything that matters.
const faceAttendanceRoute = '/staff/face-attendance';

/// Face attendance for a staff member: where their registration stands,
/// today's first in and last out, and one big Punch in / Punch out.
///
/// The punch is: (the location, only when the school checks its campus) →
/// the camera, which asks `verify_face` by itself → `face_punch` with the
/// check it just earned → the answer, or the refusal in plain words.
class FaceAttendanceScreen extends StatefulWidget {
  const FaceAttendanceScreen({super.key});

  @override
  State<FaceAttendanceScreen> createState() => _FaceAttendanceScreenState();
}

class _FaceAttendanceScreenState extends State<FaceAttendanceScreen> {
  final _fa = FaceAttendance.I;

  /// What the screen is doing right now, in words; null when idle.
  String? _working;

  /// The punch made on this visit, shown until the screen is left.
  FacePunch? _last;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _fa.refresh(force: true));
  }

  bool get _busy => _working != null;

  /* ─────────────────────────────── punching ─────────────────────────────── */

  Future<void> _punch() async {
    final status = _fa.status;
    if (status == null || _busy) return;
    final type = status.nextPunch;
    final messenger = ScaffoldMessenger.of(context);

    // Where, first — and only when the school asks. A phone with location off
    // finds out before anybody has lined their face up, not after.
    FaceLocation? at;
    if (status.locationRequired) {
      setState(() => _working = 'Finding your location…');
      try {
        at = await FaceLocation.current();
      } on FaceCheckError catch (e) {
        if (!mounted) return;
        setState(() => _working = null);
        await _problem(e);
        return;
      }
      if (!mounted) return;
      setState(() => _working = null);
    }

    // The camera asks the server itself, from the live preview, with nothing
    // to press; a refusal is tried again on fresh frames and then once with a
    // photograph before it stops and says why.
    final scan = await Navigator.of(context).push<FaceScanResult>(
      MaterialPageRoute(
        builder: (_) => FaceScanScreen(
          title: 'Confirm it is you',
          purpose: type == FacePunchType.punchIn ? 'to punch in' : 'to punch out',
          verifier: (attempt) => _fa.verifyLive(attempt, at: at),
        ),
      ),
    );
    if (!mounted) return;

    final verification = scan?.verification;
    final id = verification?.id;
    // The scan screen has already said why, and stayed open to say it.
    if (verification == null || !verification.matched || id == null) {
      unawaited(_fa.refresh(force: true));
      return;
    }

    setState(() => _working = 'Recording your punch…');
    try {
      final punch = await _fa.punch(id, type, at: at);
      if (!mounted) return;
      setState(() {
        _working = null;
        _last = punch;
      });
      messenger.showSnackBar(SnackBar(
        content: Text('${punch.type.done} at ${_clock(punch.punchedAt ?? DateTime.now())}'),
      ));
      // It took more than one try: often glasses. Offered once, straight
      // away, while the match that makes it safe is still fresh.
      if ((scan?.misses ?? 0) > 0 && mounted) {
        await _offerGlassesLook();
      }
    } on FaceCheckError catch (e) {
      if (!mounted) return;
      setState(() => _working = null);
      await _problem(e, title: 'Not recorded');
    }
  }

  /// A refusal, in a sheet that stays until it is dismissed — "you are 340 m
  /// from school" is a sentence somebody will want to read twice.
  Future<void> _problem(FaceCheckError e, {String title = 'Cannot punch yet'}) async {
    await showModalBottomSheet<void>(
      context: context,
      backgroundColor: context.sr.card,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (sheet) {
        final c = sheet.sr;
        return SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(20, 20, 20, 16),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(children: [
                  const NavChip(
                      icon: Icons.info_outline, tone: Tone.warning, size: 40, radius: 13),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Text(title,
                        style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
                  ),
                ]),
                const SizedBox(height: 14),
                Text(e.message, style: TextStyle(fontSize: 14, height: 1.5, color: c.ink)),
                const SizedBox(height: 20),
                if (e.openSettings) ...[
                  BrandButton('Open settings', icon: Icons.settings_outlined, onTap: () {
                    Navigator.of(sheet).pop();
                    unawaited(FaceLocation.openSettings());
                  }),
                  const SizedBox(height: 8),
                ],
                BrandButton('OK', ghost: e.openSettings, onTap: () => Navigator.of(sheet).pop()),
              ],
            ),
          ),
        );
      },
    );
  }

  /* ─────────────────────────── registration & looks ─────────────────────── */

  Future<void> _register() async {
    await Navigator.of(context).push<bool>(
      MaterialPageRoute(
        builder: (_) => FaceEnrolmentScreen(
          onCapture: _fa.uploadCapture,
          onSubmit: _fa.submitEnrolment,
        ),
      ),
    );
    if (mounted) unawaited(_fa.refresh(force: true));
  }

  Future<void> _offerGlassesLook() async {
    final add = await showModalBottomSheet<bool>(
      context: context,
      backgroundColor: context.sr.card,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (sheet) {
        final c = sheet.sr;
        return SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(20, 20, 20, 16),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Row(children: [
                  NavChip(icon: Icons.visibility_outlined, size: 40, radius: 13),
                  SizedBox(width: 12),
                  Expanded(
                    child: Text('Do you wear glasses?',
                        style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
                  ),
                ]),
                const SizedBox(height: 12),
                Text(
                  'The face check took more than one try. If you usually wear '
                  'glasses, add your glasses look now — it takes a few seconds, '
                  'and next time they can stay on.',
                  style: TextStyle(fontSize: 13.5, height: 1.5, color: c.muted),
                ),
                const SizedBox(height: 20),
                BrandButton('Add my glasses look',
                    icon: Icons.visibility_outlined,
                    onTap: () => Navigator.of(sheet).pop(true)),
                const SizedBox(height: 8),
                TextButton(
                  onPressed: () => Navigator.of(sheet).pop(false),
                  child: Text('Not now', style: TextStyle(color: c.muted)),
                ),
              ],
            ),
          ),
        );
      },
    );
    if (add == true && mounted) await _addLook();
  }

  /// "It does not know me in my glasses": a check without them (skipped when
  /// there is a match from the last two minutes), then the same face with
  /// them on, saved against the approved face (`add_face_look`).
  Future<void> _addLook() async {
    final messenger = ScaffoldMessenger.of(context);
    final result = await Navigator.of(context).push<FaceScanResult>(
      MaterialPageRoute(
        builder: (_) => FaceScanScreen(
          title: 'Your glasses look',
          purpose: 'to add your glasses look',
          priorMatchId: _fa.freshMatchId,
          verifier: (attempt) => _fa.verifyLive(attempt),
          lookSaver: _fa.addLook,
        ),
      ),
    );
    if (result?.lookSaved == true) {
      messenger.showSnackBar(const SnackBar(
        content: Text('Glasses look saved. Next time they can stay on.'),
      ));
    }
  }

  Future<void> _withdraw() async {
    final sure = await showDialog<bool>(
      context: context,
      builder: (dialog) => AlertDialog(
        title: const Text('Remove your face?'),
        content: const Text(
          'Your face reading is deleted straight away, and you will not be able '
          'to punch with your face until you register again and the school '
          'office approves it. The photographs are removed with the school\'s '
          'regular clean-up.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialog).pop(false),
            child: const Text('Keep it'),
          ),
          TextButton(
            onPressed: () => Navigator.of(dialog).pop(true),
            child: Text('Remove my face',
                style: TextStyle(color: dialog.sr.tone[Tone.destructive])),
          ),
        ],
      ),
    );
    if (sure != true || !mounted) return;
    setState(() => _working = 'Removing your face…');
    final problem = await _fa.withdraw();
    if (!mounted) return;
    setState(() {
      _working = null;
      _last = null;
    });
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
      content: Text(problem ?? 'Your face has been removed.'),
    ));
  }

  /* ─────────────────────────────── drawing ─────────────────────────────── */

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: _fa,
      builder: (context, _) {
        final status = _fa.isCurrent ? _fa.status : null;
        final readiness = (status ?? FaceStatus.none)
            .readiness(canComputeDescriptor: FaceAttendance.canComputeDescriptor);
        return SRScaffold(
          header: PageHead(
            title: 'Face attendance',
            sub: status != null && status.visible
                ? 'Punch in and out with your face'
                : 'Yours, checked by the school',
            icon: Icons.face_outlined,
          ),
          dock: staffDock,
          children: [
            ..._body(context, status, readiness),
          ],
        );
      },
    );
  }

  List<Widget> _body(BuildContext context, FaceStatus? status, FaceReadiness readiness) {
    final c = context.sr;

    if (AppState.I.isShowroom) {
      return [
        _Notice(
          icon: Icons.info_outline,
          text: 'Face attendance works with a real school login. Sign in to use it.',
        ),
      ];
    }

    if (status == null) {
      if (_fa.error != null && !_fa.loading) {
        return [
          _Notice(icon: Icons.wifi_off_rounded, text: _fa.error!, tone: Tone.warning),
          const SizedBox(height: 14),
          BrandButton('Try again', ghost: true, onTap: () => _fa.refresh(force: true)),
        ];
      }
      return [
        SRCard(
          child: Row(children: [
            SizedBox(
              width: 18,
              height: 18,
              child: CircularProgressIndicator(strokeWidth: 2, color: c.brandInk),
            ),
            const SizedBox(width: 12),
            Text('Reading your face attendance…', style: TextStyle(color: c.muted)),
          ]),
        ),
      ];
    }

    if (readiness == FaceReadiness.hidden) {
      return [
        _Notice(
          icon: Icons.face_outlined,
          text: !status.enabled
              ? 'Face attendance is not switched on for your school.'
              : 'This login is not linked to a staff record, so it has no '
                  'attendance to mark. Ask the school office.',
        ),
      ];
    }

    return [
      _today(context, status, readiness),
      const SizedBox(height: 14),
      _standing(context, status, readiness),
      if (status.isApproved || status.state == FaceEnrolmentState.pending) ...[
        const SizedBox(height: 14),
        _more(context, status),
      ],
      const SizedBox(height: 14),
      Text(
        'The phone only finds your face and turns it into numbers; whether it '
        'is you is decided by the school\'s server, which never sends the '
        'score back.${status.locationRequired ? ' Your school also checks that '
            'you are on campus, so your location is sent with each punch.' : ''}',
        textAlign: TextAlign.center,
        style: TextStyle(fontSize: 11.5, height: 1.5, color: c.faint),
      ),
    ];
  }

  /// Today: first in, last out, and the button.
  Widget _today(BuildContext context, FaceStatus status, FaceReadiness readiness) {
    final c = context.sr;
    final today = status.today;
    final last = _last;
    final firstIn = last?.firstIn ?? today.firstIn;
    final lastOut = last?.lastOut ?? today.lastOut;
    final punches = last?.punches ?? today.punches;
    final ready = readiness == FaceReadiness.ready;
    final type = status.nextPunch;

    return SRCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          const KLabel('Today'),
          const Spacer(),
          if (punches > 0)
            Pill('$punches punch${punches == 1 ? '' : 'es'}', tone: Tone.neutral),
        ]),
        const SizedBox(height: 12),
        Row(children: [
          Expanded(child: _figure(c, 'First in', firstIn == null ? '—' : _clock(firstIn))),
          Container(width: 1, height: 40, color: c.hairline),
          Expanded(child: _figure(c, 'Last out', lastOut == null ? '—' : _clock(lastOut))),
        ]),
        if (last != null) ...[
          const SizedBox(height: 12),
          _lastPunch(c, last),
        ],
        const SizedBox(height: 16),
        if (_busy)
          Row(mainAxisAlignment: MainAxisAlignment.center, children: [
            SizedBox(
              width: 18,
              height: 18,
              child: CircularProgressIndicator(strokeWidth: 2, color: c.brandInk),
            ),
            const SizedBox(width: 10),
            Text(_working!, style: TextStyle(color: c.muted)),
          ])
        else
          BrandButton(
            type.action,
            icon: type == FacePunchType.punchIn ? Icons.login_rounded : Icons.logout_rounded,
            onTap: ready ? _punch : null,
          ),
        if (!ready && !_busy) ...[
          const SizedBox(height: 8),
          Text(
            'Available once your face is approved.',
            textAlign: TextAlign.center,
            style: TextStyle(fontSize: 11.5, color: c.faint),
          ),
        ],
      ]),
    );
  }

  Widget _lastPunch(SRColors c, FacePunch punch) {
    final at = punch.punchedAt;
    final where = punch.distanceM == null ? '' : ' · ${punch.distanceM} m from school';
    return Container(
      padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
      decoration: BoxDecoration(
        color: c.toneBg[Tone.success],
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Icon(Icons.check_circle_outline, size: 18, color: c.tone[Tone.success]),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              '${punch.type.done}${at == null ? '' : ' at ${_clock(at)}'}$where',
              style: TextStyle(
                  fontSize: 13, fontWeight: FontWeight.w600, color: c.tone[Tone.success]),
            ),
          ),
        ]),
        if (punch.replayed) ...[
          const SizedBox(height: 4),
          Text('The first answer was lost on the way; this is the punch it made.',
              style: TextStyle(fontSize: 11.5, color: c.muted)),
        ],
        // Offered right after a successful check, while the match that makes
        // it safe is still fresh — the server takes a look only then.
        if (_fa.freshMatchId != null) ...[
          const SizedBox(height: 6),
          GestureDetector(
            onTap: _busy ? null : _addLook,
            child: Text('Wear glasses? Add your glasses look',
                style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w600,
                    color: c.brandInk,
                    decoration: TextDecoration.underline)),
          ),
        ],
      ]),
    );
  }

  Widget _figure(SRColors c, String label, String value) => Column(children: [
        Text(label.toUpperCase(),
            style: TextStyle(
                fontSize: 10.5, fontWeight: FontWeight.w600, letterSpacing: 0.8, color: c.faint)),
        const SizedBox(height: 4),
        Text(value, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w700)),
      ]);

  /// Where the registration stands, and the one thing to do about it.
  Widget _standing(BuildContext context, FaceStatus status, FaceReadiness readiness) {
    final c = context.sr;
    final (tone, icon, title, body) = switch (readiness) {
      FaceReadiness.inactive => (
          Tone.destructive,
          Icons.block_outlined,
          'Your staff record is not active',
          'Face attendance needs an active staff record. Ask the school office.',
        ),
      FaceReadiness.needsEnrolment => (
          Tone.brand,
          Icons.face_outlined,
          'Register your face',
          'Three quick photos — straight on, then slightly to each side. The '
              'school office approves them, and then you can punch with your face.',
        ),
      FaceReadiness.awaitingApproval => (
          Tone.info,
          Icons.hourglass_top_rounded,
          'Waiting for approval',
          '${status.submittedAt == null ? 'Your photos were sent' : 'Sent ${_day(status.submittedAt!)}'}. '
              'Somebody in the school office will check them. Until then, mark '
              'your attendance the way you do now.',
        ),
      FaceReadiness.capturesDisagree => (
          Tone.warning,
          Icons.compare_outlined,
          'Take your photos again',
          'Your three photos do not match each other closely enough for the '
              'office to approve them. Take them again in good light, holding '
              'still, with nothing covering your face.',
        ),
      FaceReadiness.rejected => (
          Tone.destructive,
          Icons.do_not_disturb_on_outlined,
          'Not approved',
          status.decisionNote == null
              ? 'The school office did not approve your photos. Register again.'
              : 'The school office said: “${status.decisionNote}”. Register again.',
        ),
      FaceReadiness.cannotMatch => (
          Tone.warning,
          Icons.system_update_outlined,
          'Update the app',
          'This version of the app cannot perform the face check. Update it '
              'from the store, then try again.',
        ),
      FaceReadiness.ready => (
          Tone.success,
          Icons.verified_outlined,
          'Your face is approved',
          status.replacementPending
              ? 'New photos you sent are waiting for approval. You keep punching '
                  'with your approved face until they are decided.'
              : status.looks > 0
                  ? 'Glasses look on file. Look at the camera and it checks it is '
                      'you by itself.'
                  : 'Look at the camera and it checks it is you by itself — '
                      'nothing to press.',
        ),
      FaceReadiness.hidden => (Tone.neutral, Icons.face_outlined, '', ''),
    };

    final action = switch (readiness) {
      FaceReadiness.needsEnrolment => 'Register my face',
      FaceReadiness.capturesDisagree => 'Take them again',
      FaceReadiness.rejected => 'Register again',
      _ => null,
    };

    return SRCard(
      accent: c.tone[tone],
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          NavChip(icon: icon, tone: tone, size: 40, radius: 13),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(title, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
              const SizedBox(height: 4),
              Text(body, style: TextStyle(fontSize: 12.5, height: 1.5, color: c.muted)),
            ]),
          ),
        ]),
        if (action != null) ...[
          const SizedBox(height: 14),
          BrandButton(action, icon: Icons.photo_camera_outlined, onTap: _busy ? null : _register),
        ],
      ]),
    );
  }

  /// The quieter levers: a glasses look, new photos, and "remove my face".
  Widget _more(BuildContext context, FaceStatus status) {
    final c = context.sr;
    final rows = <Widget>[
      if (status.isApproved)
        _row(c,
            icon: Icons.visibility_outlined,
            label: 'Add your glasses look',
            sub: status.looks > 0
                ? 'Replace the look on file — the check learns it in seconds'
                : 'So the check works with your glasses on',
            onTap: _addLook),
      if (status.isApproved && !status.replacementPending)
        _row(c,
            icon: Icons.photo_camera_outlined,
            label: 'Take new photos',
            sub: 'Your approved face keeps working until the new ones are approved',
            onTap: _register),
      // On the web a staff member asks the office to withdraw their face
      // ("You can ask the office to withdraw your registration at any
      // time"); only the office panel withdraws. See `web_parity.dart`.
      if (appOnlyExtras)
        _row(c,
            icon: Icons.delete_outline,
            label: 'Remove my face',
            sub: 'Withdraw your consent. The reading is deleted at once',
            tone: Tone.destructive,
            onTap: _withdraw),
    ];
    if (rows.isEmpty) return const SizedBox.shrink();
    return SRCard(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
      child: Column(children: [
        for (final (i, row) in rows.indexed) ...[
          if (i > 0) Container(height: 1, color: c.hairline),
          row,
        ],
      ]),
    );
  }

  Widget _row(
    SRColors c, {
    required IconData icon,
    required String label,
    required String sub,
    required VoidCallback onTap,
    Tone tone = Tone.brand,
  }) {
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: _busy ? null : onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 13),
        child: Row(children: [
          NavChip(icon: icon, tone: tone, size: 38, radius: 12),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(label,
                  style: TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w600,
                      color: tone == Tone.destructive ? c.tone[tone] : c.ink)),
              const SizedBox(height: 2),
              Text(sub, style: TextStyle(fontSize: 11.5, height: 1.4, color: c.faint)),
            ]),
          ),
          Icon(Icons.chevron_right, size: 18, color: c.faint),
        ]),
      ),
    );
  }
}

/// A one-line card: a fact about this login, not an error.
class _Notice extends StatelessWidget {
  const _Notice({required this.icon, required this.text, this.tone = Tone.neutral});
  final IconData icon;
  final String text;
  final Tone tone;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return SRCard(
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        NavChip(icon: icon, tone: tone, size: 38, radius: 12),
        const SizedBox(width: 12),
        Expanded(
          child: Text(text, style: TextStyle(fontSize: 13, height: 1.5, color: c.ink)),
        ),
      ]),
    );
  }
}

/// "9:02 am", in the phone's own time.
String _clock(DateTime t) {
  final l = t.toLocal();
  final h = l.hour % 12 == 0 ? 12 : l.hour % 12;
  return '$h:${l.minute.toString().padLeft(2, '0')} ${l.hour < 12 ? 'am' : 'pm'}';
}

const _months = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/// "today", "yesterday" or "3 Dec".
String _day(DateTime t) {
  final l = t.toLocal();
  final now = DateTime.now();
  final d = DateTime(l.year, l.month, l.day);
  final today = DateTime(now.year, now.month, now.day);
  final diff = today.difference(d).inDays;
  if (diff == 0) return 'today';
  if (diff == 1) return 'yesterday';
  return '${l.day} ${_months[l.month - 1]}';
}

/* ───────────────────────────── the home card ───────────────────────────── */

/// Whether a door to face attendance should be drawn at all — the card's own
/// test, for the Attendance hub's row: a staff login at a school that has face
/// attendance switched on, and never the showroom. A school without it never
/// sees the word.
///
/// Called from a build, so it only ASKS for a fresh answer (after the frame)
/// when the one held is old or another login's; whoever is listening to
/// [FaceAttendance.I] redraws when it lands.
bool faceAttendanceDoorVisible() {
  final fa = FaceAttendance.I;
  if (fa.stale && !fa.loading) {
    WidgetsBinding.instance.addPostFrameCallback((_) => fa.refresh());
  }
  final status = fa.isCurrent ? fa.status : null;
  return status != null && status.visible && !AppState.I.isShowroom;
}

/// The staff home's door to face attendance.
///
/// Draws NOTHING unless `my_face_status` says the school has it switched on
/// and this login is a staff member — a school without face attendance never
/// sees the word. Reads the status itself, so the hook on the home screen is
/// one line: `const FaceAttendanceCard(),`.
class FaceAttendanceCard extends StatefulWidget {
  const FaceAttendanceCard({super.key, this.padding = const EdgeInsets.only(bottom: 14)});

  /// Space below the card when it is drawn (none when it is not).
  final EdgeInsets padding;

  @override
  State<FaceAttendanceCard> createState() => _FaceAttendanceCardState();
}

class _FaceAttendanceCardState extends State<FaceAttendanceCard> {
  final _fa = FaceAttendance.I;

  // AppState too: an account or school switch rebuilds the home screen, and
  // the card must re-ask rather than show the last person's state.
  late final Listenable _both = Listenable.merge([_fa, AppState.I]);

  void _maybeRefresh() {
    if (_fa.stale && !_fa.loading) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _fa.refresh();
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: _both,
      builder: (context, _) {
        _maybeRefresh();
        // Another login's answer is never drawn; an old answer for THIS
        // login is, while the re-read runs, so the card does not blink.
        final status = _fa.isCurrent ? _fa.status : null;
        if (status == null || !status.visible || AppState.I.isShowroom) {
          return const SizedBox.shrink();
        }
        final c = context.sr;
        final readiness = _fa.readiness;
        final today = status.today;
        final (line, tone) = switch (readiness) {
          FaceReadiness.ready => (
              today.firstIn == null
                  ? 'Not punched in yet today'
                  : today.lastOut != null && status.nextPunch == FacePunchType.punchIn
                      ? 'In ${_clock(today.firstIn!)} · out ${_clock(today.lastOut!)}'
                      : 'In since ${_clock(today.firstIn!)}',
              Tone.success,
            ),
          FaceReadiness.needsEnrolment => ('Register your face to punch with it', Tone.brand),
          FaceReadiness.awaitingApproval => ('Waiting for the office to approve your face', Tone.info),
          FaceReadiness.capturesDisagree => ('Take your photos again', Tone.warning),
          FaceReadiness.rejected => ('Not approved — tap to see why', Tone.destructive),
          FaceReadiness.cannotMatch => ('Update the app to punch with your face', Tone.warning),
          FaceReadiness.inactive => ('Your staff record is not active', Tone.destructive),
          FaceReadiness.hidden => ('', Tone.neutral),
        };
        return Padding(
          padding: widget.padding,
          child: SRCard(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 13),
            onTap: () => Navigator.of(context).pushNamed(faceAttendanceRoute),
            child: Row(children: [
              NavChip(icon: Icons.face_outlined, tone: tone, size: 40, radius: 13),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Text('Face attendance',
                      style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w700)),
                  const SizedBox(height: 2),
                  Text(line,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: 12, color: c.muted)),
                ]),
              ),
              const SizedBox(width: 8),
              if (readiness == FaceReadiness.ready)
                Pill(status.nextPunch.action, tone: Tone.brand)
              else
                Icon(Icons.chevron_right, size: 18, color: c.faint),
            ]),
          ),
        );
      },
    );
  }
}
