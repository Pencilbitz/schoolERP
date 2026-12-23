import 'dart:async';
import 'package:flutter/material.dart';

import 'app_state.dart';
import 'face/face_attendance_screen.dart' show FaceAttendanceCard;
import 'leave_data.dart';
import 'leave_doc_viewer.dart';
import 'leave_history.dart';
import 'register_data.dart';
import 'home_badges.dart';
import 'parent_screens.dart' show Meter;
import 'theme.dart';
import 'web_parity.dart';
import 'widgets.dart';

final _app = AppState.I;

// ═════════════════════════ Staff home ═════════════════════════

class StaffHomeScreen extends StatelessWidget {
  const StaffHomeScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) => SRScaffold(
        dock: staffDock,
        dockIndex: 0,
        children: [
          WorkspaceGreeting(
            date: _app.todayLabel,
            name: _app.account.name,
            subtitle: _app.myRoleLine,
          ),
          const SizedBox(height: 14),
          // Punching in with your face (0646), first because it is the first
          // thing a morning asks for. Draws nothing — and takes no space — at a
          // school with face attendance off, which is every school by default.
          const FaceAttendanceCard(),
          // The stat strip is gated the same way the tiles are. These are not
          // decoration: "Collected ₹84,250 · 14 receipts" is the day's takings,
          // and a teacher with no fee grant should no more read it here than
          // on the screen behind it.
          Builder(builder: (context) {
            // Live figures when there is a session behind them, the demo
            // fixtures in the showroom. Never the fixtures under a real login.
            //
            // `isShowroom`, not `session == null`: an account restored on a
            // dead network has no session for a moment, and showing Greenwood
            // High's fixtures there would be exactly the lie this guards.
            final live = !_app.isShowroom;
            final waiting = live
                ? _app.pendingApprovals
                : _app.approvals.where((a) => a.decision == null).length;
            final stats = <StaffStat>[
              if (_app.canRoute('/staff/register'))
                // School-wide, and it now says so.
                //
                // `attendance_dashboard`'s `marked_today` counts every
                // `attendance` row the school wrote today, with no class
                // filter (0461:50-63) — so "Marked · 240 of 480 on roll" is
                // the building's figure, not this teacher's class. Read on a
                // tile headed "Register today" on her own home screen, it
                // said her register was done when it was somebody else's.
                // Whether HER class is marked is a question only the register
                // screen behind this tile can answer.
                StaffStat(
                  label: 'Register today',
                  value: live
                      ? (_app.registerTaken ? 'Marked' : 'Unmarked')
                      : (_app.regSubmitted ? 'Marked' : 'Unmarked'),
                  sub: live
                      // Not "school-wide": a narrow tile broke that at its
                      // hyphen ("school-" over "wide"), and Outfit has no
                      // non-breaking hyphen to stop it. This wraps at a space.
                      ? '${_app.markedToday} of ${_app.rollToday}, whole school'
                      : '${_app.reg.length} students',
                  tone: (live ? _app.registerTaken : _app.regSubmitted)
                      ? Tone.success
                      : Tone.warning,
                  onTap: () => Navigator.of(context).pushNamed('/staff/register'),
                ),
              if (_app.canRoute('/staff/approvals'))
                StaffStat(
                  label: 'Approvals',
                  value: '$waiting waiting',
                  sub: live ? 'leave, staff and students' : 'oldest 2 days',
                  // Red is for a queue with something in it. An empty queue
                  // painted the same alarm colour as a full one.
                  tone: waiting > 0 ? Tone.destructive : Tone.success,
                  onTap: () => Navigator.of(context).pushNamed('/staff/approvals'),
                ),
              if (_app.canRoute('/staff/fees'))
                // A loading board is not a board of zeroes.
                //
                // `feesNum` reads a null `feesBoard` as 0, which is the state
                // on first paint after a cold start and after an account or
                // school switch — so the first thing an accountant read on
                // opening the app was "Collected ₹0 · 0 today", which then
                // changed under them. The Fees screen behind this tile was
                // given a skeleton for exactly that reason and this one was
                // not. A failed read is not a zero either: the figure waits
                // and the screen behind it carries the retry.
                StaffStat(
                  label: 'Collected',
                  value: !live
                      ? '₹84,250'
                      : _app.feesBoard == null
                          ? '—'
                          : inr(_app.feesNum('today')),
                  sub: !live
                      ? 'today, 14 receipts'
                      : _app.feesBoard == null
                          ? (_app.feesBoardLoading ? 'reading…' : 'not read yet')
                          : _receipts(_app.feesNum('today_receipts')),
                  tone: Tone.brand,
                  // Reading the day's takings, not opening the till: taking
                  // money is a web-only act now.
                  onTap: () => Navigator.of(context).pushNamed('/staff/fees'),
                ),
            ];
            if (stats.isEmpty) return const SizedBox.shrink();
            return StaffStatStrip(stats: stats);
          }),
          const SizedBox(height: 16),
          // Counts what is new and unread for the tiles below.
          const HomeBadgeKick(),
          ListenableBuilder(
            listenable: Listenable.merge(
                [HomeBadges.staffNotices, HomeBadges.staffMessages, HomeBadges.chat]),
            builder: (context, _) => ResponsiveGrid(children: [
            // The web's sidebar, in its order and under its names
            // (`PRIMARY_NAV` in `school-erp/src/lib/navigation.ts`), with
            // Settings last, as there. Tasks, Front Office, Library and Help
            // Desk have no row in the web's menu ("hidden from the menu"), so
            // their tiles are app-only extras (`web_parity.dart`); their
            // screens still open from a notification, as the web's pages do
            // from a link.
            for (final t in <Widget?>[
            _mod(context, 'Admissions', 'admission', '/staff/admission'),
            _mod(context, 'Students', 'students', '/staff/students'),
            _mod(context, 'Staff Management', 'staff', '/staff/staff'),
            _mod(context, 'Attendance', 'attendance', '/staff/attendance'),
            // The web files leave under Students and Staff Management (Student
            // Leave, Staff Leave, Leave Approvals); one door here, beside them.
            _mod(context, 'Leave', 'leave', '/staff/leave'),
            _mod(context, 'Exams & Results', 'exams', '/staff/exams'),
            _mod(context, 'Calendar & Events', 'calendar', '/staff/planner'),
            _mod(context, 'Fees & Payments', 'fees', '/staff/fees'),
            _mod(context, 'Transport', 'transport', '/staff/transport'),
            _mod(context, 'Chat Room', 'chat', '/chat',
                badge: HomeBadges.label(HomeBadges.chat.value)),
            // One module, as on the web: messages, the notice board and forms
            // are all Communication there, behind the one `communication`
            // grant. Its badge is everything unread across the three.
            _mod(context, 'Communication', 'communication', '/staff/communication',
                badge: HomeBadges.label(
                    HomeBadges.staffMessages.value + HomeBadges.staffNotices.value)),
            _mod(context, 'Payroll & Salary', 'payroll', '/staff/payroll'),
            if (appOnlyExtras) ...[
              _mod(context, 'Tasks', 'tasks', '/staff/tasks'),
              _mod(context, 'Front Office', 'front-office', '/staff/frontdesk'),
              _mod(context, 'Library', 'library', '/staff/library'),
              _mod(context, 'Help Desk', 'ticket', '/staff/tickets'),
            ],
            _mod(context, 'Settings', 'settings', '/staff/settings'),
            // School ERP's own support team (0702) — its own icon, so it is
            // not mistaken for the school's Front desk. Staff only.
            _mod(context, 'School ERP Support', 'front-office', '/support',
                icon: Icons.support_agent),
            ]) ?t,
          ]),
          ),
          const SizedBox(height: 16),
          // A prompt to go and do something on a screen you cannot open is
          // worse than no prompt: it reads as the app being broken.
          //
          // And under a real login it is hidden outright: "Unit Test 2 ·
          // Maths V A — 26 of 32 entered" is a fixture, and an invented
          // worklist is worse than none — somebody goes looking for an exam
          // their school has never set.
          if (_app.isShowroom && _app.canRoute('/staff/marks'))
          SRCard(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 13),
            onTap: () => Navigator.of(context).pushNamed('/staff/marks'),
            child: Row(children: [
              const NavChip(glyph: 'exams', size: 38, radius: 12),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Text('Unit Test 2 · Maths V A — marks due',
                      style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
                  Text('26 of 32 entered · submit for review by Friday',
                      maxLines: 1, overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: 11.5, color: c.muted)),
                ]),
              ),
              Icon(Icons.chevron_right, size: 18, color: c.faint),
            ]),
          ),
        ],
      ),
    );
  }

  /// A launcher tile, or nothing at all when this login lacks the grant that
  /// opens it. The key comes from the route (see `routePageKeys`), so the
  /// tile and the guard behind it cannot drift apart.
  Widget? _mod(BuildContext context, String label, String glyph, String route,
      {String? badge, IconData? icon}) {
    if (!_app.canRoute(route)) return null;
    return ModuleTile(
      label: label,
      glyph: glyph,
      icon: icon,
      badge: badge,
      onTap: () => Navigator.of(context).pushNamed(route),
    );
  }
}

/// "0 today" said nothing about what there were none of.
String _receipts(num n) => n == 1 ? '1 receipt today' : '$n receipts today';

/// The day at a glance above the launcher: one compact card, one column per
/// figure.
///
/// Every column centres all of its lines and starts from the top, so the
/// labels, the figures and the notes each sit on one line across the card. It
/// used to centre each column's lines on their own, so a note that wrapped
/// ("leave, staff and students") came out ragged-left under a centred
/// heading and the three figures stood at three different heights. The row is
/// as tall as its tallest column, and the rules between them run its full
/// height.
class StaffStatStrip extends StatelessWidget {
  const StaffStatStrip({super.key, required this.stats});
  final List<StaffStat> stats;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return SRCard(
      padding: EdgeInsets.zero,
      child: ClipRRect(
        borderRadius: BorderRadius.circular(22),
        child: DecoratedBox(
          // A faint wash of the brand green across the card.
          decoration: BoxDecoration(
            gradient: LinearGradient(
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
              colors: [c.card, c.washA.withValues(alpha: 0.35)],
            ),
          ),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 6),
            // The columns' tap ripple needs a Material under it, and the
            // card is not one.
            child: Material(
              type: MaterialType.transparency,
              child: IntrinsicHeight(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    for (final (i, stat) in stats.indexed) ...[
                      if (i > 0)
                        // A rule that fades out at both ends.
                        Container(
                          width: 1,
                          margin: const EdgeInsets.symmetric(vertical: 6),
                          decoration: BoxDecoration(
                            gradient: LinearGradient(
                              begin: Alignment.topCenter,
                              end: Alignment.bottomCenter,
                              colors: [
                                c.hairline.withValues(alpha: 0),
                                c.hairline,
                                c.hairline.withValues(alpha: 0),
                              ],
                            ),
                          ),
                        ),
                      Expanded(child: stat),
                    ],
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class StaffStat extends StatelessWidget {
  const StaffStat({
    super.key,
    required this.label,
    required this.value,
    required this.sub,
    required this.tone,
    this.onTap,
  });
  final String label, value, sub;
  final Tone tone;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(16),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 5),
        child: Column(children: [
          // A long label shrinks rather than wrapping.
          FittedBox(fit: BoxFit.scaleDown, child: KLabel(label)),
          const SizedBox(height: 5),
          // The figure on a soft pill of its own colour. A long one
          // ("₹1,24,86,250") shrinks to fit, pill and all.
          FittedBox(
            fit: BoxFit.scaleDown,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 2),
              decoration: BoxDecoration(
                color: c.toneBg[tone],
                borderRadius: BorderRadius.circular(999),
                border: Border.all(
                    color: c.chipInk[tone]!.withValues(alpha: 0.14)),
              ),
              child: Text(
                value,
                maxLines: 1,
                // Outfit has no ₹, and the fallback font's taller line made
                // the Collected pill stand taller than its neighbours.
                strutStyle: const StrutStyle(
                    fontSize: 15.5, height: 1.2, forceStrutHeight: true),
                style: TextStyle(
                  fontSize: 15.5,
                  fontWeight: FontWeight.w700,
                  height: 1.2,
                  color: c.tone[tone],
                ),
              ),
            ),
          ),
          const SizedBox(height: 5),
          Text(
            sub,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            textAlign: TextAlign.center,
            style: TextStyle(fontSize: 10.5, height: 1.25, color: c.muted),
          ),
        ]),
      ),
    );
  }
}

// ═════════════════════════ Register ═════════════════════════

/// The box behind a register row's remark: the child's name, one line of
/// why, Cancel or Keep. Pops with the text on Keep and with nothing on Cancel.
///
/// A widget of its own so the text field's controller lives exactly as long
/// as the box does. `showDialog` hands back its answer the moment the route
/// pops, but the box stays on screen for the closing fade and rebuilds its
/// field as the keyboard drops. A controller the caller disposed at that
/// point is "used after being disposed": Flutter's red error panel, filling
/// the fading box. Disposed in `dispose` here, it goes when the box does.
class RemarkDialog extends StatefulWidget {
  const RemarkDialog({super.key, required this.name, required this.remark});

  final String name;
  final String remark;

  @override
  State<RemarkDialog> createState() => _RemarkDialogState();
}

class _RemarkDialogState extends State<RemarkDialog> {
  late final TextEditingController _field =
      TextEditingController(text: widget.remark);

  @override
  void dispose() {
    _field.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return AlertDialog(
      title: Text(widget.name,
          style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w600)),
      content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('Why — “went home ill after lunch”',
                style: TextStyle(fontSize: 12, height: 1.4, color: c.muted)),
            const SizedBox(height: 10),
            TextField(
              controller: _field,
              autofocus: true,
              maxLines: 2,
              // The web's own cap, so a remark typed on the phone is one
              // the browser would have accepted.
              maxLength: 200,
              textCapitalization: TextCapitalization.sentences,
              style: const TextStyle(fontSize: 13.5),
              decoration: InputDecoration(
                isDense: true,
                filled: true,
                fillColor: c.canvas,
                border: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(12),
                    borderSide: BorderSide(color: c.hairline)),
                enabledBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(12),
                    borderSide: BorderSide(color: c.hairline)),
                focusedBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(12),
                    borderSide: BorderSide(color: c.brandSolid, width: 1.5)),
              ),
            ),
            Text('Saved with the register.',
                style: TextStyle(fontSize: 11.5, color: c.faint)),
          ]),
      actions: [
        TextButton(
            onPressed: () => Navigator.of(context).pop(),
            child: const Text('Cancel')),
        TextButton(
            onPressed: () => Navigator.of(context).pop(_field.text),
            child: const Text('Keep')),
      ],
    );
  }
}

/// Mark attendance — a real class, on a real day, written to `attendance`.
///
/// See `register_data.dart` for what this used to be. In short: eight invented
/// students, a header hard-wired to "Class V A · Fri 23 Oct", no pickers of any
/// kind, and a Submit button that set a bool.
class StaffRegisterScreen extends StatefulWidget {
  const StaffRegisterScreen({super.key});
  @override
  State<StaffRegisterScreen> createState() => _StaffRegisterScreenState();
}

class _StaffRegisterScreenState extends State<StaffRegisterScreen> with YearAware<StaffRegisterScreen> {
  /// The roll belongs to a session: a class list built for one year names
  /// students who are not in the other, and a mark saved against it would
  /// land in the wrong session. `initState` has already run, so this is what
  /// rebuilds the pickers.
  @override
  void onYearChanged() => _loadClasses();

  List<RegisterClass> _classes = const [];
  String? _classesError;
  bool _loadingClasses = true;

  RegisterClass? _class;
  (String, String)? _section;
  /// The day being marked, on the SCHOOL's clock and not the device's.
  ///
  /// `DateTime.now()` is the phone's own idea of today, and the two disagree
  /// twice over: a phone in another timezone (a parent-teacher on a trip, a
  /// tablet that never had its region set) and any phone at all in the hours
  /// around midnight IST. Both produce the same failure — a register opened on
  /// a day the save will refuse, because `Register.save` stamps the school's
  /// date and `attendance` carries the `attendance_not_future` CHECK. The
  /// teacher marks a full roll and the write bounces with a constraint name.
  late DateTime _day = Register.schoolToday;

  RollBoard _roll = RollBoard.empty;
  bool _loadingRoll = false;
  bool _saving = false;

  /// How the register is filled in — the web's two modes, and its default.
  ///
  /// QUICK: everyone starts present and the teacher taps only the children
  /// who are away; Save records the rest present. DETAILED: every row cycles
  /// present, late and absent, and carries a remark. Both write the same rows
  /// through [Register.save] — the difference is how the answer is given,
  /// never what is saved — so a day taken in one mode reopens in either and
  /// is corrected the same way.
  bool _quick = true;

  /// Marks changed since the roll was read. Save is offered only when there
  /// is something to save — and after a save, this empties rather than the
  /// screen pretending to be read-only.
  bool _dirty = false;

  @override
  void initState() {
    super.initState();
    if (!_app.isShowroom) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _loadClasses());
    } else {
      _loadingClasses = false;
    }
  }

  Future<void> _loadClasses() async {
    setState(() => _loadingClasses = true);
    final (list, err) = await Register.classes();
    if (!mounted) return;
    setState(() {
      _classes = list;
      _classesError = err;
      _loadingClasses = false;
      if (_class == null && list.isNotEmpty) {
        _class = list.first;
        _section = list.first.sections.isEmpty ? null : list.first.sections.first;
      }
    });
    if (_class != null) await _loadRoll();
  }

  Future<void> _loadRoll() async {
    final k = _class;
    if (k == null) return;
    setState(() {
      _loadingRoll = true;
      _dirty = false;
    });
    final board = await Register.roll(
      classId: k.id,
      className: k.name,
      sectionId: _section?.$1,
      sectionName: _section?.$2,
      day: _day,
    );
    if (!mounted) return;
    setState(() {
      _roll = board;
      _loadingRoll = false;
    });
  }

  void _toast(String s) =>
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s)));

  /// Give a row one answer from the full list — the four built-ins and the
  /// school's own statuses (0627: "On Duty", "Half day", …) — as the web's
  /// register does with its row of choices.
  ///
  /// Detailed mode used to cycle P → L → A on a tap. That had no room for a
  /// status the school created: a child out on duty could only be marked
  /// present and the "On Duty" the office set up was a web-only word. Every
  /// choice is now on the row, one tap each. An approved leave is not lost by
  /// accident either way — it is one of the choices, highlighted, and moving
  /// off it is a deliberate tap on another.
  void _choose(RollRow r, RegisterStatus choice) {
    if (!_marking) return;
    setState(() {
      r.pick(choice);
      _dirty = true;
    });
  }

  /// Quick mode's hold: the same full list, in a sheet, for the one child who
  /// is late, on leave or out on duty — without leaving Quick mode.
  Future<void> _hold(RollRow r) async {
    if (!_marking) return;
    final choice = await RegisterStatusSheet.open(context,
        row: r, choices: _choicesFor(r));
    if (choice == null || !mounted) return;
    _choose(r, choice);
  }

  /// Everything on offer, plus a retired status this child is already marked
  /// with — so the row still shows what the day is (the web's `optionsFor`).
  List<RegisterStatus> _choicesFor(RollRow r) {
    final offered = _roll.choices;
    final held = r.typeIdToWrite;
    if (held == null || offered.any((t) => t.id == held)) return offered;
    final retired = _roll.statuses.where((t) => t.id == held);
    return [...offered, ...retired];
  }

  /// Quick mode's tap: present ⇄ absent. See [Register.quickNext].
  void _tapQuick(RollRow r) {
    if (!_marking) return;
    setState(() {
      r.status = Register.quickNext(r.status,
          approvedLeave: r.leave?.approved == true);
      _dirty = true;
    });
  }

  /// Whether this register can be changed here and now: the grant and the
  /// year ([Register.mayMark]) AND a day the school calendar has not given
  /// this class off. On a calendar leave day there is no register — the web
  /// offers no Save, and the 0634 trigger refuses the marks from any client.
  bool get _marking => Register.mayMark && _roll.leaveDay == null;

  void _allPresent() {
    if (!_marking) return;

    /*
      It overwrites an approved leave, and it has to SAY so.

      The web's `markAll` does the same thing, so the behaviour is not the
      defect — a teacher who means "everyone is here" is entitled to be taken
      literally, and the alternative (silently skipping rows) hides which
      children were not touched. What is wrong is doing it without a word: an
      approved leave is an answer the school has already given the family, and
      turning it into a present day in one tap discards both the office's
      decision and the parent's application, with nothing on screen saying it
      happened. The ordinary morning — no leave on the roll — says nothing,
      because a warning nobody needs is a warning nobody reads.
    */
    final leaves = _roll.rows.where((r) => r.leave?.approved == true).length;

    setState(() {
      for (final r in _roll.rows) {
        r.status = 'P';
      }
      _dirty = true;
    });

    if (leaves > 0) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content: Text(leaves == 1
            ? 'Everyone marked present — including 1 child the school had '
                'approved leave for. Tap that row to put the leave back.'
            : 'Everyone marked present — including $leaves children the school '
                'had approved leave for. Tap those rows to put the leave back.'),
      ));
    }
  }

  /// Write the one-line reason behind a child's mark.
  ///
  /// Held on the row and written by the next Save, not by closing this box:
  /// `attendance` carries the remark on the same row as the status and
  /// `Register.save` re-submits the whole class, so there is nothing to send
  /// a remark on its own with — and a remark that saved itself while the
  /// marks beside it had not would be the more surprising behaviour. The
  /// dialog says so rather than leaving it to be discovered.
  Future<void> _editRemark(RollRow r) async {
    final answer = await showDialog<String>(
      context: context,
      builder: (_) => RemarkDialog(name: r.name, remark: r.remark),
    );
    if (answer == null || !mounted) return;
    final clean = answer.trim();
    if (clean == r.remark.trim()) return;
    setState(() {
      r.remark = clean;
      _dirty = true;
    });
  }

  Future<void> _pickDay() async {
    // The school's today, for the same reason `_day` starts on it: `lastDate`
    // is the only thing standing between a teacher and a register the database
    // will not accept, so it may not be computed from the device clock.
    final now = Register.schoolToday;
    final picked = await showDatePicker(
      context: context,
      initialDate: _day,
      // A register cannot be taken forward, and a year back is further than
      // anybody corrects one.
      firstDate: DateTime(now.year - 1, now.month, now.day),
      lastDate: now,
    );
    if (picked == null || !mounted) return;
    setState(() => _day = picked);
    await _loadRoll();
  }

  Future<void> _save() async {
    if (_saving) return;
    final k = _class;
    if (k == null) return;
    // Asked here too, so the refusal is a sentence rather than a round trip.
    // `Register.save` refuses it as well — the year can change under a screen
    // that is already open, and a greyed-out button is not read-only — but its
    // answer arrives after a spinner, and this is the same sentence now.
    final closed = Register.whyReadOnly;
    if (closed != null) {
      _toast(closed);
      return;
    }
    final leaveDay = _roll.leaveDay;
    if (leaveDay != null) {
      _toast(leaveDay.wholeSchool
          ? '${_dayLabel()} is a leave day on the school calendar '
              '(${leaveDay.name}), so attendance is not taken.'
          : '${k.name} is on leave on ${_dayLabel()} on the school calendar '
              '(${leaveDay.name}), so attendance is not taken for it.');
      return;
    }
    setState(() => _saving = true);
    final message = await Register.save(
      rows: _roll.rows,
      className: k.name,
      sectionName: _section?.$2,
      day: _day,
    );
    if (!mounted) return;
    setState(() => _saving = false);
    if (message != null) {
      _toast(message);
      return;
    }
    /*
      Counted the way the header above it counts, and the way the school's own
      reports count.

      This was `status != 'A'` — everybody who is not absent — which was true
      enough while the register knew only three codes. It is not true now that
      `leave` and `holiday` survive a read instead of being flattened into 'P':
      it reported a child on approved leave, and every child on a holiday, as
      having turned up. So the toast and the bell disagreed with the tally
      strip two inches above them on the same screen, and the figure that went
      into the staffroom bell was the wrong one.

      Present is present and late (`reports.ts`: attended = present + late),
      and a holiday is excluded from the denominator altogether — nobody was
      expected, so "0 of 30" would be a 0% day rather than a day off. Leave
      stays IN the denominator: the child was expected and the school excused
      them, which is a different fact from the building being shut.
    */
    final rows = _roll.rows;
    final present =
        rows.where((r) => r.status == 'P' || r.status == 'L').length;
    final expected = rows.where((r) => r.status != 'H').length;
    final absent = rows.where((r) => r.status == 'A').length;
    final tail = [
      if (absent > 0) ' · $absent absent',
      if (rows.length - expected > 0) ' · ${rows.length - expected} on holiday',
    ].join();
    _toast('Register saved — $present of $expected present$tail');
    // The toast is what the web shows. This extra alert to the teacher who
    // just saved was the phone's own. See `web_parity.dart`.
    if (appOnlyExtras) {
      _app.notify('Attendance',
          '${_dayLabel()} · ${_where()} — $present/$expected present$tail',
          'attendance');
    }
    // Re-read rather than trusting the write: the row now says `wasMarked`,
    // and the banner at the top changes from "not taken" to "already taken".
    await _loadRoll();
    // The dashboard counts this register; it is stale the moment it is saved.
    unawaited(_app.loadStaffBoard());
  }

  static const _wk = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  static const _mon = [
    '', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];

  String _dayLabel() {
    // The school's today, like `_day` itself — the phone's clock called the
    // day "Today" or not depending on where the handset thought it was.
    final now = Register.schoolToday;
    final isToday = _day.year == now.year &&
        _day.month == now.month &&
        _day.day == now.day;
    return '${isToday ? 'Today' : _wk[_day.weekday - 1]} '
        '${_day.day} ${_mon[_day.month]}';
  }

  String _where() => _class == null
      ? ''
      : [_class!.name, if (_section != null) _section!.$2].join(' · ');

  @override
  Widget build(BuildContext context) {
    if (_app.isShowroom) return _showroom(context);

    final c = context.sr;
    final rows = _roll.rows;
    // Present is present and late, which is how the web's reports count
    // attendance (`reports.ts`: attended = present + late). It used to be
    // "everybody who is not absent", and now that `leave` and `holiday`
    // survive a read instead of being flattened into P, that would have
    // counted a child on approved leave as having turned up.
    final present =
        rows.where((r) => r.status == 'P' || r.status == 'L').length;
    final onHoliday = rows.where((r) => r.status == 'H').length;
    // A built-in mark with no school status on it.
    int plain(String code) =>
        rows.where((r) => r.status == code && r.typeIdToWrite == null).length;
    final away = [for (final r in rows) if (r.status == 'A') r];
    final leaveDay = _roll.leaveDay;

    /*
      The read-only sentence, said rather than implied.

      This screen used to ask `Register.mayMark` and draw a lock card reading
      "Your login may see this register but not change it" — the grant, and
      only the grant. The year chip in the app bar is fully switchable: picking
      a closed session rebuilt these pickers, listed that year's roll —
      promoted history rows and all — and left Save live, writing marks into a
      year the browser declares read-only. `Register.whyReadOnly` now answers
      both questions in the order the web asks them, and the card prints
      WHICH refusal it is instead of guessing at the grant.
    */
    final closedYear = Register.whyReadOnly;
    final mayMark = _marking;

    // The Save bar replaces the dock while a register is open to marking.
    final saveBar = mayMark && rows.isNotEmpty && !_loadingRoll && _roll.error == null
        ? RegisterSaveBar(
            headline: away.isEmpty
                ? 'Everyone present'
                : '${away.length} absent · $present present',
            note: !_roll.alreadyTaken
                ? 'Not saved yet'
                : _dirty
                    ? 'Unsaved changes'
                    : 'Saved · change a mark to correct it',
            // A register nobody has taken always has something to save,
            // untouched or not: Quick mode's promise is that the children not
            // tapped are recorded present, so the morning where nobody is away
            // is one tap. Same rule as the web's.
            label: _saving ? 'Saving…' : 'Save',
            onSave: _saving ? null : _save,
          )
        : null;

    return SRScaffold(
      header: PageHead(
          title: 'Mark attendance',
          sub: _class == null ? 'Pick a class' : '${_where()} · ${_dayLabel()}',
          glyph: 'attendance'),
      dock: staffDock,
      bottom: saveBar,
      children: [
        // ── which class, which section, which day ──
        SRCard(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            if (_loadingClasses)
              Row(children: [
                SizedBox(
                    width: 15,
                    height: 15,
                    child: CircularProgressIndicator(
                        strokeWidth: 2, color: c.brandSolid)),
                const SizedBox(width: 10),
                Text('Finding your classes…',
                    style: TextStyle(fontSize: 12.5, color: c.muted)),
              ])
            else if (_classesError != null)
              Text(_classesError!,
                  style: TextStyle(fontSize: 12.5, height: 1.4, color: c.muted))
            else if (_classes.isEmpty)
              Text(
                  'No class is open to you for this year. A register is marked '
                  'by the people the school has given the attendance module to.',
                  style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted))
            else ...[
              const KLabel('CLASS'),
              const SizedBox(height: 7),
              Wrap(spacing: 7, runSpacing: 7, children: [
                for (final k in _classes)
                  _chip(c, k.name, k.id == _class?.id, () {
                    setState(() {
                      _class = k;
                      _section =
                          k.sections.isEmpty ? null : k.sections.first;
                    });
                    _loadRoll();
                  }),
              ]),
              if ((_class?.sections ?? const []).isNotEmpty) ...[
                const SizedBox(height: 11),
                const KLabel('SECTION'),
                const SizedBox(height: 7),
                Wrap(spacing: 7, runSpacing: 7, children: [
                  for (final sec in _class!.sections)
                    _chip(c, sec.$2, sec.$1 == _section?.$1, () {
                      setState(() => _section = sec);
                      _loadRoll();
                    }),
                ]),
              ],
              const SizedBox(height: 11),
              Row(children: [
                const KLabel('DAY'),
                const Spacer(),
                GestureDetector(
                  onTap: _pickDay,
                  child: Row(mainAxisSize: MainAxisSize.min, children: [
                    Icon(Icons.calendar_today_outlined,
                        size: 14, color: c.brandInk),
                    const SizedBox(width: 6),
                    Text(_dayLabel(),
                        style: TextStyle(
                            fontSize: 13,
                            fontWeight: FontWeight.w600,
                            color: c.brandInk)),
                  ]),
                ),
              ]),
              const SizedBox(height: 11),
              const KLabel('HOW TO MARK'),
              const SizedBox(height: 7),
              RegisterModeSwitch(
                quick: _quick,
                onChanged: (quick) => setState(() => _quick = quick),
              ),
            ],
          ]),
        ),
        const SizedBox(height: 12),

        // The school calendar has this class off. Said before the roll, not
        // after a full roll has been tapped and Save refused — the web's
        // banner, in the web's words.
        if (leaveDay != null && !_loadingRoll) ...[
          SRCard(
            accent: c.tone[Tone.destructive],
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Icon(Icons.beach_access_outlined,
                  size: 17, color: c.tone[Tone.destructive]),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                          leaveDay.wholeSchool
                              ? 'Leave day — ${leaveDay.name}'
                              : '${_class?.name ?? 'This class'} is on leave — ${leaveDay.name}',
                          style: const TextStyle(
                              fontSize: 13.5, fontWeight: FontWeight.w600)),
                      const SizedBox(height: 3),
                      Text(
                          'The school calendar has '
                          '${leaveDay.wholeSchool ? 'the whole school' : _class?.name ?? 'this class'} '
                          'on leave on ${_dayLabel()}, so attendance is not '
                          'taken and the day is left out of attendance '
                          'percentages. To take it, change the leave on the '
                          'school calendar.',
                          style: TextStyle(
                              fontSize: 12, height: 1.45, color: c.muted)),
                    ]),
              ),
            ]),
          ),
          const SizedBox(height: 12),
        ],

        if (_loadingRoll)
          const Center(
              child: Padding(
                  padding: EdgeInsets.all(28), child: CircularProgressIndicator()))
        else if (_roll.error != null)
          SRCard(
            accent: c.tone[Tone.destructive],
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const Text('The roll could not be read',
                  style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
              const SizedBox(height: 6),
              Text(_roll.error!,
                  style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted)),
              const SizedBox(height: 12),
              BrandButton('Try again',
                  ghost: true, icon: Icons.refresh, onTap: _loadRoll),
            ]),
          )
        else if (_roll.loaded && rows.isEmpty)
          SRCard(
            padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 26),
            child: Column(children: [
              Icon(Icons.groups_outlined, size: 30, color: c.faint),
              const SizedBox(height: 10),
              const Text('Nobody on this roll',
                  style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
              const SizedBox(height: 4),
              Text('No active student is enrolled in ${_where()} this year.',
                  textAlign: TextAlign.center,
                  style: TextStyle(fontSize: 12.5, color: c.muted)),
            ]),
          )
        else if (rows.isNotEmpty) ...[
          SRCard(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Expanded(
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const KLabel('MARKED'),
                        Text(
                            '$present / ${rows.length} present'
                            '${away.isEmpty ? '' : ' · ${away.length} absent'}',
                            style: const TextStyle(
                                fontSize: 15, fontWeight: FontWeight.w600)),
                        Text(
                            !mayMark
                                ? 'Read only'
                                : _quick
                                    ? 'Tap the children who are away · hold for more'
                                    : 'Tap a status under a name to change it',
                            style: TextStyle(fontSize: 11.5, color: c.muted)),
                      ]),
                ),
                Pill(_roll.alreadyTaken ? 'Already taken' : 'Not taken yet',
                    tone: _roll.alreadyTaken ? Tone.success : Tone.warning,
                    dot: true),
              ]),
              const SizedBox(height: 9),
              Meter(value: rows.isEmpty ? 0 : present / rows.length),
              const SizedBox(height: 11),
              Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Expanded(
                  // A Wrap, not a Row: a school with three statuses of its
                  // own has eight tallies, and a Row of eight overflows a
                  // phone.
                  child: Wrap(spacing: 7, runSpacing: 7, children: [
                    // The built-ins count only the rows WITHOUT a school
                    // status, so "P 36 · OD 2" adds up to the class rather
                    // than counting the two on duty twice.
                    _tally(c, 'P', plain('P'), Tone.success),
                    _tally(c, 'L', plain('L'), Tone.warning),
                    _tally(c, 'A', plain('A'), Tone.destructive),
                    // Only when the day holds one: a tally of zero leaves on
                    // an ordinary morning is noise, and a day the office has
                    // granted leave on must not look like a day nobody is away.
                    if (plain('LV') > 0) _tally(c, 'LV', plain('LV'), Tone.info),
                    if (onHoliday > 0) _tally(c, 'H', onHoliday, Tone.neutral),
                    for (final t in _roll.statuses)
                      if (rows.any((r) => r.typeIdToWrite == t.id))
                        _tally(c, t.code,
                            rows.where((r) => r.typeIdToWrite == t.id).length,
                            registerTone(t.letter)),
                  ]),
                ),
                const SizedBox(width: 8),
                // Everyone is here, then correct the two who are not.
                if (mayMark)
                  GestureDetector(
                    onTap: _allPresent,
                    child: Container(
                      padding:
                          const EdgeInsets.symmetric(horizontal: 11, vertical: 7),
                      decoration: BoxDecoration(
                        color: c.toneBg[Tone.brand],
                        borderRadius: BorderRadius.circular(999),
                      ),
                      child: Text('All present',
                          style: TextStyle(
                              fontSize: 11.5,
                              fontWeight: FontWeight.w700,
                              color: c.brandInk)),
                    ),
                  ),
              ]),
              // Who is down as away, by name — the list a teacher reads back
              // before saving, and the whole of what Quick mode asked her for.
              if (away.isNotEmpty) ...[
                const SizedBox(height: 9),
                Text.rich(
                  TextSpan(children: [
                    TextSpan(
                        text: 'Absent: ',
                        style: TextStyle(
                            fontWeight: FontWeight.w700,
                            color: c.tone[Tone.destructive])),
                    TextSpan(
                        text: away
                            .map((r) => r.rollNo.isEmpty
                                ? r.name
                                : '${r.name} (${r.rollNo})')
                            .join(', ')),
                  ]),
                  style: TextStyle(fontSize: 12, height: 1.45, color: c.muted),
                ),
              ],
              // A register already taken is CORRECTED here, not replaced
              // quietly — somebody else may have marked it.
              if (_roll.alreadyTaken) ...[
                const SizedBox(height: 9),
                Text(
                    'This register was already taken for ${_dayLabel()}. '
                    '${mayMark ? 'Change any mark and save again to correct it.' : ''}',
                    style: TextStyle(fontSize: 11.5, height: 1.4, color: c.faint)),
              ],
            ]),
          ),
          const SizedBox(height: 12),
          if (_quick) ...[
            if (mayMark && !_roll.alreadyTaken) ...[
              Container(
                padding:
                    const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                decoration: BoxDecoration(
                  color: c.canvas,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: c.hairline),
                ),
                child: Text(
                    'Everyone starts present. Tap only the children who are '
                    'away, then save — the rest are recorded present for you. '
                    'Hold a name for late, leave'
                    '${_roll.statuses.any((t) => t.isActive) ? ' or ' : ''}'
                    '${_roll.statuses.where((t) => t.isActive).take(3).map((t) => t.name).join(', ')}.',
                    style: TextStyle(fontSize: 12, height: 1.45, color: c.muted)),
              ),
              const SizedBox(height: 12),
            ],
            QuickRollGrid(
                rows: rows,
                onTap: mayMark ? _tapQuick : null,
                onHold: mayMark ? _hold : null),
          ] else ...[
          // What each code means — the school's own included — said once
          // above the roll rather than on every row.
          RegisterLegend(statuses: _roll.choices),
          const SizedBox(height: 10),
          SRCard(
            child: Column(children: [
              for (final (i, r) in rows.indexed) ...[
                if (i > 0) Container(height: 1, color: c.hairline),
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 10),
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                  Row(children: [
                    Avatar(r.initials, size: 36, hueShift: 1),
                    const SizedBox(width: 11),
                    Expanded(
                      child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(r.name,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                    fontSize: 13.5,
                                    fontWeight: FontWeight.w600)),
                            Text(
                                [
                                  if (r.rollNo.isNotEmpty) 'Roll ${r.rollNo}',
                                  // The school's own name for the mark, when
                                  // the web set one — "On Duty" reads as P
                                  // in the letter, and says why here.
                                  if (r.shownType != null) r.shownType!,
                                  // Why this child is expected to be away.
                                  // The roll carries the application covering
                                  // the day (`RollRow.leave`) and nothing drew
                                  // it, so a teacher marking a register had no
                                  // way of knowing the office had already
                                  // granted the absence — which is the one
                                  // thing on the row that changes what she
                                  // taps. The browser prints the same two
                                  // states on its own rows.
                                  if (r.leave != null)
                                    r.leave!.approved
                                        ? 'Leave granted · ${r.leave!.type}'
                                        : 'Leave requested · ${r.leave!.type}',
                                  if (r.remark.isNotEmpty) r.remark,
                                ].join(' · '),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style:
                                    TextStyle(fontSize: 11.5, color: c.muted)),
                          ]),
                    ),
                    // Why — "went home ill after lunch".
                    //
                    // `RollRow.remark` was read off the stored row, echoed
                    // back unchanged on save and joined into the grey
                    // subtitle, and there was no way anywhere on this screen
                    // to TYPE one. So the sentence that makes an absence
                    // usable — who rang in, why the child went home — could
                    // only be written at a browser, and the office then
                    // telephoned the parent to ask what the teacher already
                    // knew. The web gives every detailed-mode row the same
                    // field under the name, capped at 200 characters
                    // (`attendanceEntrySchema`), and flags the rows that
                    // carry one. Offered only where marking is offered: a
                    // read-only register may not be annotated either.
                    if (mayMark)
                      GestureDetector(
                        behavior: HitTestBehavior.opaque,
                        onTap: () => _editRemark(r),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(
                              horizontal: 4, vertical: 7),
                          child: Icon(
                              r.remark.trim().isEmpty
                                  ? Icons.note_add_outlined
                                  : Icons.sticky_note_2_outlined,
                              size: 18,
                              color: r.remark.trim().isEmpty
                                  ? c.faint
                                  : c.brandInk),
                        ),
                      ),
                  ]),
                  const SizedBox(height: 8),
                  Padding(
                    padding: const EdgeInsets.only(left: 47),
                    child: RegisterStatusChips(
                      row: r,
                      choices: _choicesFor(r),
                      onPick: mayMark ? (t) => _choose(r, t) : null,
                    ),
                  ),
                      ]),
                ),
              ],
            ]),
          ),
          ],
          const SizedBox(height: 12),
          if (mayMark) ...[
            // Save lives in the bar at the foot of the screen (`bottom:`
            // below), in view the whole time a class of forty is being
            // marked — it used to be under the last name on the roll.
            // The family is told from here too, now: [Register.save] asks
            // the server route behind `AlertPing` for one firing per child
            // whose mark changed to absent or late — the browser's own rule.
            // This line used to say the message went out only from the web,
            // which stopped being true when that route landed, and a teacher
            // who believes the parents were NOT told rings them twice.
            Center(
              child: Text(
                'Families of children newly marked absent or late are told, '
                'as from the web, when the school has those alerts on.',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 11.5, height: 1.4, color: c.faint),
              ),
            ),
          ]
          // The lock card names the grant or the closed year. A calendar leave
          // day has already said why, in its own banner above the roll.
          else if (closedYear != null)
            SRCard(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
              child: Row(children: [
                Icon(Icons.lock_outline, size: 16, color: c.faint),
                const SizedBox(width: 9),
                Expanded(
                  child: Text(closedYear,
                      style: TextStyle(fontSize: 12.5, color: c.muted)),
                ),
              ]),
            ),
        ],
      ],
    );
  }

  Widget _chip(SRColors c, String label, bool on, VoidCallback onTap) =>
      GestureDetector(
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
          decoration: BoxDecoration(
            color: on ? c.toneBg[Tone.brand] : c.canvas,
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: on ? c.brandSolid : c.hairline),
          ),
          child: Text(label,
              style: TextStyle(
                  fontSize: 12.5,
                  fontWeight: FontWeight.w600,
                  color: on ? c.brandInk : c.muted)),
        ),
      );

  /* ─────────────────────────── showroom ──────────────────────────────── */

  Widget _showroom(BuildContext context) {
    final c = context.sr;
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) => SRScaffold(
        header: const PageHead(
            title: 'Mark attendance',
            sub: 'Demo data · Class V A',
            glyph: 'attendance'),
        dock: staffDock,
        children: [
          SRCard(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Expanded(
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const KLabel('MARKED'),
                        Text(
                            '${_app.regPresent} / ${_app.reg.length} present · '
                            'tap a state to change it',
                            style: const TextStyle(
                                fontSize: 15, fontWeight: FontWeight.w600)),
                      ]),
                ),
                Pill(_app.regSubmitted ? 'Submitted' : 'Draft',
                    tone: _app.regSubmitted ? Tone.success : Tone.warning,
                    dot: true),
              ]),
              const SizedBox(height: 9),
              Meter(
                  value: _app.reg.isEmpty
                      ? 0
                      : _app.regPresent / _app.reg.length),
              const SizedBox(height: 11),
              Row(children: [
                _tally(c, 'P', _app.reg.where((r) => r.state == 'P').length,
                    Tone.success),
                const SizedBox(width: 7),
                _tally(c, 'L', _app.reg.where((r) => r.state == 'L').length,
                    Tone.warning),
                const SizedBox(width: 7),
                _tally(c, 'A', _app.reg.where((r) => r.state == 'A').length,
                    Tone.destructive),
                const Spacer(),
                if (!_app.regSubmitted)
                  GestureDetector(
                    onTap: _app.markAllPresent,
                    child: Container(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 11, vertical: 7),
                      decoration: BoxDecoration(
                        color: c.toneBg[Tone.brand],
                        borderRadius: BorderRadius.circular(999),
                      ),
                      child: Text('All present',
                          style: TextStyle(
                              fontSize: 11.5,
                              fontWeight: FontWeight.w700,
                              color: c.brandInk)),
                    ),
                  ),
              ]),
            ]),
          ),
          const SizedBox(height: 12),
          SRCard(
            child: Column(children: [
              for (final (i, r) in _app.reg.indexed) ...[
                if (i > 0) Container(height: 1, color: c.hairline),
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 9),
                  child: Row(children: [
                    Avatar(r.initials, size: 36, hueShift: 1),
                    const SizedBox(width: 11),
                    Expanded(
                      child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(r.name,
                                style: const TextStyle(
                                    fontSize: 13.5,
                                    fontWeight: FontWeight.w600)),
                            Text(r.note,
                                style: TextStyle(
                                    fontSize: 11.5, color: c.muted)),
                          ]),
                    ),
                    const SizedBox(width: 8),
                    _StateButton(r),
                  ]),
                ),
              ],
            ]),
          ),
          const SizedBox(height: 12),
          BrandButton(
              _app.regSubmitted ? 'Submitted — demo only' : 'Submit the register',
              icon: Icons.check,
              onTap: _app.regSubmitted ? null : _app.submitRegister),
          const SizedBox(height: 8),
          Center(
            child: Text('Demo data — nothing here is written.',
                style: TextStyle(fontSize: 12, color: c.faint)),
          ),
        ],
      ),
    );
  }
}

/// The colour a status wears: what it counts as (the web's `MARK_TONE`).
Tone registerTone(String letter) => switch (letter) {
      'P' => Tone.success,
      'L' => Tone.warning,
      'LV' => Tone.info,
      'H' => Tone.neutral,
      _ => Tone.destructive,
    };

/// Whether [choice] is the answer [row] currently holds.
bool registerChoiceOn(RollRow row, RegisterStatus choice) => choice.isBuiltIn
    ? row.typeIdToWrite == null && row.status == choice.letter
    : row.typeIdToWrite == choice.id;

/// Detailed mode's row of answers: every status the register offers, as short
/// codes, the one held filled in. One tap answers the row — the web's row of
/// choices (`StatusChoice`) on a phone.
class RegisterStatusChips extends StatelessWidget {
  const RegisterStatusChips(
      {super.key, required this.row, required this.choices, this.onPick});
  final RollRow row;
  final List<RegisterStatus> choices;

  /// Null when the register is read-only — the chips still say what it is.
  final void Function(RegisterStatus)? onPick;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    Widget chip(String code, String name, Tone tone, bool on, VoidCallback? tap) =>
        Semantics(
          button: tap != null,
          selected: on,
          label: name,
          excludeSemantics: true,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: tap,
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 120),
              // No `alignment` here: a Container with one grows to fill the
              // Wrap's width, and every chip took a line of its own.
              constraints: const BoxConstraints(minWidth: 40, minHeight: 32),
              padding: const EdgeInsets.symmetric(horizontal: 10),
              decoration: BoxDecoration(
                color: on ? c.tone[tone] : c.card,
                borderRadius: BorderRadius.circular(9),
                border: Border.all(
                    color: on ? c.tone[tone]! : c.hairline, width: on ? 1.4 : 1),
              ),
              child: Center(
                widthFactor: 1,
                heightFactor: 1,
                child: Text(code,
                    style: TextStyle(
                        fontSize: 12.5,
                        fontWeight: FontWeight.w700,
                        color: on ? Colors.white : c.tone[tone])),
              ),
            ),
          ),
        );

    return Wrap(spacing: 6, runSpacing: 6, children: [
      // A holiday is the school's word, never one child's: it is shown where
      // the day already says it, and is not a choice.
      if (row.status == 'H') chip('H', 'Holiday', Tone.neutral, true, null),
      for (final t in choices)
        chip(t.code, t.name, registerTone(t.letter), registerChoiceOn(row, t),
            onPick == null ? null : () => onPick!(t)),
    ]);
  }
}

/// What the codes mean, the school's own included — once, above the roll.
class RegisterLegend extends StatelessWidget {
  const RegisterLegend({super.key, required this.statuses});
  final List<RegisterStatus> statuses;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: c.canvas,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: c.hairline),
      ),
      child: Wrap(spacing: 12, runSpacing: 6, children: [
        for (final t in statuses)
          Row(mainAxisSize: MainAxisSize.min, children: [
            Text(t.code,
                style: TextStyle(
                    fontSize: 11.5,
                    fontWeight: FontWeight.w800,
                    color: c.tone[registerTone(t.letter)])),
            const SizedBox(width: 4),
            Text(t.isHalfDay ? '${t.name} (½ day)' : t.name,
                style: TextStyle(fontSize: 11.5, color: c.muted)),
          ]),
      ]),
    );
  }
}

/// The full list for one child, in a sheet: Quick mode's hold.
class RegisterStatusSheet extends StatelessWidget {
  const RegisterStatusSheet({super.key, required this.row, required this.choices});
  final RollRow row;
  final List<RegisterStatus> choices;

  static Future<RegisterStatus?> open(BuildContext context,
          {required RollRow row, required List<RegisterStatus> choices}) =>
      showModalBottomSheet<RegisterStatus>(
        context: context,
        backgroundColor: Colors.transparent,
        isScrollControlled: true,
        useSafeArea: true,
        builder: (_) => RegisterStatusSheet(row: row, choices: choices),
      );

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Container(
      constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.85),
      decoration: BoxDecoration(
        color: c.card,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      ),
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 18),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        Container(
          width: 38,
          height: 4,
          decoration:
              BoxDecoration(color: c.hairline, borderRadius: BorderRadius.circular(99)),
        ),
        const SizedBox(height: 12),
        Align(
          alignment: Alignment.centerLeft,
          child: Text('Mark ${row.name}',
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
        ),
        if (row.rollNo.isNotEmpty)
          Align(
            alignment: Alignment.centerLeft,
            child: Text('Roll ${row.rollNo}',
                style: TextStyle(fontSize: 12, color: c.muted)),
          ),
        const SizedBox(height: 10),
        Flexible(
          child: SingleChildScrollView(
            child: Column(children: [
              for (final t in choices)
                _StatusOption(
                  status: t,
                  on: registerChoiceOn(row, t),
                  onTap: () => Navigator.of(context).pop(t),
                ),
            ]),
          ),
        ),
      ]),
    );
  }
}

class _StatusOption extends StatelessWidget {
  const _StatusOption({required this.status, required this.on, required this.onTap});
  final RegisterStatus status;
  final bool on;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final tone = registerTone(status.letter);
    return Padding(
      padding: const EdgeInsets.only(bottom: 7),
      child: Semantics(
        button: true,
        selected: on,
        label: status.name,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: onTap,
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            decoration: BoxDecoration(
              color: on ? c.toneBg[tone] : c.canvas,
              borderRadius: BorderRadius.circular(13),
              border: Border.all(color: on ? c.tone[tone]! : c.hairline, width: on ? 1.4 : 1),
            ),
            child: Row(children: [
              Container(
                constraints: const BoxConstraints(minWidth: 40),
                height: 34,
                padding: const EdgeInsets.symmetric(horizontal: 8),
                alignment: Alignment.center,
                decoration: BoxDecoration(
                    color: c.tone[tone], borderRadius: BorderRadius.circular(9)),
                child: Text(status.code,
                    style: const TextStyle(
                        fontSize: 12.5, fontWeight: FontWeight.w800, color: Colors.white)),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(status.name,
                      style: TextStyle(
                          fontSize: 14, fontWeight: FontWeight.w600, color: c.ink)),
                  if (!status.isBuiltIn || status.countsAs == 'leave')
                    Text(status.isBuiltIn ? 'Away with the school’s knowledge' : status.meaning,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontSize: 11.5, height: 1.35, color: c.muted)),
                ]),
              ),
              if (on) Icon(Icons.check_circle, size: 20, color: c.tone[tone]),
            ]),
          ),
        ),
      ),
    );
  }
}

/// The Save bar: what the register will say, and the button, in view the
/// whole time the roll is being marked.
class RegisterSaveBar extends StatelessWidget {
  const RegisterSaveBar({
    super.key,
    required this.headline,
    required this.note,
    required this.label,
    this.onSave,
  });
  final String headline, note, label;
  final VoidCallback? onSave;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Row(children: [
      const SizedBox(width: 6),
      Expanded(
        child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(headline,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: c.ink)),
              Text(note,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 11.5, color: c.muted)),
            ]),
      ),
      const SizedBox(width: 10),
      BrandButton(label, icon: Icons.check, onTap: onSave),
    ]);
  }
}

/// Quick or Detailed — the web register's "How to mark" switch.
class RegisterModeSwitch extends StatelessWidget {
  const RegisterModeSwitch({super.key, required this.quick, required this.onChanged});
  final bool quick;
  final ValueChanged<bool> onChanged;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    Widget segment(bool value, IconData icon, String label, String hint) {
      final on = quick == value;
      return Expanded(
        child: Semantics(
          button: true,
          selected: on,
          label: '$label: $hint',
          excludeSemantics: true,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: () => onChanged(value),
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 150),
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 7),
              decoration: BoxDecoration(
                color: on ? c.toneBg[Tone.brand] : null,
                borderRadius: BorderRadius.circular(9),
                border: Border.all(
                    color: on ? c.brandSolid : const Color(0x00000000)),
              ),
              child: Column(children: [
                Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                  Icon(icon, size: 15, color: on ? c.brandInk : c.muted),
                  const SizedBox(width: 6),
                  Text(label,
                      style: TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w700,
                          color: on ? c.brandInk : c.muted)),
                ]),
                const SizedBox(height: 1),
                Text(hint,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 10.5, color: c.faint)),
              ]),
            ),
          ),
        ),
      );
    }

    return Container(
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(
        color: c.canvas,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: c.hairline),
      ),
      child: Row(children: [
        segment(true, Icons.grid_view_rounded, 'Quick', 'Tap only the absentees'),
        const SizedBox(width: 3),
        segment(false, Icons.view_list_rounded, 'Detailed', 'Late, leave, remarks'),
      ]),
    );
  }
}

/// Quick mode's roll: a tile per child, every one present until tapped.
///
/// The web's Quick grid (`PersonChip`s in `attendance-register.tsx`) on a
/// phone. A list row spends its width on a status letter nobody needs to read
/// on a morning where fifty-eight of sixty are in; a two-column grid shows
/// twice the class per screen and makes the two who are away the only red on
/// it. A present tile stays quiet — the colour belongs to the exceptions.
class QuickRollGrid extends StatelessWidget {
  const QuickRollGrid({super.key, required this.rows, this.onTap, this.onHold});
  final List<RollRow> rows;

  /// Null when the register is read-only — the tiles still say who is what.
  final void Function(RollRow)? onTap;

  /// A long press: the full list of statuses for that one child.
  final void Function(RollRow)? onHold;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(builder: (context, box) {
      const gap = 8.0;
      final columns = box.maxWidth >= 560 ? 3 : 2;
      final width = (box.maxWidth - gap * (columns - 1)) / columns;
      return Wrap(spacing: gap, runSpacing: gap, children: [
        for (final r in rows)
          SizedBox(
            width: width,
            child: _QuickTile(
                row: r,
                onTap: onTap == null ? null : () => onTap!(r),
                onHold: onHold == null ? null : () => onHold!(r)),
          ),
      ]);
    });
  }
}

class _QuickTile extends StatelessWidget {
  const _QuickTile({required this.row, this.onTap, this.onHold});
  final RollRow row;
  final VoidCallback? onTap;
  final VoidCallback? onHold;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final (Tone? tone, String? tag) = switch (row.status) {
      // A school status that counts as present ("On Duty", "Half day") is
      // tinted, so it is not lost among the plain presents.
      'P' => (row.shownType == null ? null : Tone.brand, row.shownType),
      'A' => (Tone.destructive, row.shownType ?? 'Absent'),
      'L' => (Tone.warning, row.shownType ?? 'Late'),
      'LV' => (
          Tone.info,
          row.shownType ??
              (row.leave == null
                  ? 'Leave'
                  : row.leave!.approved
                      ? 'Approved leave'
                      : 'Leave applied')
        ),
      'H' => (Tone.neutral, 'Holiday'),
      _ => (null, null),
    };
    final ink = tone == null ? null : c.tone[tone];
    return Semantics(
      button: onTap != null,
      label: '${row.name}${row.rollNo.isEmpty ? '' : ', roll ${row.rollNo}'}, '
          '${tag ?? 'Present'}',
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        onLongPress: onHold,
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 140),
          padding: const EdgeInsets.fromLTRB(8, 8, 9, 8),
          decoration: BoxDecoration(
            color: tone == null ? c.card : c.toneBg[tone],
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: ink ?? c.hairline, width: tone == null ? 1 : 1.4),
          ),
          child: Row(children: [
            // The roll number where the class has them, initials where not —
            // the number is what a teacher reads off the attendance book.
            Container(
              width: 30,
              height: 30,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                color: tone == null ? c.canvas : c.card,
                borderRadius: BorderRadius.circular(9),
              ),
              child: Text(row.rollNo.isNotEmpty ? row.rollNo : row.initials,
                  maxLines: 1,
                  style: TextStyle(
                      fontSize: row.rollNo.length > 3 ? 9.5 : 11.5,
                      fontWeight: FontWeight.w700,
                      color: ink ?? c.muted)),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(row.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                            fontSize: 12.5, fontWeight: FontWeight.w600)),
                    Text(
                        tag ??
                            (row.leave != null
                                ? 'Leave ${row.leave!.approved ? 'granted' : 'requested'}'
                                : 'Present'),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                            fontSize: 10.5,
                            fontWeight:
                                tone == null ? FontWeight.w500 : FontWeight.w700,
                            color: ink ?? c.faint)),
                  ]),
            ),
            if (row.remark.trim().isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(left: 4),
                child: Icon(Icons.sticky_note_2_outlined,
                    size: 13, color: ink ?? c.faint),
              ),
          ]),
        ),
      ),
    );
  }
}

Widget _tally(SRColors c, String letter, int n, Tone tone) => Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
      decoration: BoxDecoration(
        color: c.toneBg[tone],
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text('$letter $n',
          style: TextStyle(
              fontSize: 11.5, fontWeight: FontWeight.w700, color: c.tone[tone])),
    );

class _StateButton extends StatelessWidget {
  const _StateButton(this.row);
  final RegRow row;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final tone = switch (row.state) {
      'P' => Tone.success,
      'L' => Tone.warning,
      _ => Tone.destructive,
    };
    return GestureDetector(
      onTap: _app.regSubmitted ? null : () => _app.cycle(row),
      child: Container(
        width: 40,
        height: 30,
        decoration: BoxDecoration(color: c.toneBg[tone], borderRadius: BorderRadius.circular(10)),
        child: Center(
          child: Text(row.state,
              style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: c.tone[tone])),
        ),
      ),
    );
  }
}

// ═════════════════════════ Marks entry ═════════════════════════

// ═════════════════════════ Approvals ═════════════════════════

/// The approvals desk — a colleague's leave and a child's, in one queue.
///
/// This screen used to be a fixture: two hand-written requests in `AppState`,
/// and an Approve button that set a field on them. The parent side has filed
/// REAL rows into `student_leave_requests` since the leave work landed, so the
/// one cross-side flow the app leads with — a family raises it, the school
/// answers, the family sees the answer — ended in a queue nobody could see.
///
/// Both halves are live now, and they are deliberately not merged: a child's
/// leave is decided by the named class teacher through `decide_student_leave`,
/// a colleague's walks an approval chain through `decide_leave_approval`, and
/// each row remembers which it is. See `LeaveDesk`.
///
/// "Take it back" is gone from the live path on purpose. A chain decision
/// moves the request on to the next level the moment it is taken, and there is
/// no function that walks it backwards — offering an undo that the server
/// would refuse is worse than not offering one. The showroom keeps it, because
/// there it is only moving a Dart field.
class StaffApprovalsScreen extends StatefulWidget {
  const StaffApprovalsScreen({super.key});
  @override
  State<StaffApprovalsScreen> createState() => _StaffApprovalsScreenState();
}

class _StaffApprovalsScreenState extends State<StaffApprovalsScreen> with YearAware<StaffApprovalsScreen> {
  /// A change of academic year is a change of everything on this
  /// screen: the roll, the ledger and the register all belong to one
  /// session. `initState` has already run, so this is what re-reads.
  @override
  void onYearChanged() => _load();

  String _lens = 'waiting';

  /* ── the live queue ─────────────────────────────────────────────────── */
  ApprovalQueue _q = ApprovalQueue.empty;
  bool _loading = true;

  /// The row whose note is being written, and what has been typed.
  PendingDecision? _decidingLive;
  bool _liveOk = true;

  /// The row being written to the server, so one card spins rather than the
  /// page — and so a double tap cannot send two decisions.
  String? _sending;

  /// The papers on each request, keyed by request id (0593).
  ///
  /// Shown on the queue itself rather than behind a tap: a certificate is
  /// usually the whole basis of the decision, and a queue that hides it is a
  /// queue decided without it.
  Map<String, List<LeaveDoc>> _docs = const {};

  /* ── the showroom's fixtures ────────────────────────────────────────── */
  Approval? _deciding;
  bool _decidingOk = true;

  final _note = TextEditingController();

  @override
  void initState() {
    super.initState();
    if (!_app.isShowroom) _load();
  }

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final q = await LeaveDesk.load();
    if (!mounted) return;
    setState(() {
      _q = q;
      _loading = false;
    });
    await _loadDocs();
  }

  /// Two queries for the whole queue — one per side — rather than one per card.
  ///
  /// A staff request id must never be matched against the student column, so
  /// the two sides are asked separately and merged; the ids come from different
  /// tables and cannot collide.
  Future<void> _loadDocs() async {
    // `notYetMine` too: a level-2 approver reads the certificate while level 1
    // is still deciding, so it is not news when the request reaches her.
    final all = [..._q.waiting, ..._q.notYetMine, ..._q.decided];
    final staff = [for (final d in all) if (!d.isStudent) d.id];
    final students = [for (final d in all) if (d.isStudent) d.id];
    final maps = await Future.wait([
      LeaveDocs.forRequests(staff, LeaveSide.staff),
      LeaveDocs.forRequests(students, LeaveSide.student),
    ]);
    if (!mounted) return;
    setState(() => _docs = {...maps[0], ...maps[1]});
  }

  /// Look at one inside the app — a photo or a PDF — so the certificate can be
  /// read beside the request it supports. Anything else goes to another app.
  Future<void> _openDoc(LeaveDoc doc) => LeaveDocViewer.open(context, doc);

  /// Read-only: an approver may open every paper on an application and remove
  /// none. 0593 gives them no delete, and no insert either.
  Widget _docsOn(SRColors c, PendingDecision d) {
    final docs = _docs[d.id] ?? const <LeaveDoc>[];
    if (docs.isEmpty) return const SizedBox.shrink();

    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      const SizedBox(height: 10),
      for (final doc in docs)
        Padding(
          padding: const EdgeInsets.only(bottom: 6),
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: () => _openDoc(doc),
            child: Row(children: [
              Icon(Icons.attach_file, size: 14, color: c.faint),
              const SizedBox(width: 7),
              Expanded(
                child: Text(doc.label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: 12.5,
                      color: c.brandInk,
                      decoration: TextDecoration.underline,
                      decorationColor: c.hairline,
                    )),
              ),
              const SizedBox(width: 6),
              Text(leaveBytesLabel(doc.sizeBytes),
                  style: TextStyle(fontSize: 11, color: c.faint)),
            ]),
          ),
        ),
    ]);
  }

  void _toast(String s) =>
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s)));

  /* ──────────────────────────── live ─────────────────────────────────── */

  void _openLive(PendingDecision d, bool ok) {
    setState(() {
      _decidingLive = d;
      _liveOk = ok;
      _note.clear();
    });
  }

  Future<void> _commitLive() async {
    final d = _decidingLive;
    if (d == null || _sending != null) return;
    setState(() => _sending = d.id);
    final message = await LeaveDesk.decide(d, _liveOk, note: _note.text);
    if (!mounted) return;
    setState(() => _sending = null);
    if (message != null) {
      _toast(message);
      return;
    }
    setState(() => _decidingLive = null);
    // "has been told" was not true from this surface. The browser's
    // `decideLeaveRequest` fires `staff.leave_approved` / `staff.leave_rejected`
    // at the applicant and `decideStudentLeaveRequest` fires the student pair
    // at the child; the phone calls the two decide RPCs and nothing else, and
    // there is no trigger on the table either — so no SMS, e-mail, push or
    // bell leaves the building when a decision is taken here. The decision IS
    // recorded, and the applicant finds it when they next look, which is what
    // this now says. See the handoff on `leave_data.dart`: when the dispatch
    // is wired there this sentence can go back to naming it.
    _toast(_liveOk
        ? 'Approved — ${d.who} sees it on their next visit'
        : 'Not approved, with your reason');
    await _load();
  }

  @override
  Widget build(BuildContext context) {
    if (_app.isShowroom) return _showroom(context);

    final c = context.sr;
    final waiting = _q.waiting;
    final decided = _q.decided;
    final mineWaiting = _q.waitingMine;
    final othersWaiting = _q.waitingOthers;

    /*
      Pending, named on this login, and not hers to answer yet.

      These rows used to be filed under `decided` and drawn under the figure
      headed ANSWERED with the pill "Answered" on them. They are not answered:
      0591 computes `actionable` false for a chain member standing at a level
      the request has not reached, and false for the reader's OWN application —
      both `pending`. So a Principal at level 2 opened this screen while level
      1 was still open, read her colleague's request as decided, and never
      chased level 1.

      They are shown rather than dropped — the browser's "Your people" filters
      them out altogether — because a screen that can say "waiting at an
      earlier level" is better than one that says nothing. What it must never
      do is call them answered or draw Approve on them.
    */
    final notYetMine = _q.notYetMine;
    // In the `shown` list as well as in their own section below, because
    // `shown.isEmpty` is what draws "The queue is clear" — without them a
    // queue holding nothing but an earlier level's open request would have
    // printed that over the top of them and drawn none of them.
    final shown = _lens == 'waiting'
        ? [...waiting, ...notYetMine]
        : _lens == 'all'
            ? [...waiting, ...notYetMine, ...decided]
            : decided;

    return SRScaffold(
      header: PageHead(
        title: 'Approvals',
        sub: _loading
            ? 'Reading your queue…'
            : waiting.isEmpty
                ? 'Nothing waiting'
                : '${waiting.length} waiting on you',
        glyph: 'staff',
      ),
      dock: staffDock,
      dockIndex: 2,
      children: [
        // The figures that switch the list are not on the web's approvals
        // page, which lists what waits and then what was recently decided.
        // See `web_parity.dart`.
        if (appOnlyExtras) ...[
        SRCard(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 13),
          child: Row(children: [
            _fig(c, 'WAITING', '${waiting.length}', Tone.warning, 'waiting'),
            _vr(c),
            _fig(c, 'ANSWERED', '${decided.length}', Tone.success, 'approved'),
            _vr(c),
            _fig(
                c,
                'EVERYTHING',
                '${waiting.length + notYetMine.length + decided.length}',
                Tone.neutral,
                'all'),
          ]),
        ),
        const SizedBox(height: 14),
        ],

        if (_loading)
          const Center(
              child: Padding(
                  padding: EdgeInsets.all(28), child: CircularProgressIndicator()))
        else if (_q.error != null)
          SRCard(
            accent: c.tone[Tone.destructive],
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const Text('The queue could not be read',
                  style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
              const SizedBox(height: 6),
              Text(_q.error!,
                  style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted)),
              const SizedBox(height: 12),
              BrandButton('Try again', ghost: true, icon: Icons.refresh, onTap: _load),
            ]),
          )
        else if ((appOnlyExtras ? shown : waiting).isEmpty)
          SRCard(
            padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 26),
            child: Column(children: [
              Icon(Icons.task_alt, size: 30, color: c.faint),
              const SizedBox(height: 10),
              Text(_lens == 'waiting' ? 'The queue is clear' : 'Nothing here',
                  style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
              const SizedBox(height: 4),
              Text(
                  _lens == 'waiting'
                      ? _emptyWhy()
                      : 'Nothing has been answered from this phone yet.',
                  textAlign: TextAlign.center,
                  style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted)),
              const SizedBox(height: 14),
              BrandButton('Refresh', ghost: true, icon: Icons.refresh, onTap: _load),
            ]),
          )
        else if (_lens == 'waiting') ...[
          // Split the way the browser splits it (`staff/leave/approvals`):
          // what is yours by name, then what the office may step into. One
          // merged list is how an administrator ends up answering a request
          // the class teacher is halfway through.
          if (mineWaiting.isNotEmpty) ...[
            _sectionHead(c, 'Waiting on you',
                'You are the class teacher named on these, or the chain has '
                'reached your name.',
                mineWaiting.length),
            const SizedBox(height: 11),
            for (final d in mineWaiting) ...[
              _liveCard(c, d, true),
              const SizedBox(height: 12),
            ],
          ],
          if (othersWaiting.isNotEmpty) ...[
            _sectionHead(c, 'Everyone else',
                'Waiting on somebody else. You can decide these because you '
                'administer leave — and a decision here settles the whole '
                'level, not just one name on it.',
                othersWaiting.length),
            const SizedBox(height: 11),
            for (final d in othersWaiting) ...[
              _liveCard(c, d, true),
              const SizedBox(height: 12),
            ],
          ],
          // The web leaves these out of its queue. See `web_parity.dart`.
          if (appOnlyExtras && notYetMine.isNotEmpty) ...[
            _sectionHead(c, 'Not yet yours',
                'Still open, and not yours to answer: an earlier level has it, '
                'or it is your own application.',
                notYetMine.length,
                pill: '${notYetMine.length} pending',
                tone: Tone.info),
            const SizedBox(height: 11),
            for (final d in notYetMine) ...[
              _liveCard(c, d, false, pending: true),
              const SizedBox(height: 12),
            ],
          ],
        ]
        else
          for (final d in shown) ...[
            _liveCard(c, d, waiting.contains(d),
                pending: notYetMine.contains(d)),
            const SizedBox(height: 12),
          ],

        // Without the figures to switch to them, the answered rows follow the
        // queue, as the web's "Recently decided" does.
        if (!appOnlyExtras &&
            !_loading &&
            _q.error == null &&
            decided.isNotEmpty) ...[
          if (waiting.isEmpty) const SizedBox(height: 14),
          _sectionHead(c, 'Recently decided',
              'Leave you were asked to approve, already settled.',
              decided.length,
              pill: '${decided.length} shown',
              tone: Tone.success),
          const SizedBox(height: 11),
          for (final d in decided) ...[
            _liveCard(c, d, false),
            const SizedBox(height: 12),
          ],
        ],

        Center(
          child: Text(
            'Decisions sign under your key — the audit trail shows who and when.',
            textAlign: TextAlign.center,
            style: TextStyle(fontSize: 12, color: c.faint),
          ),
        ),
      ],
    );
  }

  /// Why the queue is empty — one sentence, because the app cannot tell the
  /// two cases apart.
  ///
  /// This used to branch: "Nothing reaches this queue" when neither
  /// `mayDecideStudents` nor `mayDecideStaff` was set, and "Every application
  /// that reached you has an answer against it" otherwise. The first branch
  /// was dead. Both flags are set by nothing more than "the RPC did not
  /// throw", and `leave_queue_students()` and `leave_queue_staff()` are
  /// granted to `authenticated` and RETURN NO ROWS for a caller with no staff
  /// row and no chain rather than raising (0591) — so both are always true
  /// under a live session, and when a read genuinely fails the screen draws
  /// the error card above instead of this one.
  ///
  /// So the teacher who is nobody's class teacher and stands in nobody's
  /// chain was told "you are up to date" for ever. One sentence that says
  /// what PUTS rows here covers both readers, which is what the web's empty
  /// state does ("Requests appear here when someone who reports to you, or
  /// someone in a department you oversee, applies for leave") without
  /// claiming anything was answered.
  String _emptyWhy() =>
      'Nothing is waiting on you. A child’s leave comes to the named class '
      'teacher and a colleague’s to the people in their approval chain, so an '
      'empty queue may also mean neither of those is you yet.';

  /// A heading with its own count, so somebody can decide whether to scroll
  /// before they start scrolling. The browser's approvals screens do the same.
  Widget _sectionHead(SRColors c, String title, String hint, int count,
          {String? pill, Tone tone = Tone.warning}) =>
      Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(title,
                  style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700)),
              const SizedBox(height: 2),
              Text(hint,
                  style: TextStyle(fontSize: 12, height: 1.4, color: c.muted)),
            ]),
          ),
          const SizedBox(width: 10),
          Pill(pill ?? '$count waiting', tone: tone),
        ],
      );

  /// [waiting] is "yours to answer now"; [pending] is "open, but not yours
  /// yet". A row that is neither is answered. The three were two, and a
  /// pending row drawn as the second of them was positively asserted to have
  /// been decided.
  Widget _liveCard(SRColors c, PendingDecision d, bool waiting,
      {bool pending = false}) {
    final open = _decidingLive?.id == d.id;
    final busy = _sending == d.id;
    final answered = !waiting && !pending;
    final statusTone = switch (d.status) {
      'approved' => Tone.success,
      'rejected' => Tone.destructive,
      _ => Tone.neutral,
    };

    final card = SRCard(
      accent: waiting
          ? c.tone[Tone.warning]
          : pending
              ? c.tone[Tone.info]
              : null,
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Avatar(AppState.initialsOf(d.who), size: 38, hueShift: d.isStudent ? 1 : 3),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(d.who,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600)),
              Text(
                  [
                    if (d.whoSub.isNotEmpty) d.whoSub,
                    d.isStudent ? 'student leave' : 'staff leave',
                  ].join(' · '),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 11.5, color: c.muted)),
            ]),
          ),
          // A decided card says WHICH answer — it wore the bare word
          // "Answered" over an approval and a refusal alike.
          Pill(
              waiting
                  ? 'Waiting'
                  : pending
                      ? 'Pending'
                      : d.statusLabel,
              tone: waiting
                  ? Tone.warning
                  : pending
                      ? Tone.info
                      : statusTone,
              dot: waiting || pending),
        ]),
        const SizedBox(height: 9),
        Text('${d.type} · ${d.dates} · ${d.daysText}',
            style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
        // Who answered, and when — the question an approved request is opened
        // for. The full trail, level by level, is behind History.
        if (answered && (d.decidedBy != null || d.decidedAt != null)) ...[
          const SizedBox(height: 6),
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Icon(
                d.status == 'rejected'
                    ? Icons.cancel_outlined
                    : d.status == 'cancelled'
                        ? Icons.undo
                        : Icons.verified_outlined,
                size: 14,
                color: c.tone[statusTone]),
            const SizedBox(width: 6),
            Expanded(
              child: Text(
                  [
                    d.status == 'cancelled'
                        ? 'Withdrawn'
                        : '${d.statusLabel}${d.decidedBy == null ? '' : ' by ${d.decidedBy}'}',
                    if (d.decidedAt != null) leaveStamp(d.decidedAt),
                  ].join(' · '),
                  style: TextStyle(
                      fontSize: 12, height: 1.4, fontWeight: FontWeight.w600, color: c.muted)),
            ),
          ]),
        ],
        if (d.reason.isNotEmpty) ...[
          const SizedBox(height: 5),
          Text(d.reason,
              style: TextStyle(fontSize: 12.5, height: 1.5, color: c.muted)),
        ],
        // What the colleague has left of this kind, and what approving leaves
        // (0645). Pending staff rows only — a decided one is already spent.
        if (d.balance != null && (waiting || pending)) ...[
          const SizedBox(height: 7),
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Icon(Icons.account_balance_wallet_outlined, size: 13, color: c.faint),
            const SizedBox(width: 5),
            Expanded(
              child: Text('${d.type}: ${d.balance!.lineFor(d.days)}',
                  style: TextStyle(
                      fontSize: 11.5,
                      height: 1.4,
                      fontWeight: FontWeight.w600,
                      color: d.balance!.overdrawnBy(d.days)
                          ? c.tone[Tone.destructive]
                          : c.muted)),
            ),
          ]),
        ],
        if (d.level != null || pending) ...[
          const SizedBox(height: 7),
          Row(mainAxisSize: MainAxisSize.min, children: [
            Icon(Icons.layers_outlined, size: 13, color: c.faint),
            const SizedBox(width: 5),
            Expanded(
              child: Text(
                  // Said about the REQUEST, which is whose level it is.
                  //
                  // `PendingDecision.levelLine` reads "You are level 1 of 2",
                  // and the figures behind it are `current_level` and the
                  // chain's height — the request's position, never the
                  // reader's own step. So an administrator deciding as an
                  // override was told she was level 1 of a chain she is not
                  // in, and a level-2 approver looking at a request still at
                  // level 1 read "You are level 1 of 2". The figure was
                  // right and the sentence attributed it to the wrong party —
                  // on the only line of the card that explains why a
                  // decision may not move the request. The web says it as a
                  // property of the request too (`level 1 of 2`,
                  // leave-approvals.tsx:124).
                  pending
                      ? d.level == null
                          ? 'Open with somebody else — not yours to answer.'
                          : 'Standing at level ${d.level}'
                              '${d.levelOf == null ? '' : ' of ${d.levelOf}'}'
                              ' — not yours to answer yet.'
                      : 'At level ${d.level}'
                          '${d.levelOf == null ? '' : ' of ${d.levelOf}'}'
                          ' in the approval chain',
                  style: TextStyle(fontSize: 11.5, height: 1.4, color: c.faint)),
            ),
          ]),
        ],
        // Said on the card as well as over the section, because a card is what
        // somebody reads before they tap Approve — and this one is not theirs.
        if (waiting && !d.isMine) ...[
          const SizedBox(height: 7),
          Row(mainAxisSize: MainAxisSize.min, children: [
            Icon(Icons.gavel_outlined, size: 13, color: c.faint),
            const SizedBox(width: 5),
            Text(
                d.isStudent
                    ? 'Not your class — deciding as the office'
                    : 'Not your chain — deciding as the office',
                style: TextStyle(fontSize: 11.5, color: c.faint)),
          ]),
        ],

        // What was said when it was answered. A rejection whose reason is not
        // shown back to the person who wrote it reads as if nothing was said.
        if (!waiting && d.decisionNote.isNotEmpty) ...[
          const SizedBox(height: 10),
          Container(
            padding: const EdgeInsets.all(11),
            decoration: BoxDecoration(
              color: c.canvas,
              borderRadius: BorderRadius.circular(12),
              border: Border(left: BorderSide(color: c.hairline, width: 3)),
            ),
            child: Text('“${d.decisionNote}”',
                style: TextStyle(fontSize: 12.5, height: 1.45, color: c.ink)),
          ),
        ],

        _docsOn(c, d),

        // Every card opens — the decided ones especially.
        const SizedBox(height: 6),
        Align(
          alignment: Alignment.centerRight,
          child: LeaveHistoryButton(onTap: () => _openHistory(d)),
        ),

        if (waiting && !open) ...[
          const SizedBox(height: 11),
          Row(children: [
            Expanded(child: BrandButton('Approve', onTap: () => _openLive(d, true))),
            const SizedBox(width: 9),
            Expanded(
                child: BrandButton('Reject',
                    ghost: true, onTap: () => _openLive(d, false))),
          ]),
        ],
        if (open) ...[
          const SizedBox(height: 11),
          Container(height: 1, color: c.hairline),
          const SizedBox(height: 11),
          Row(children: [
            Icon(_liveOk ? Icons.check_circle_outline : Icons.cancel_outlined,
                size: 16, color: c.tone[_liveOk ? Tone.success : Tone.destructive]),
            const SizedBox(width: 7),
            Text(_liveOk ? 'Approving' : 'Rejecting',
                style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w700,
                    color: c.tone[_liveOk ? Tone.success : Tone.destructive])),
            const Spacer(),
            GestureDetector(
              onTap: busy ? null : () => setState(() => _decidingLive = null),
              child: Icon(Icons.close, size: 17, color: c.faint),
            ),
          ]),
          const SizedBox(height: 9),
          _noteField(c,
              hint: _liveOk
                  ? 'A line for ${d.isStudent ? 'the family' : 'them'} (optional)'
                  : 'Why — ${d.isStudent ? 'the family' : 'they'} sees this'),
          const SizedBox(height: 10),
          // Not "and tell them": nothing is sent from here (see `_commitLive`).
          // The note is still shown back to the applicant on their own screen,
          // which is what "they see this" above the field means.
          BrandButton(
              busy
                  ? 'Saving…'
                  : _liveOk
                      ? 'Record the approval'
                      : 'Record the refusal',
              icon: Icons.check,
              onTap: busy ? null : _commitLive),
        ],
      ]),
    );

    // A decided card has no buttons on it, so the whole card is the way in.
    if (!answered) return card;
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: () => _openHistory(d),
      child: card,
    );
  }

  /// One request's details and approval history (`leave_history.dart`).
  void _openHistory(PendingDecision d) => LeaveHistorySheet.open(
        context,
        id: d.id,
        kind: d.kind,
        who: d.who,
        title: '${d.who} · ${d.type}',
      );

  Widget _noteField(SRColors c, {required String hint}) => TextField(
        controller: _note,
        maxLines: 2,
        style: const TextStyle(fontSize: 13),
        decoration: InputDecoration(
          hintText: hint,
          hintStyle: TextStyle(fontSize: 12.5, color: c.faint),
          filled: true,
          fillColor: c.canvas,
          isDense: true,
          contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
          border: OutlineInputBorder(
              borderRadius: BorderRadius.circular(13),
              borderSide: BorderSide(color: c.hairline)),
          enabledBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(13),
              borderSide: BorderSide(color: c.hairline)),
          focusedBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(13),
              borderSide: BorderSide(color: c.brandSolid, width: 1.5)),
        ),
      );

  // ── pieces shared by both paths ──

  Widget _vr(SRColors c) => Container(width: 1, height: 36, color: c.hairline);

  Widget _fig(SRColors c, String label, String value, Tone tone, String lens) {
    final on = _lens == lens;
    return Expanded(
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () => setState(() => _lens = on ? 'all' : lens),
        child: Column(children: [
          Text(label,
              style: TextStyle(
                  fontSize: 9.5,
                  fontWeight: FontWeight.w600,
                  letterSpacing: 0.7,
                  color: c.faint)),
          const SizedBox(height: 3),
          Text(value,
              style: TextStyle(
                  fontSize: 21,
                  fontWeight: FontWeight.w700,
                  height: 1.1,
                  color: c.tone[tone])),
          const SizedBox(height: 3),
          AnimatedContainer(
            duration: const Duration(milliseconds: 160),
            height: 2.5,
            width: on ? 22 : 0,
            decoration: BoxDecoration(
                color: c.tone[tone], borderRadius: BorderRadius.circular(99)),
          ),
        ]),
      ),
    );
  }

  /* ─────────────────────────── showroom ──────────────────────────────── */
  //
  // "Explore with demo data" signs nobody in, so there is no staff row to be a
  // class teacher of and no chain to stand in. The fixtures stay, and so does
  // the undo, because here it is only a Dart field.

  bool _inLens(Approval a) => switch (_lens) {
        'waiting' => a.decision == null,
        'approved' => a.decision == 'ok',
        'rejected' => a.decision == 'no',
        _ => true,
      };

  void _open(Approval a, bool ok) {
    setState(() {
      _deciding = a;
      _decidingOk = ok;
      _note.clear();
    });
  }

  void _commit() {
    final a = _deciding!;
    if (!_decidingOk && _note.text.trim().isEmpty) {
      _toast('A reason is needed — the family sees this');
      return;
    }
    _app.decide(a, _decidingOk, note: _note.text);
    setState(() => _deciding = null);
    _toast(_decidingOk ? 'Approved — the family has been told' : 'Rejected with your reason');
  }

  Widget _showroom(BuildContext context) {
    final c = context.sr;
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) {
        final all = _app.approvals;
        final waiting = all.where((a) => a.decision == null).length;
        final okd = all.where((a) => a.decision == 'ok').length;
        final nod = all.where((a) => a.decision == 'no').length;
        final shown = all.where(_inLens).toList();

        return SRScaffold(
          header: PageHead(
            title: 'Approvals',
            sub: waiting == 0
                ? 'Nothing waiting · demo data'
                : '$waiting waiting · demo data',
            glyph: 'staff',
          ),
          dock: staffDock,
          dockIndex: 2,
          children: [
            SRCard(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 13),
              child: Row(children: [
                _fig(c, 'WAITING', '$waiting', Tone.warning, 'waiting'),
                _vr(c),
                _fig(c, 'APPROVED', '$okd', Tone.success, 'approved'),
                _vr(c),
                _fig(c, 'REJECTED', '$nod', Tone.destructive, 'rejected'),
              ]),
            ),
            const SizedBox(height: 14),
            if (shown.isEmpty)
              SRCard(
                padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 26),
                child: Column(children: [
                  Icon(Icons.task_alt, size: 30, color: c.faint),
                  const SizedBox(height: 10),
                  Text(_lens == 'waiting' ? 'The queue is clear' : 'Nothing here',
                      style:
                          const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
                  const SizedBox(height: 4),
                  Text(
                    _lens == 'waiting'
                        ? 'Every application has a decision against it.'
                        : 'No application is in this state.',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 12.5, color: c.muted),
                  ),
                  const SizedBox(height: 14),
                  BrandButton('Show everything',
                      ghost: true, onTap: () => setState(() => _lens = 'all')),
                ]),
              )
            else
              for (final a in shown) ...[
                _card(c, a),
                const SizedBox(height: 12),
              ],
            Center(
              child: Text(
                'Demo data — nothing here is sent.',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 12, color: c.faint),
              ),
            ),
          ],
        );
      },
    );
  }

  Widget _card(SRColors c, Approval a) {
    final open = _deciding == a;
    final decided = a.decision != null;
    final ok = a.decision == 'ok';
    final tone = !decided
        ? Tone.warning
        : ok
            ? Tone.success
            : Tone.destructive;

    return SRCard(
      accent: decided ? null : c.tone[Tone.warning],
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          a.isMoney
              ? const NavChip(
                  icon: Icons.delete_outline, tone: Tone.destructive, size: 38, radius: 12)
              : Avatar(a.initials, size: 38, hueShift: 1),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(a.title,
                  style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600)),
              Text(a.sub, style: TextStyle(fontSize: 11.5, color: c.muted)),
            ]),
          ),
          Pill(!decided ? 'Waiting' : (ok ? 'Approved' : 'Rejected'),
              tone: tone, dot: !decided),
        ]),
        if (a.body.isNotEmpty) ...[
          const SizedBox(height: 8),
          Text(a.body, style: TextStyle(fontSize: 12.5, height: 1.5, color: c.muted)),
        ],
        if (a.attachment != null) ...[
          const SizedBox(height: 8),
          GestureDetector(
            onTap: () => _toast('Opening ${a.attachment}…'),
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              Icon(Icons.attach_file, size: 13, color: c.brandInk),
              const SizedBox(width: 4),
              Flexible(
                child: Text(a.attachment!,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                        fontSize: 12, fontWeight: FontWeight.w600, color: c.brandInk)),
              ),
            ]),
          ),
        ],
        if (!decided && !open) ...[
          const SizedBox(height: 11),
          Row(children: [
            Expanded(child: BrandButton('Approve', onTap: () => _open(a, true))),
            const SizedBox(width: 9),
            Expanded(child: BrandButton('Reject', ghost: true, onTap: () => _open(a, false))),
          ]),
        ],
        if (open) ...[
          const SizedBox(height: 11),
          Container(height: 1, color: c.hairline),
          const SizedBox(height: 11),
          Row(children: [
            Icon(_decidingOk ? Icons.check_circle_outline : Icons.cancel_outlined,
                size: 16, color: c.tone[_decidingOk ? Tone.success : Tone.destructive]),
            const SizedBox(width: 7),
            Text(_decidingOk ? 'Approving' : 'Rejecting',
                style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w700,
                    color: c.tone[_decidingOk ? Tone.success : Tone.destructive])),
            const Spacer(),
            GestureDetector(
              onTap: () => setState(() => _deciding = null),
              child: Icon(Icons.close, size: 17, color: c.faint),
            ),
          ]),
          const SizedBox(height: 9),
          _noteField(c,
              hint: _decidingOk
                  ? 'A line for the family (optional)'
                  : 'Why — the family sees this'),
          const SizedBox(height: 10),
          BrandButton(_decidingOk ? 'Approve and tell them' : 'Reject and tell them',
              icon: Icons.send, onTap: _commit),
        ],
        if (decided) ...[
          if (a.note.isNotEmpty) ...[
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.all(11),
              decoration: BoxDecoration(
                color: c.canvas,
                borderRadius: BorderRadius.circular(12),
                border: Border(left: BorderSide(color: c.tone[tone]!, width: 3)),
              ),
              child: Text('“${a.note}”',
                  style: TextStyle(fontSize: 12.5, height: 1.45, color: c.ink)),
            ),
          ],
          const SizedBox(height: 10),
          Row(children: [
            Text('Decided by you, today',
                style: TextStyle(fontSize: 11.5, color: c.faint)),
            const Spacer(),
            GestureDetector(
              onTap: () {
                _app.undecide(a);
                _toast('Taken back — it is waiting again');
              },
              child: Row(children: [
                Icon(Icons.undo, size: 14, color: c.brandInk),
                const SizedBox(width: 5),
                Text('Take it back',
                    style: TextStyle(
                        fontSize: 12, fontWeight: FontWeight.w600, color: c.brandInk)),
              ]),
            ),
          ]),
        ],
      ]),
    );
  }
}
