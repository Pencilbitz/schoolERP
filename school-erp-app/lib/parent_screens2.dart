import 'dart:io' show Platform;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:file_picker/file_picker.dart';
import 'package:url_launcher/url_launcher.dart';

import 'app_state.dart';
import 'desk_data.dart';
import 'desk_screens.dart';
import 'leave_data.dart';
import 'leave_doc_viewer.dart';
import 'leave_form_widgets.dart';
import 'parent_forms_data.dart';
import 'parent_profile_record.dart';
import 'portal_data.dart';
// `Register.schoolToday` only — the UTC instant moved onto the school's wall
// clock. Borrowed rather than re-derived because the offset constant belongs
// in one place: see the long note on that getter, and
// [_CalendarScreenState] / [loadParentForms] here for why a parent screen
// needs the SCHOOL's date and not the handset's.
import 'register_data.dart' show Register;
import 'theme.dart';
import 'web_parity.dart';
import 'widgets.dart';

final _app = AppState.I;

/// Why this family may not SUBMIT on a portal page, or null when they may.
///
/// ── Why every parent screen that writes has to ask ───────────────────────
/// A `parent_*` module key has two halves and a school sets them separately:
/// `view` opens the page, `edit` is the Submit on it. `parentCan`'s whole
/// point on the web is that "you cannot submit on a page you may not open" —
/// and that a school can untick Submit and keep View. So every portal write
/// is gated before the control renders:
///
///   * `canApply={sessionCan(session, 'parent_leave', 'edit') && …}`
///   * `canUpload = sessionCan(session, 'parent_documents', 'edit') && …`
///   * `mayRaise = sessionCan(session, 'parent_helpdesk', 'edit')`
///   * `canSubmit={sessionCan(session, 'parent_forms', 'edit') && …}`
///
/// `mobile/lib` had not one `can('parent_*', 'edit')` anywhere — the only
/// action checks in the app were staff ones, plus the single
/// `can('parent_documents', 'print')` behind the View chip. So a school that
/// unticked Submit on Leave, Documents, Help Desk or Forms had the setting
/// honoured in the browser and ignored on the phone.
///
/// This is not an escalation: the database refuses the write either way —
/// `can_access('parent_leave', true)`, `can_raise_ticket_in_queue`'s
/// `can_do('parent_helpdesk', 'edit')`, `record_my_childs_document`'s own
/// guard. It is a parent picking dates, typing a reason, attaching a
/// certificate and then meeting a raw Postgres refusal for a control the
/// school had already switched off.
///
/// The sentence names the module in the family's own words rather than the
/// key, because "parent_helpdesk" is not something a parent can take to the
/// office.
String? parentWriteRefusal(String pageKey, String thing) {
  // The showroom has no session and therefore no grants; `can` waves
  // everything through there for the same reason. Said explicitly so a
  // reader does not have to go and check.
  if (_app.isShowroom) return null;
  if (_app.can(pageKey, 'edit')) return null;
  return 'Your school has not opened $thing to families in the app. '
      'The office can switch it on, or take it from you at the desk.';
}

// ═════════════════════════ Library ═════════════════════════

/// The child's library, as a family reads it.
///
/// ── Why this screen loads a board of its own ─────────────────────────────
/// `loadChildRecord` already calls `Portal.library`, and it keeps THREE
/// numbers off the answer — borrowed, overdue, fine due — plus the loan list,
/// flattening them into `ChildData`. Everything else the RPC hands over was
/// dropped on the floor: `membership_type`, `max_books`, `loan_period_days`
/// and the `denied` flag are parsed into `LibraryBoard` and had no reader
/// anywhere in `mobile/lib`.
///
/// So this card sat under the shelf instead:
///
///     Library period · Wednesday
///     Two books at a time; fines clear at the fee counter
///
/// Both lines were invented. No school in this product declares a library
/// DAY anywhere — there is no column for one — and "two books" is a literal
/// printed over a membership type whose `max_books` the app had already
/// fetched and may well be four. The web prints the loaded number
/// (`${member.max_books} may be borrowed at a time`,
/// `library-portal-screen.tsx`), which is the same fact without the guess.
///
/// Reading the board here rather than widening `ChildData` keeps the change
/// inside the screen that needs it, and is the pattern every other live
/// parent screen in this file already follows. The three figures and the loan
/// list still come off `_app.d`, so the shelf itself is untouched.
///
/// ── What is still missing, and why it is not here ────────────────────────
/// `library_portal_summary` also returns `history`, `reservations` and the
/// membership's `status` (0217), and the web draws a register for each plus a
/// destructive banner when a membership is BLOCKED. None of those three is
/// parsed by `Portal.library` at all, so there is nothing on this side to
/// render; widening `LibraryBoard` is `portal_data.dart`'s business.
class LibraryScreen extends StatefulWidget {
  const LibraryScreen({super.key});
  @override
  State<LibraryScreen> createState() => _LibraryScreenState();
}

class _LibraryScreenState extends State<LibraryScreen> {
  LibraryBoard? _board;

  /// The child the board was read for. The app bar's band can switch child
  /// under this screen, and a membership left over from the sibling is the
  /// kind of wrong that looks right.
  String? _loadedFor;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  Future<void> _load() async {
    if (_app.isShowroom) return;
    final id = _app.child.id;
    if (id == null || _loadedFor == id) return;
    _loadedFor = id;
    final r = await Portal.library(id);
    if (!mounted || _app.child.id != id) return;
    setState(() => _board = r.value);
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) {
        final d = _app.d;
        if (!_app.isShowroom &&
            _app.child.id != null &&
            _loadedFor != _app.child.id) {
          WidgetsBinding.instance.addPostFrameCallback((_) => _load());
        }
        return SRScaffold(
          header: PageHead(
            title: 'Library',
            sub: '${_app.child.name} · ${_app.child.klass}',
            glyph: 'library',
          ),
          dock: parentDock,
          children: [
            ...recordGate(context),
            SRCard(
              padding: const EdgeInsets.symmetric(vertical: 13),
              child: Row(
                children: [
                  _mini(c, d.libStats.$1, 'Borrowed', c.brandInk),
                  Container(width: 1, height: 40, color: c.hairline),
                  _mini(c, d.libStats.$2, 'Overdue', c.tone[Tone.destructive]!),
                  Container(width: 1, height: 40, color: c.hairline),
                  _mini(c, d.libStats.$3, 'Fine due', c.tone[Tone.warning]!),
                ],
              ),
            ),
            const SizedBox(height: 14),
            SRCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'Books',
                    style: TextStyle(
                      fontSize: 14.5,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const SizedBox(height: 4),
                  for (final (i, b) in d.books.indexed) ...[
                    if (i > 0) Container(height: 1, color: c.hairline),
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 11),
                      child: Row(
                        children: [
                          const NavChip(glyph: 'library', size: 38, radius: 12),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  b.$1,
                                  style: const TextStyle(
                                    fontSize: 13.5,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                                Text(
                                  '${b.$2 == '—' ? '' : '${b.$2} · '}${b.$3}',
                                  style: TextStyle(
                                    fontSize: 12,
                                    color: c.muted,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          Pill(b.$5, tone: b.$4),
                        ],
                      ),
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 14),
            _membership(c),
          ],
        );
      },
    );
  }

  /// The membership, in the school's own numbers — or the absence of one,
  /// which is a real answer and not an empty shelf.
  Widget _membership(SRColors c) {
    final b = _board;

    // The showroom has no school to ask, and a board that has not answered
    // yet is not an absence of membership. Both keep the generic line, which
    // asserts nothing the data has not said.
    if (_app.isShowroom || b == null) {
      return SRCard(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 13),
        child: Row(
          children: [
            const NavChip(
              icon: Icons.schedule,
              tone: Tone.info,
              size: 38,
              radius: 12,
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'Borrowing',
                    style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
                  ),
                  Text(
                    'Fines clear at the fee counter.',
                    style: TextStyle(fontSize: 11.5, color: c.muted),
                  ),
                ],
              ),
            ),
          ],
        ),
      );
    }

    // `denied: true` means the school has switched the library off for
    // families. It was constructed by `Portal.library` and read by nobody, so
    // a refused library read drew an empty shelf — three noughts and no books,
    // which a parent reads as "the child has borrowed nothing".
    if (b.denied) {
      return SRCard(
        accent: c.tone[Tone.neutral],
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 13),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(Icons.lock_outline, size: 17, color: c.faint),
            const SizedBox(width: 11),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'The library is not shown to families here',
                    style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 3),
                  Text(
                    'Your school has not opened the library to the app. The desk '
                    'can tell you what ${_app.child.first} has out.',
                    style: TextStyle(
                      fontSize: 11.5,
                      height: 1.45,
                      color: c.muted,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      );
    }

    final member = b.memberOf;
    if (member == null) {
      // The web's own empty state — "No library membership yet". Without it
      // the three noughts above read as a membership with nothing on it.
      return SRCard(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 13),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(Icons.badge_outlined, size: 17, color: c.faint),
            const SizedBox(width: 11),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'No library membership yet',
                    style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 3),
                  Text(
                    '${_app.child.first} is not enrolled at the library, so '
                    'nothing can be borrowed. The desk enrols a child on request.',
                    style: TextStyle(
                      fontSize: 11.5,
                      height: 1.45,
                      color: c.muted,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      );
    }

    // The loaded numbers, not a literal. A zero means the membership type
    // carries no limit on file, so it is left unsaid rather than printed as
    // "0 at a time".
    final lines = <String>[
      if (b.maxBooks > 0)
        '${b.maxBooks} book${b.maxBooks == 1 ? '' : 's'} may be borrowed at a time',
      if (b.loanDays > 0) 'each for ${b.loanDays} days',
    ];

    return SRCard(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 13),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const NavChip(
            icon: Icons.badge_outlined,
            tone: Tone.info,
            size: 38,
            radius: 12,
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  member,
                  style: const TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  lines.isEmpty
                      ? 'Fines clear at the fee counter.'
                      : '${lines.join(', ')}. Fines clear at the fee counter.',
                  style: TextStyle(
                    fontSize: 11.5,
                    height: 1.45,
                    color: c.muted,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _mini(SRColors c, String v, String l, Color color) => Expanded(
    child: Column(
      children: [
        Text(
          v,
          style: TextStyle(
            fontSize: 20,
            fontWeight: FontWeight.w700,
            color: color,
          ),
        ),
        KLabel(l),
      ],
    ),
  );
}

// ═════════════════════════ Leave ═════════════════════════

/// A family applying for a child's leave, to the class teacher who decides it.
///
/// ── What changed, and why it had to ───────────────────────────────────────
/// The form already had from/to pickers and the three day-span chips. What it
/// did not have was anywhere for the answer to go: "Send to the class teacher"
/// appended a `LeaveReq` to a list in memory and raised a local notification,
/// so a parent got a confirmation and the school learnt nothing. It also sent
/// no leave TYPE, and `student_leave_requests.leave_type` is NOT NULL with a
/// CHECK over five values — so the insert this screen was pretending to make
/// could never have been accepted.
///
/// It now writes the row the web's own form writes, with the class teacher
/// resolved through `class_teacher_for_student` — the definer, because a
/// guardian holds no grant on `sections` and a direct read is empty every
/// time. Who may insert is the row policy's business: a guardian of THIS child
/// holding `parent_leave`, and nobody else.
///
/// ── Dates can look backwards now ─────────────────────────────────────────
/// The pickers used to start at today, which made the one thing the attendance
/// screen tells people to do impossible: an absence already marked says "no
/// leave on record — apply retroactively from the Leave page", and the Leave
/// page would not let you reach the day. A family explains yesterday far more
/// often than it books next month.
///
/// ── What the school stores, and what it does not ─────────────────────────
/// `student_leave_requests.days` is an integer checked `> 0`, and there is no
/// half-day column and no attachment column on a child's request — the web's
/// form has neither field either. The chips and the file picker are kept
/// because a family thinks in half days and in certificates, and what they
/// choose is carried into the reason where the class teacher reads it, with the
/// footnote saying so. Faking an upload would be worse than naming the limit.
class LeaveScreen extends StatefulWidget {
  const LeaveScreen({super.key});
  @override
  State<LeaveScreen> createState() => _LeaveScreenState();
}

class _LeaveScreenState extends State<LeaveScreen> {
  final reason = TextEditingController();

  /// One of [studentLeaveTypes]. Defaulted rather than left null: every
  /// application has a type, four of the five are obvious, and a required
  /// field nobody notices is a toast nobody expects.
  String type = 'Sick Leave';

  DateTime? from;
  DateTime? to;

  /// Documents chosen but not sent.
  ///
  /// This used to be a bare `String? attachmentName` — the picker recorded a
  /// NAME and uploaded nothing, and the name was folded into the `reason` text
  /// as "(document to be handed in: scan.pdf)" because the table had no column
  /// for a file. 0593 gave it one, so these are real bytes now and the reason
  /// column goes back to being the family's own sentence.
  final List<PendingDoc> staged = [];

  /// What is already attached, per request id.
  Map<String, List<LeaveDoc>> attached = const {};
  bool busyDoc = false;

  /// full · first · second
  String span = 'full';

  bool sending = false;

  /// The request whose withdrawal is in flight, so one card goes quiet rather
  /// than the whole list.
  String? withdrawing;

  /// The server's own refusal, kept on screen rather than flashed in a toast.
  String? refusal;

  ChildLeaveBoard _board = ChildLeaveBoard.empty;
  String? _loadedFor;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  @override
  void dispose() {
    reason.dispose();
    super.dispose();
  }

  /// Read this child's requests. Re-read when the chip switches child — a
  /// board left over from the sibling is the kind of wrong that looks right.
  Future<void> _load({bool force = false}) async {
    final id = _app.child.id;
    if (id == null) {
      setState(() {
        _board = ChildLeaveBoard.empty;
        _loadedFor = null;
      });
      return;
    }
    if (!force && _loadedFor == id) return;
    _loadedFor = id;
    final board = await LeaveData.loadChild(id);
    if (!mounted || _app.child.id != id) return;
    setState(() => _board = board);
    await _loadDocs();
  }

  bool get _isHalf => span != 'full';

  /// A request the school is already holding for these dates.
  ///
  /// ── One day, one request ─────────────────────────────────────────────
  /// The web says it twice — the panel disables the submit and
  /// `applyForChildLeave` refuses server-side — and names the case in its own
  /// comment: the decision takes a day, the parent is not sure the first one
  /// went through, and they send it again. The phone had neither layer, and
  /// nothing in the database catches it either: `student_leave_requests`
  /// carries only `days > 0`, a status CHECK and `end_date >= start_date`,
  /// with no unique index and no exclusion constraint. So the class teacher
  /// got two cards for one absence, and if both were approved the web's own
  /// Leave page sums `days` across approved rows and quotes the family
  /// double — "6 days approved" for one three-day absence.
  ///
  /// Only `pending` and `approved` hold their days. A withdrawn or refused
  /// request releases them, so re-applying over one is legitimate.
  StudentLeaveApplication? get _clash {
    if (from == null) return null;
    final start = DateTime(from!.year, from!.month, from!.day);
    final last = _isHalf ? start : to;
    if (last == null) return null;
    final end = DateTime(last.year, last.month, last.day);

    for (final a in _board.applications) {
      if (a.status != 'pending' && a.status != 'approved') continue;
      final s = a.from, e = a.to;
      if (s == null || e == null) continue;
      // Inclusive overlap, the same `lte(start) / gte(end)` pair the web's
      // query uses.
      if (!DateTime(s.year, s.month, s.day).isAfter(end) &&
          !DateTime(e.year, e.month, e.day).isBefore(start)) {
        return a;
      }
    }
    return null;
  }

  /// The clash, said to the family — the web's own two sentences.
  ///
  /// "Withdraw it first" is an instruction the phone can now carry out: the
  /// applications list below has a Withdraw on every request still waiting.
  /// It would have been a dead end before that existed, which is why the two
  /// had to land together.
  String? get _clashLine {
    final a = _clash;
    if (a == null) return null;
    return a.status == 'approved'
        ? 'Those dates are already approved. Check the list below before '
              'applying again.'
        : 'A request for those dates is already with the class teacher. '
              'Withdraw it below if the dates have changed.';
  }

  /// The inclusive calendar span, which is what the `days` column holds.
  ///
  /// NOT the working-day count the staff side gets from `count_leave_days`: a
  /// child's request is priced as the days they will be away from school, and
  /// `calcLeaveDays` on the web does the same inclusive subtraction.
  int get _days {
    if (from == null) return 0;
    if (_isHalf) return 1;
    if (to == null) return 0;
    return to!.difference(from!).inDays + 1;
  }

  Future<void> _pick(bool isFrom) async {
    // The SCHOOL's date, not the handset's. This was `DateTime.now()`, and
    // the web hands its leave panel `schoolToday()` as a prop rather than
    // reading the browser clock for the same reason: the families this
    // product serves are often abroad, and a phone a few hours east of IST
    // offers tomorrow as "today" and shifts the whole window with it.
    final today = Register.schoolToday;

    // A year back, four months forward. Backwards because explaining an
    // absence already on the register is the common case; forwards because a
    // family books a wedding, not a decade.
    final earliest = today.subtract(const Duration(days: 365));
    final first = isFrom ? earliest : (from ?? earliest);

    final want = isFrom ? (from ?? today) : (to ?? from ?? today);
    final picked = await showDatePicker(
      context: context,
      initialDate: want.isBefore(first) ? first : want,
      firstDate: first,
      lastDate: today.add(const Duration(days: 120)),
      helpText: isFrom
          ? (_isHalf ? 'Which day' : 'First day of leave')
          : 'Last day of leave',
    );
    if (picked == null) return;
    setState(() {
      refusal = null;
      if (isFrom) {
        from = picked;
        if (to == null || to!.isBefore(picked)) to = picked;
      } else {
        to = picked.isBefore(from ?? picked) ? from : picked;
      }
    });
  }

  /// Choose documents. Appended rather than replaced, because a picker reports
  /// only the last pick and choosing twice would silently drop the first batch.
  Future<void> _attach() async {
    List<PlatformFile> picked;
    try {
      picked = await FilePicker.pickFiles(
        type: FileType.custom,
        allowedExtensions: leaveDocExtensions,
      );
    } catch (_) {
      if (mounted) _toast('Could not open the file picker.');
      return;
    }
    if (picked.isEmpty) return;

    final room = leaveMaxDocs - staged.length;
    if (room <= 0) {
      _toast('An application can carry $leaveMaxDocs documents.');
      return;
    }

    final added = <PendingDoc>[];
    for (final file in picked.take(room)) {
      final mime = LeaveDocs.mimeFor(file.name);
      if (mime == null) {
        _toast('${file.name} is not a kind of file this accepts.');
        continue;
      }
      final doc = PendingDoc(file.name, await file.readAsBytes(), mime);
      // One at a time: four photographs of a certificate and one 30 MB video
      // should yield the four, plus a sentence about the video.
      if (doc.tooBig) {
        _toast(
          '${doc.name} is ${leaveBytesLabel(doc.size)} — the limit is 10 MB.',
        );
        continue;
      }
      added.add(doc);
    }
    if (added.isNotEmpty && mounted) setState(() => staged.addAll(added));
  }

  /// Look at one inside the app — a photo or a PDF — or hand anything else to
  /// another app.
  Future<void> _openDoc(LeaveDoc doc) => LeaveDocViewer.open(context, doc);

  Future<void> _removeDoc(LeaveDoc doc) async {
    setState(() => busyDoc = true);
    final message = await LeaveDocs.remove(doc);
    if (!mounted) return;
    setState(() => busyDoc = false);
    if (message != null) {
      _toast(message);
      return;
    }
    _toast('${doc.label} removed');
    await _loadDocs();
  }

  /// One query for every request on screen rather than one per card.
  Future<void> _loadDocs() async {
    final ids = _board.applications.map((a) => a.id).toList();
    if (ids.isEmpty) {
      if (mounted) setState(() => attached = const {});
      return;
    }
    final map = await LeaveDocs.forRequests(ids, LeaveSide.student);
    if (mounted) setState(() => attached = map);
  }

  void _toast(String s) =>
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s)));

  /// What actually goes in the `reason` column.
  ///
  /// The half-day session is folded in because the table has no column for it
  /// and the class teacher is the person who needs to know. Appended rather
  /// than prefixed, so the family's own sentence is still read first.
  ///
  /// The document's NAME used to be folded in here too — "(document to be
  /// handed in: scan.pdf)" — because there was nowhere to put the file. Since
  /// 0593 there is, and the teacher can open the thing itself, so saying its
  /// filename in the reason would be describing a document that is right there.
  String _storedReason() {
    final parts = <String>[reason.text.trim()];
    if (span == 'first') parts.add('(first half of the day only)');
    if (span == 'second') parts.add('(second half of the day only)');
    return parts.where((s) => s.isNotEmpty).join(' ');
  }

  Future<void> _send() async {
    // ── The reason is OPTIONAL, as it is in the browser ────────────────────
    //
    // This opened with `if (reason.text.trim().isEmpty) { _toast('A reason is
    // required'); return; }`, before the dates were even looked at. The web
    // labels the field "Reason (optional)" and its schema accepts an empty
    // string, undefined or null —
    // `z.union([z.string().trim().max(500), z.literal('')]).optional()
    //   .nullable()` in `features/student-leave/schema.ts` — and the action
    // writes `parsed.data.reason || null`. The column is nullable and
    // `LeaveData.applyForChild` already stores `null` for an empty sentence,
    // so nothing downstream wanted this.
    //
    // It is the strictness mismatch in the direction users notice: the same
    // sick-day application went through in a browser and was refused on the
    // phone, which is the surface a parent reaches for first at 7am.
    if (from == null || (!_isHalf && to == null)) {
      _toast(
        _isHalf
            ? 'Pick the day of leave'
            : 'Pick the first and last day of leave',
      );
      return;
    }

    // Checked again here, not only on the button: the board can land between
    // the dates being picked and Send being pressed.
    final clash = _clashLine;
    if (clash != null) {
      setState(() => refusal = clash);
      return;
    }

    final studentId = _app.child.id;

    // A real login whose child has not been read yet has no row to apply
    // against. It used to fall into the showroom's branch below, which
    // throws on the empty record's fixed list: nothing was sent and nothing
    // said so.
    if (!_app.isShowroom && studentId == null) {
      setState(() => refusal =
          'Your child’s record has not loaded yet. Pull down to refresh, then try again.');
      return;
    }

    // The showroom has no child row to apply against, so the tour keeps the
    // fixture rather than failing at a database that is not there.
    if (_app.isShowroom || studentId == null) {
      _app.applyLeave(
        reason.text.trim(),
        dateRange(from, _isHalf ? from : to),
        _days,
        attachment: staged.isEmpty ? null : staged.first.name,
        half: _isHalf ? span : null,
      );
      _reset();
      return;
    }

    setState(() {
      sending = true;
      refusal = null;
    });

    final sent = await LeaveData.applyForChild(
      studentId: studentId,
      type: type,
      from: from!,
      to: _isHalf ? from! : to!,
      reason_: _storedReason(),
    );

    if (!mounted) return;

    if (sent.error != null) {
      setState(() {
        sending = false;
        refusal = sent.error;
      });
      return;
    }

    /*
     * The application is in. Documents follow, and one that fails is reported
     * WITHOUT unwinding the application: the class teacher can already see the
     * request, and the family is told which paper to add again rather than
     * losing the request and re-keying the dates.
     */
    final failures = <String>[];
    final requestId = sent.id;
    if (requestId != null) {
      for (final doc in staged) {
        final problem = await LeaveDocs.attach(
          side: LeaveSide.student,
          requestId: requestId,
          doc: doc,
        );
        if (problem != null) failures.add(problem);
      }
    } else if (staged.isNotEmpty) {
      failures.add(
        'The application was sent, but the documents could not be '
        'attached. Open it below and add them again.',
      );
    }

    if (!mounted) return;
    setState(() => sending = false);

    _reset();
    _toast(
      failures.isNotEmpty
          ? failures.first
          : _board.classTeacher == null
          ? 'Sent to the class teacher'
          : 'Sent to ${_board.classTeacher}',
    );
    await _load(force: true);
    await _loadDocs();
  }

  /// Take a request back, with a confirmation first.
  ///
  /// A family could not do this at all from the phone: the applications list
  /// drew the type, the dates, the days, the reason, the status pill, the
  /// decision note and the attachments, and no action of any kind. The web
  /// has drawn a confirm-dialog Withdraw on every pending request since
  /// `parent_leave:edit` was defined to mean exactly that — "Apply for leave
  /// and withdraw a pending request".
  Future<void> _withdraw(String requestId) async {
    final studentId = _app.child.id;
    if (studentId == null) return;

    final yes = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('Withdraw this application?'),
        content: const Text(
          'The class teacher will no longer see it, and the days are '
          'released so you can apply for different dates.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: const Text('Keep it'),
          ),
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: const Text('Withdraw'),
          ),
        ],
      ),
    );
    if (yes != true || !mounted) return;

    setState(() => withdrawing = requestId);
    final problem = await LeaveData.withdrawChild(
      requestId: requestId,
      studentId: studentId,
    );
    if (!mounted) return;
    setState(() => withdrawing = null);
    if (problem != null) {
      setState(() => refusal = problem);
      return;
    }
    _toast('Withdrawn');
    await _load(force: true);
    await _loadDocs();
  }

  /// Cancel an approved leave before (or on) its first day (0645). The
  /// register's pre-filled `leave` marks are taken back with it, so the class
  /// teacher marks those days as they really go.
  Future<void> _cancelApproved(String requestId) async {
    final studentId = _app.child.id;
    if (studentId == null) return;

    final yes = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('Cancel this approved leave?'),
        content: const Text(
          'The class teacher will expect your child in class on these dates, '
          'and the register will be marked as usual.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: const Text('Keep it'),
          ),
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: const Text('Cancel leave'),
          ),
        ],
      ),
    );
    if (yes != true || !mounted) return;

    setState(() => withdrawing = requestId);
    final problem = await LeaveData.cancelChildApproved(
      requestId: requestId,
      studentId: studentId,
    );
    if (!mounted) return;
    setState(() => withdrawing = null);
    if (problem != null) {
      setState(() => refusal = problem);
      return;
    }
    _toast('Leave cancelled');
    await _load(force: true);
    await _loadDocs();
  }

  void _reset() {
    reason.clear();
    setState(() {
      from = null;
      to = null;
      span = 'full';
      type = 'Sick Leave';
      staged.clear();
      refusal = null;
    });
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) {
        // The chip can switch child under us; the board follows.
        if (!_app.isShowroom &&
            _app.child.id != null &&
            _loadedFor != _app.child.id) {
          WidgetsBinding.instance.addPostFrameCallback((_) => _load());
        }

        // A year that is not the current one is a different `students` row,
        // and the school is not taking applications against it. Mirrors the
        // web's `isReadOnlyYear`, which is the same `Boolean(activeYear) &&
        // !activeYear.isCurrent` (`lib/auth/parent-session.ts`).
        final readOnlyYear =
            _app.activeYear != null && !_app.activeYear!.isCurrent;

        // ── Past and NEXT are not the same news ───────────────────────────
        //
        // The banner below said "<year> has closed" for any year that was not
        // the current one, which includes a session the school has opened
        // AHEAD and promoted children into. The web derives a `tense` from
        // `start_date` for exactly this reason, and its own comment says why:
        // a banner reading "you are looking at a PAST academic year" over
        // next year's class list "is worse than no banner"
        // (`PortalYear.tense`). `OtherYearBanner` then prints ", a past
        // academic year." or ", next academic year."
        //
        // `activeYearIsHistorical` is the app's own answer to the same
        // question — the selected year is not current AND does not come after
        // the current one — so the two surfaces now disagree about nothing.
        final pastYear = _app.activeYearIsHistorical;

        // The `edit` half of `parent_leave` — see [parentWriteRefusal]. The
        // form was drawn on `readOnlyYear` alone, so a school that had
        // unticked Submit still got a parent all the way to a toast carrying
        // the database's own refusal.
        //
        // A pupil's own login reads its leave and applies for none: the web's
        // `/my/leave` is a read-only list.
        final grantRefusal = _app.isStudentLogin
            ? 'Leave is applied for by your parent or guardian. Your applications are listed below.'
            : parentWriteRefusal(
                'parent_leave',
                'leave applications',
              );

        return SRScaffold(
          header: PageHead(
            title: 'Leave',
            sub: '${_app.child.name} · ${_app.child.klass}',
            glyph: 'leave',
          ),
          dock: parentDock,
          children: [
            if (readOnlyYear)
              SRCard(
                child: Row(
                  children: [
                    Icon(Icons.history, size: 17, color: c.faint),
                    const SizedBox(width: 9),
                    Expanded(
                      child: Text(
                        pastYear
                            ? 'You are looking at ${_app.activeYear!.label}, a past '
                                  'academic year. These are the applications from that '
                                  'year; switch back to the current one to make a new '
                                  'request.'
                            : 'You are looking at ${_app.activeYear!.label}, next '
                                  'academic year. Leave is applied for in the year the '
                                  'child is in now; switch back to the current one to '
                                  'make a request.',
                        style: TextStyle(
                          fontSize: 12.5,
                          height: 1.45,
                          color: c.muted,
                        ),
                      ),
                    ),
                  ],
                ),
              )
            else if (grantRefusal != null)
              SRCard(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Icon(Icons.lock_outline, size: 17, color: c.faint),
                    const SizedBox(width: 9),
                    Expanded(
                      child: Text(
                        grantRefusal,
                        style: TextStyle(
                          fontSize: 12.5,
                          height: 1.45,
                          color: c.muted,
                        ),
                      ),
                    ),
                  ],
                ),
              )
            else
              _form(c),
            const SizedBox(height: 14),
            _applications(c),
            const SizedBox(height: 14),
            // ── One decider, and no second step ────────────────────────────
            //
            // This read "… ; two-day-plus leave also goes to the office." on
            // every render, and there is no such routing anywhere in the
            // student-leave module: `student_leave_requests` carries a single
            // `class_teacher_id` and no escalation column (00931), and
            // `decide_student_leave` authorises the named class teacher or an
            // outright `student_leave` edit/approve override and then writes
            // the final status in one update — it never forwards anything.
            //
            // So a family asking for a week off was told a second approval
            // existed, and a request sitting unanswered by the class teacher
            // was attributed to "the office", a party nobody had asked. The
            // web promises only what is true: it passes the class teacher's
            // name to the panel and nothing else about routing.
            Center(
              child: Text(
                _board.classTeacher == null
                    ? 'The class teacher decides this.'
                    : '${_board.classTeacher} decides this.',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 12, color: c.faint),
              ),
            ),
          ],
        );
      },
    );
  }

  Widget _form(SRColors c) => SRCard(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const Text(
          'New application',
          style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
        ),
        const SizedBox(height: 2),
        // Not who it goes to — the button names them, and the line under the
        // list says who decides.
        Text(
          'Pick the kind and the dates, then send',
          style: TextStyle(fontSize: 12, color: c.faint),
        ),

        // ── The kind ────────────────────────────────────────────────────
        //
        // Five values, fixed by a CHECK constraint rather than a lookup
        // table — so this list is the whole of it, and a sixth is refused by
        // the database rather than stored.
        const SizedBox(height: 16),
        KLabel('Kind of leave'),
        const SizedBox(height: 8),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            for (final t in studentLeaveTypes)
              LeaveKindChip(
                label: t,
                selected: type == t,
                onTap: () => setState(() {
                  type = t;
                  refusal = null;
                }),
              ),
          ],
        ),

        // ── Full day, or one of the halves ──────────────────────────────
        //
        // Asked BEFORE the dates, because the answer decides whether there
        // is a second date to ask for at all. It used to come after the
        // reason box, below the field it changes.
        //
        // Not offered: the web's family leave form is whole days only, and
        // this wrote the half into the reason text. `span` stays 'full'.
        // See `web_parity.dart`.
        if (appOnlyExtras) ...[
        const SizedBox(height: 16),
        KLabel('How much of the day'),
        const SizedBox(height: 8),
        LeaveSpanPicker(
          value: span,
          onChanged: (key) => setState(() {
            span = key;
            if (key != 'full') to = from;
          }),
        ),
        // The one limit that is still real: a child's request is whole
        // days. Said where it applies — under the choice that triggers it.
        if (_isHalf) ...[
          const SizedBox(height: 7),
          Text(
            'The school records whole days, so a half day is noted in the reason '
            'rather than counted as one.',
            style: TextStyle(fontSize: 11.5, height: 1.4, color: c.faint),
          ),
        ],
        ],

        // ── From and to ─────────────────────────────────────────────────
        const SizedBox(height: 16),
        KLabel(_isHalf ? 'Which day' : 'Dates'),
        const SizedBox(height: 8),
        LeaveDateRow(
          single: _isHalf,
          from: from == null ? null : dateRange(from, from),
          to: to == null ? null : dateRange(to, to),
          onFrom: () => _pick(true),
          onTo: () => _pick(false),
        ),
        const SizedBox(height: 10),
        from == null
            ? const LeaveCostStrip(
                text: 'Pick the dates to see the day count',
                tone: Tone.neutral,
              )
            : LeaveCostStrip(
                text: _isHalf
                    ? 'Half a day'
                    : '$_days day${_days == 1 ? '' : 's'} away',
                detail: dateRange(from, _isHalf ? from : to),
              ),

        // ── The reason ──────────────────────────────────────────────────
        const SizedBox(height: 16),
        KLabel('Reason'),
        const SizedBox(height: 8),
        TextField(
          controller: reason,
          minLines: 2,
          maxLines: 4,
          textCapitalization: TextCapitalization.sentences,
          style: const TextStyle(fontSize: 13.5),
          decoration: InputDecoration(
            // "(optional)" said in the hint, because the web says it in the
            // label and a field that looks required and is not is how a
            // family comes to believe the phone asks for more than the
            // browser. See [_send].
            hintText: 'Optional — e.g. Family function',
            hintStyle: TextStyle(fontSize: 13, color: c.faint),
            filled: true,
            fillColor: c.canvas,
            isDense: true,
            contentPadding: const EdgeInsets.symmetric(
              horizontal: 12,
              vertical: 12,
            ),
            border: OutlineInputBorder(
              borderRadius: BorderRadius.circular(13),
              borderSide: BorderSide(color: c.hairline),
            ),
            enabledBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(13),
              borderSide: BorderSide(color: c.hairline),
            ),
            focusedBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(13),
              borderSide: BorderSide(color: c.brandSolid, width: 1.5),
            ),
          ),
        ),

        // ── The certificates ───────────────────────────────────────────
        //
        // Real files since 0593. This control used to record a NAME and
        // upload nothing — the paper itself still had to be carried to the
        // office — and the note under it said so.
        const SizedBox(height: 16),
        KLabel('Documents'),
        const SizedBox(height: 8),
        LeaveAttachTile(
          count: staged.length,
          hint: staged.isEmpty
              ? 'Optional · a doctor\'s certificate or a letter · up to 10 MB'
              : '${staged.length} of $leaveMaxDocs chosen · sent with the application',
          onTap: sending || staged.length >= leaveMaxDocs ? null : _attach,
        ),
        for (final doc in staged) ...[
          const SizedBox(height: 7),
          LeaveStagedFile(
            name: doc.name,
            size: leaveBytesLabel(doc.size),
            onRemove: sending ? null : () => setState(() => staged.remove(doc)),
          ),
        ],

        // The clash, before the button rather than after the write.
        if (_clashLine != null && refusal == null) ...[
          const SizedBox(height: 12),
          LeaveNotice(
            text: _clashLine!,
            tone: Tone.warning,
            icon: Icons.event_busy_outlined,
          ),
        ],

        if (refusal != null) ...[
          const SizedBox(height: 12),
          LeaveNotice(
            text: refusal!,
            tone: Tone.destructive,
            icon: Icons.error_outline,
          ),
        ],

        const SizedBox(height: 16),
        BrandButton(
          sending
              ? 'Sending…'
              : _board.classTeacher == null
              ? 'Send to the class teacher'
              : 'Send to ${_board.classTeacher}',
          icon: Icons.send,
          onTap: sending || _clashLine != null ? null : _send,
        ),
      ],
    ),
  );

  /// What has been asked for, and what came back.
  ///
  /// Live rows where there is a child to read them for, and the fixture's own
  /// list in the showroom — which is also why the two shapes are drawn
  /// separately rather than mapped onto one another.
  /// The documents on one of the child's applications.
  ///
  /// Removable only while it is still waiting — a decided application keeps the
  /// evidence it was decided on, which is 0593's delete policy rather than a
  /// convention this screen could relax. Tapping one opens it in the system
  /// viewer through a link signed on demand.
  Widget _docsOn(SRColors c, String requestId, bool waiting) {
    final docs = attached[requestId] ?? const <LeaveDoc>[];
    if (docs.isEmpty) return const SizedBox.shrink();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const SizedBox(height: 8),
        for (final doc in docs)
          Padding(
            padding: const EdgeInsets.only(bottom: 5),
            child: Row(
              children: [
                Icon(Icons.attach_file, size: 14, color: c.faint),
                const SizedBox(width: 7),
                Expanded(
                  child: GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTap: busyDoc ? null : () => _openDoc(doc),
                    child: Text(
                      doc.label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 12,
                        color: c.brandInk,
                        decoration: TextDecoration.underline,
                        decorationColor: c.hairline,
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 6),
                Text(
                  leaveBytesLabel(doc.sizeBytes),
                  style: TextStyle(fontSize: 11, color: c.faint),
                ),
                if (waiting && (_app.isShowroom || _app.canEditChildLeave))
                  IconButton(
                    icon: const Icon(Icons.delete_outline, size: 16),
                    color: c.tone[Tone.destructive],
                    visualDensity: VisualDensity.compact,
                    constraints: const BoxConstraints(
                      minWidth: 32,
                      minHeight: 32,
                    ),
                    padding: EdgeInsets.zero,
                    tooltip: 'Remove ${doc.label}',
                    onPressed: busyDoc ? null : () => _removeDoc(doc),
                  ),
              ],
            ),
          ),
      ],
    );
  }

  Widget _applications(SRColors c) {
    final live = !_app.isShowroom && _app.child.id != null;
    final rows = live
        ? [
            for (final a in _board.applications)
              (
                a.type,
                a.dates,
                a.daysText,
                a.reason,
                a.statusLabel,
                a.decisionNote,
                a.id,
                a.isWaiting,
                a.canCancelApproved,
              ),
          ]
        : [
            // The showroom has no request rows, so no id and nothing attached.
            for (final l in _app.d.leaves)
              (
                l.reason,
                l.dates,
                l.daysLabel,
                '',
                l.status,
                '',
                '',
                false,
                false,
              ),
          ];

    return SRCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Expanded(
                child: Text(
                  'Applications',
                  style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600),
                ),
              ),
              if (live && _board.waiting > 0)
                Pill('${_board.waiting} waiting', tone: Tone.warning),
            ],
          ),
          if (live && !_board.loaded && _board.error == null) ...[
            const SizedBox(height: 10),
            Text('Reading…', style: TextStyle(fontSize: 12.5, color: c.faint)),
          ] else if (live && _board.error != null) ...[
            const SizedBox(height: 10),
            Text(
              _board.error!,
              style: TextStyle(fontSize: 12.5, color: c.muted),
            ),
          ] else if (rows.isEmpty) ...[
            const SizedBox(height: 10),
            Text(
              'Nothing applied for yet.',
              style: TextStyle(fontSize: 12.5, color: c.faint),
            ),
          ],
          const SizedBox(height: 4),
          for (final (i, r) in rows.indexed) ...[
            if (i > 0) Container(height: 1, color: c.hairline),
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 11),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              r.$1,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                fontSize: 14,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                            const SizedBox(height: 2),
                            Text(
                              '${r.$2} · ${r.$3}',
                              style: TextStyle(fontSize: 12.5, color: c.muted),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 10),
                      Pill(r.$5, dot: true, tone: _statusTone(r.$5)),
                    ],
                  ),
                  if (r.$4.isNotEmpty) ...[
                    const SizedBox(height: 7),
                    Text(
                      r.$4,
                      style: TextStyle(
                        fontSize: 12.5,
                        height: 1.45,
                        color: c.ink,
                      ),
                    ),
                  ],
                  if (r.$6.isNotEmpty) ...[
                    const SizedBox(height: 9),
                    LeaveDecisionNote(
                      title: r.$5 == 'Approved'
                          ? 'The class teacher said'
                          : r.$5,
                      note: r.$6,
                      tone: _statusTone(r.$5),
                    ),
                  ],
                  _docsOn(c, r.$7, r.$8),
                  // Withdraw, on a request nobody has decided yet. Live rows
                  // only: the showroom has no request id to cancel.
                  // Only where the web would offer it: the leave edit grant,
                  // in an open year, and never on a pupil's own login.
                  if (live && _app.canEditChildLeave && r.$8 && r.$7.isNotEmpty)
                    LeaveCardAction(
                      note: 'Plans changed? Withdraw it before it is decided.',
                      label: withdrawing == r.$7 ? 'Withdrawing…' : 'Withdraw',
                      icon: Icons.undo,
                      onTap: withdrawing == r.$7 ? null : () => _withdraw(r.$7),
                    ),
                  // Cancel, on an APPROVED request that has not started yet —
                  // up to and including its first day (0645).
                  if (live && _app.canEditChildLeave && r.$9 && r.$7.isNotEmpty)
                    LeaveCardAction(
                      note:
                          'Approved leave can be cancelled up to its first day.',
                      label: withdrawing == r.$7
                          ? 'Cancelling…'
                          : 'Cancel leave',
                      icon: Icons.event_busy_outlined,
                      onTap: withdrawing == r.$7
                          ? null
                          : () => _cancelApproved(r.$7),
                    ),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }

  /// The pill's colour for one of the status words.
  Tone _statusTone(String status) => switch (status) {
    'Approved' => Tone.success,
    'Not approved' || 'Rejected' => Tone.destructive,
    'Cancelled' => Tone.neutral,
    _ => Tone.warning,
  };
}

/// A tappable date box that opens the material date picker.
class _DateBox extends StatelessWidget {
  const _DateBox({
    required this.label,
    required this.value,
    required this.onTap,
  });
  final String label;
  final String? value;
  /// Null for an answer that can no longer be changed.
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return GestureDetector(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
        decoration: BoxDecoration(
          color: c.canvas,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(
            color: value != null ? c.brandSolid : c.hairline,
            width: value != null ? 1.5 : 1,
          ),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              label.toUpperCase(),
              style: TextStyle(
                fontSize: 8.5,
                fontWeight: FontWeight.w700,
                letterSpacing: 0.8,
                color: c.faint,
              ),
            ),
            const SizedBox(height: 1),
            Row(
              children: [
                Icon(
                  Icons.calendar_today_outlined,
                  size: 13,
                  color: value != null ? c.brandInk : c.faint,
                ),
                const SizedBox(width: 6),
                Text(
                  value ?? 'Pick',
                  style: TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w600,
                    color: value != null ? c.ink : c.faint,
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

// ═════════════════════════ Messages (delivery log) ═════════════════════════

/// A channel a message reached a family on.
///
/// The school sends by the app and by email. [sms] and [whatsapp] stay only so
/// that post sent before both were withdrawn (2026-12-18) can still say how
/// it came; nothing new arrives on either.
enum MsgChannel { app, sms, email, whatsapp }

/// What became of one message, in the four states a family can act on.
///
/// Deliberately not the log's own words. `message_log.status` says `sent`,
/// which means a gateway ACCEPTED the message — not that a phone rang. A
/// screen that printed the column would be making a promise the data cannot
/// keep, so these labels say what is actually known and the footer says the
/// rest out loud. Mirrors `PortalMessageState` in
/// `src/features/parents/message-history.ts`.
enum MsgState { received, accepted, failed, notSent }

/// Which of the school's two tables one row came out of.
///
/// Mirrors `PortalMessageSource` in `message-history.ts`, and it is not
/// decoration: a bell row carries a read receipt THIS LOGIN may write
/// (`notifications.read_at`, under a policy that is `user_id = auth.uid()`),
/// and a gateway delivery never can — nobody knows whether an SMS was looked
/// at. [markMessageRead] has to know which kind it is holding.
enum MsgSource { log, app }

/// One thing the school sent this family, whichever table it came out of.
///
/// The old screen carried these as five-field tuples with no state at all —
/// a delivery log that could not say whether anything was delivered. A fee
/// reminder the SMS gateway refused looked exactly like one that went through.
class PortalMessage {
  const PortalMessage({
    required this.id,
    required this.channel,
    required this.state,
    required this.title,
    required this.body,
    required this.daysAgo,
    required this.dateLabel,
    required this.timeLabel,
    required this.purpose,
    this.source = MsgSource.log,
    this.child,
    this.reason,
    this.route,
    this.routeLabel,
    this.tag,
    this.sender,
    this.unread = false,
    this.attempts = 1,
    this.to,
    this.year,
  });

  /// The row's own id in its own table — unique only WITHIN a [source].
  ///
  /// It used to be the loop index, which was enough while the only thing the
  /// screen did with a message was draw it. A bell row's read receipt is
  /// written against this id, so it has to be the database's.
  final String id;

  final int daysAgo;
  final MsgSource source;
  final MsgChannel channel;
  final MsgState state;
  final String title, dateLabel, timeLabel, purpose;

  /// Bell rows only: still unread. `read_at is null` on the row, which is the
  /// same fact the web's header bell counts.
  final bool unread;

  /// How many identical attempts this row stands for — 1 for almost
  /// everything. See [_collapse].
  final int attempts;

  /// The number or mailbox it actually went to — `message_log.recipient`.
  ///
  /// Null for a bell row, which was not dispatched anywhere, and in the
  /// showroom. `PortalDelivery.recipient` has been read off the RPC for as
  /// long as there has been a reader for it, and `loadMessageLog` dropped it
  /// on the floor: the detail screen printed From, Sent, Channel and For, and
  /// the one fact the commonest real failure turns on — the school holds a
  /// stale number or a mistyped address — was on the web and not here. A
  /// parent saw "Did not reach you" and could not tell the office WHAT to
  /// correct. The web prints it as `Fact label="Sent to"`.
  final String? to;

  /// The calendar year the message was sent in. Null in the showroom, whose
  /// fixtures were written as a day-and-month and nothing more.
  ///
  /// Only the day grouping reads it, and only so two years cannot share one
  /// divider — see [_MessagesPaneState._group].
  final int? year;

  /// What the message said, or null when the school keeps no copy of the
  /// wording.
  ///
  /// Null is not "we did not read it" — it is the deliberate refusal the web
  /// makes for a CREDENTIAL message; see `credentialPurposes` and
  /// [PortalDelivery.isCredential] in portal_data.dart. Every reader
  /// here has to answer for it, which is the point of the nullable type: the
  /// body used to be a non-null String and three places printed it without
  /// asking what it was.
  final String? body;

  /// The sentence that stands in for a withheld body. The same one
  /// `parent/messages/[source]/[id]/page.tsx` prints.
  static const withheld =
      'The school does not keep a copy of this message\u2019s wording. '
      'What it was for and when it was sent is above.';

  /// What the office filed the campaign under — "Fee reminder", "PTM". Null
  /// for an automatic alert, which nobody filed. The pane's tag chips read it;
  /// `my_message_history` has handed it over since 0589.
  final String? tag;

  /// Who sent it. Null for an automatic alert — a fee reminder was raised by
  /// the system because a date passed, and there is no honest name to put on
  /// it. [from] is what the row prints.
  final String? sender;

  /// Who this came from, in the words a family would use.
  ///
  /// A campaign carries the name of whoever wrote it; everything else is the
  /// school itself. Not a blank: a message from nobody is not a thing, and a
  /// row that omits the sender makes a parent wonder who has their number.
  String get from {
    final s = sender?.trim();
    return (s != null && s.isNotEmpty) ? s : 'The school';
  }

  /// The child it was about, where it named one.
  final String? child;

  /// Why it did not go, in a sentence. Null unless something went wrong.
  final String? reason;

  /// Where the message points, when it points anywhere.
  final String? route, routeLabel;

  bool get troubled => state == MsgState.failed || state == MsgState.notSent;
}

typedef _ChanMeta = ({IconData icon, Tone tone, String label, String hint});
typedef _StateMeta = ({String label, Tone tone, IconData icon, String? note});

_ChanMeta _chanMeta(MsgChannel ch) => switch (ch) {
  MsgChannel.app => (
    icon: Icons.notifications_none,
    tone: Tone.info,
    label: 'App',
    hint: 'Notifications waiting for you inside the app.',
  ),
  MsgChannel.sms => (
    icon: Icons.sms_outlined,
    tone: Tone.warning,
    label: 'SMS',
    hint: 'Text messages sent to the number the school has on file.',
  ),
  MsgChannel.email => (
    icon: Icons.mail_outline,
    tone: Tone.neutral,
    label: 'Email',
    hint: 'Emails sent to the address the school has on file.',
  ),
  MsgChannel.whatsapp => (
    icon: Icons.chat_outlined,
    tone: Tone.success,
    label: 'WhatsApp',
    hint: 'WhatsApp messages sent to the number on file.',
  ),
};

_StateMeta _stateMeta(MsgState s) => switch (s) {
  MsgState.received => (
    label: 'In your app',
    tone: Tone.info,
    icon: Icons.notifications_active_outlined,
    note: null,
  ),
  MsgState.accepted => (
    label: 'Sent',
    tone: Tone.success,
    icon: Icons.check_circle_outline,
    note: null,
  ),
  MsgState.failed => (
    label: 'Did not reach you',
    tone: Tone.destructive,
    icon: Icons.warning_amber_rounded,
    note: 'The school was told this one failed.',
  ),
  MsgState.notSent => (
    label: 'Not sent',
    tone: Tone.warning,
    icon: Icons.block_outlined,
    note: 'Nothing was attempted on this channel.',
  ),
};

/// A family's whole post, live — both halves of it.
///
/// `my_message_history` (0568) is a definer because "is this message mine" is
/// a question about ADDRESS SPELLINGS — a family's phone number stored six
/// ways across the outbox — and resolving that in a policy would be a join per
/// row. It answers what the school sent this login, on every channel, and what
/// became of each one.
///
/// That is the GATEWAY half. The in-app bell — `notifications`, which
/// `notify_users` writes when a result is published or a payment bounces — is
/// the other, and [_bellPosts] reads it: this notifier held only the log, so a
/// notification raised while the phone was closed was on the web's bell and
/// invisible here for ever.
///
/// Adapted into the fixture's own `PortalMessage` shape so the pane's markup,
/// its lenses and its channel chips did not have to change.
final liveMessages = ValueNotifier<List<PortalMessage>>(const []);
final liveMessagesLoaded = ValueNotifier<bool>(false);
String? liveMessagesError;

/// How far back either half of a family's post is read.
///
/// `Portal.messages` defaults to 80 and `_bellPosts` asked for 80, while the
/// web's `loadMessageHistory` has always used 300 for both halves (`LIMIT` in
/// `message-history.ts`). The window is not cosmetic, because the three
/// figures at the top of the pane are counted over whatever was fetched: a
/// family the school has messaged two hundred times was told "DIDN'T ARRIVE 4"
/// on the phone and "Did not reach you 11" in the browser, over the same
/// database, with nothing on either screen to say the two were measuring
/// different things.
const _postWindow = 300;

/// The window was reached, so there is older post this screen is not showing.
///
/// The web returns `truncated: rows.length >= LIMIT` and its panel footer
/// appends a sentence saying so. The phone said nothing at all — a parent
/// scrolling to the bottom of eighty rows had no way to know there were more,
/// and the figures above them looked like totals.
final liveMessagesTruncated = ValueNotifier<bool>(false);

MsgChannel _channelOf(String c) => switch (c) {
  'sms' => MsgChannel.sms,
  'email' => MsgChannel.email,
  'whatsapp' => MsgChannel.whatsapp,
  _ => MsgChannel.app,
};

/// The log's word → what is actually known.
///
/// Deliberately not a pass-through. `sent` means a gateway ACCEPTED it, not
/// that a phone rang, and `delivered` is the only word that means it arrived.
/// Printing the column would make a promise the data cannot keep.
/// Whether a message in this state actually got to the person it was for —
/// the only kind a family's own Messages screen shows.
bool _reached(MsgState s) => s != MsgState.failed && s != MsgState.notSent;

MsgState _stateOf(String status) => switch (status) {
  'delivered' || 'read' => MsgState.received,
  'sent' || 'queued' || 'accepted' => MsgState.accepted,
  'failed' || 'bounced' || 'undelivered' => MsgState.failed,
  _ => MsgState.notSent,
};

/* -------------------------------------------------------------------------- */
/* The two halves of a family's post                                          */
/* -------------------------------------------------------------------------- */

/// One row from either table, before it is folded, numbered and labelled.
///
/// A record rather than two readers: a bell item and a text message are
/// different rows in different tables and a family does not care. Both are
/// "something the school sent me", and the question asked of both is the same
/// one — what was it, when, and did it reach me. The web folds them for that
/// reason (`loadMessageHistory`), and the staff mailbox folds campaigns and
/// alerts into one `MailRow` for it too.
typedef _Post = ({
  String id,
  MsgSource source,
  MsgChannel channel,
  MsgState state,
  String title,
  String? body,
  String? reason,
  String? child,
  String? tag,
  String? sender,
  String purpose,
  bool unread,
  DateTime? at,

  /// The address the school sent it to. Null for a bell row.
  String? to,
});

/// The in-app bell, read as a family's post rather than as a popover.
///
/// ── Why the parent surface has to read this table ────────────────────────
/// `loadMessageLog` used to call `Portal.messages()` alone — `my_message_history`
/// over `message_log`, which is the GATEWAY log: one row per SMS, e-mail or
/// WhatsApp attempt. `notifications` (0012) is the other half, the one
/// `notify_users`/`notify_role` write when a result is published or a payment
/// bounces, and nothing on the parent side of this app touched it. So a
/// notification raised while the phone was closed sat on the web's bell and
/// was invisible here for ever, read state diverged in both directions, and
/// the pane's own "IN THE APP" tile could only ever count pushes the gateway
/// logged — `message_log.status` is sent/failed/skipped, so `_stateOf` can
/// never return `received` for a live row and the figure read 0 over a
/// family's notifications.
///
/// Two reads rather than one, exactly as the web keeps them two, because they
/// are authorised differently: `notifications_read` is `user_id = auth.uid()`
/// and needs nothing but a client, while the log needs the definer
/// `my_message_history` to resolve a family's address spellings. A failure on
/// either side degrades to an empty half — a family whose bell will not load
/// should still see their texts.
///
/// ── Where this belongs ───────────────────────────────────────────────────
/// In `portal_data.dart`, beside `Portal.messages`, which is where every other
/// portal read lives. It is here only because that file was owned by another
/// hand while this was written; moving it is a rename and no more.
Future<List<_Post>> _bellPosts({int limit = _postWindow}) async {
  final c = AppState.I.client;
  if (c == null) return const [];
  try {
    final rows =
        await c
                .from('notifications')
                .select('id, title, body, category, read_at, created_at')
                .order('created_at', ascending: false)
                .limit(limit)
            as List<dynamic>;
    return [
      for (final r in rows)
        if (r is Map)
          (
            id: '${r['id']}',
            source: MsgSource.app,
            channel: MsgChannel.app,
            // A bell item is not dispatched anywhere — it is simply there, so
            // it has no delivery to succeed or fail at. `received` is its own
            // state and the web sets the same one.
            state: MsgState.received,
            title: '${r['title']}',
            // The same credential rule as the log arm, on a table that cannot
            // hold a password today: nothing credential-shaped calls
            // `notify_users`. Applied anyway because `category` is free text a
            // caller chooses, and a rule enforced on one of two arms is a rule
            // the other arm is free to forget — which is how the log arm came
            // to carry one in the first place.
            body: credentialPurposes.contains('${r['category'] ?? ''}')
                ? null
                : ('${r['body'] ?? ''}'.trim().isEmpty ? null : '${r['body']}'),
            reason: null,
            child: null,
            // `category` is the staff side's own slug ('fees', 'admission'),
            // not something an office composed, so it is not printed as a
            // filing tag — that would put a database value in a family's
            // sentence. Same call the web makes.
            tag: null,
            sender: null,
            purpose: '${r['category'] ?? ''}',
            unread: r['read_at'] == null,
            at: DateTime.tryParse('${r['created_at']}')?.toLocal(),
            // A bell item was not dispatched to an address — it is simply
            // there, on this login. Nothing to name.
            to: null,
          ),
    ];
  } catch (e) {
    debugPrint('[portal] bell read failed: $e');
    return const [];
  }
}

/// Fold a run of identical attempts into one row that says how many.
///
/// A port of `collapse` in `message-history.ts`, and not cosmetic. A sweep
/// running every minute against a gateway that is refusing the template writes
/// one row per minute — one family on this database has four byte-identical
/// "₹1,950.00 is due" refusals inside fifteen minutes. Four rows is a page a
/// parent cannot read; one row saying "4 attempts" is the same fact, legible.
/// The app listing all four also made the two surfaces disagree about how many
/// times the school had tried.
///
/// The STATUS and the DAY are part of the key on purpose, so a failure and a
/// later success are never folded together — that is the one pair this fold
/// would be wrong to hide, because it is the pair that answers "did it
/// eventually get through". The day is the phone's own calendar date, which is
/// the local-field rule the web states as `at.slice(0, 10)` over an IST
/// timestamp. Built from the local fields rather than from
/// `toIso8601String()`, which serialises in UTC: a reminder sent at 5am IST
/// would be stamped with the previous day and so would never fold together
/// with its own 5:02am retry.
List<({_Post post, int attempts})> _collapse(List<_Post> posts) {
  final out = <({_Post post, int attempts})>[];
  // key → where the row it was first seen on sits in `out`.
  final index = <String, int>{};

  for (final p in posts) {
    final d = p.at;
    final day = d == null
        ? ''
        : '${d.year}-${d.month.toString().padLeft(2, '0')}-'
              '${d.day.toString().padLeft(2, '0')}';
    final key = [
      p.source.name,
      p.channel.name,
      p.state.name,
      p.title,
      p.body ?? '',
      p.reason ?? '',
      day,
    ].join('|');

    final seen = index[key];
    if (seen != null) {
      out[seen] = (post: out[seen].post, attempts: out[seen].attempts + 1);
      continue;
    }
    // The newest of a run is the one kept — the list is newest-first, and
    // "last tried at" is the more useful of the two timestamps.
    index[key] = out.length;
    out.add((post: p, attempts: 1));
  }

  return out;
}

/// Why a message did not go, said to the FAMILY.
///
/// A port of `familyReason` in `message-history.ts`, which exists precisely
/// because `describeReason`'s audience is the OFFICE. This screen printed
/// `message_log.error` verbatim in a tinted card, so the two sentences that
/// column carries most often on this database reached a parent unchanged:
///
///   "SMS is not switched on — set it up under Settings → Integrations."
///
/// — an instruction a family has no key for, which implies the failure was
/// theirs to fix — and a raw DLT template rejection, which means nothing to
/// anybody outside the school office.
///
/// A parent needs one of two answers: the school has not set this channel up,
/// or the network refused it. In both cases the next move is to tell the
/// office, and the card already carries a "Tell the office" button.
///
/// The unrecognised ones still fall through, tidied rather than replaced — an
/// unknown provider error is the one most worth reading verbatim, and it is a
/// message about this family's own post. What is stripped from it is only the
/// trailing staff instruction, by the same argument as above.
String? familyReason(String? error) {
  final raw = (error ?? '').trim();
  if (raw.isEmpty) return null;
  final lower = raw.toLowerCase();

  bool has(String pattern) => RegExp(pattern).hasMatch(lower);

  if (has(r'not switched on|not configured|no provider|disabled')) {
    return 'Your school has not switched this channel on yet.';
  }
  if (has(r'template')) {
    return 'The mobile network refused this message. Your school has been told.';
  }
  if (has(r'not verified|identities failed|sandbox')) {
    return 'The school\u2019s mail service could not deliver to this address.';
  }
  if (has(r'no[_ ]?(phone|number)')) {
    return 'The school has no phone number on file for you.';
  }
  if (has(r'no[_ ]?email')) {
    return 'The school has no email address on file for you.';
  }
  if (has(r'no[_ ]?device|no app')) {
    return 'No device of yours has notifications switched on.';
  }
  if (has(r'dnd|do not disturb')) {
    return 'Your number is on the Do Not Disturb list, so texts cannot be '
        'sent to it.';
  }
  if (has(r'quota')) {
    return 'The school\u2019s message allowance for the month was used up.';
  }
  if (has(r'invalid.*(phone|number)|unreachable')) {
    return 'The number the school has on file could not be dialled.';
  }
  if (has(r'invalid.*(email|address)')) {
    return 'The email address the school has on file is not a valid one.';
  }

  // Unrecognised: kept, minus any "— set it up under …" the sender appended,
  // and with the sender's own snake_case tidied the way `describeReason` does.
  final tidy = raw
      .replaceAll(
        RegExp(r'\s*\u2014\s*set it up under[^.]*\.?$', caseSensitive: false),
        '',
      )
      .replaceAll('_', ' ')
      .trim();
  if (tidy.isEmpty) return null;
  return tidy[0].toUpperCase() + tidy.substring(1);
}

/// The gateway log's rows as posts — the shape [_bellPosts] returns, so the
/// two halves sort and fold together. Shared by [loadMessageLog] and
/// [countFamilyPostsSince].
List<_Post> _logPosts(List<PortalDelivery> rows) => [
  for (final d in rows)
    (
      id: d.id,
      source: MsgSource.log,
      // A push IS the app, whatever the transport called itself. A family
      // has one idea of "the app" and it should not be split in two.
      channel: _channelOf(d.channel),
      state: _stateOf(d.status),
      // The campaign's own title where there is one; the purpose key is not
      // a sentence to show anybody ("alert.fee.due_reminder").
      title: d.campaignTitle ?? _purposeTitle(d.purposeKey),
      // Withheld for a credential, and null rather than blank for a row the
      // log kept no preview of — the two read the same to a family, and
      // both are "there is nothing to show you here". The list itself is
      // `credentialPurposes` in portal_data.dart now: this file carried its
      // own copy of the same five strings, which is one copy that would
      // drift from `message-history.ts`.
      body: d.isCredential
          ? null
          : (d.preview.trim().isEmpty ? null : d.preview),
      // Rewritten for the family rather than passed through — see
      // [familyReason].
      reason: familyReason(d.error),
      child: d.about.isEmpty ? null : d.about,
      tag: d.campaignTag,
      sender: d.campaignSender,
      purpose: d.purposeKey,
      // A gateway delivery has no read receipt and never will.
      unread: false,
      at: d.sentAt?.toLocal(),
      to: d.recipient.trim().isEmpty ? null : d.recipient.trim(),
    ),
];

Future<void> loadMessageLog() async {
  if (AppState.I.isShowroom) return;

  // Both at once. The bell is a plain select and the log is a definer call, so
  // nothing is gained by waiting for one before asking for the other.
  final logged = Portal.messages(limit: _postWindow);
  final belled = _bellPosts();
  final r = await logged;
  final bell = await belled;
  liveMessagesError = r.error;
  final rows = r.value ?? const <PortalDelivery>[];

  // Only what REACHED this family. A text the gateway refused, or one never
  // attempted, did not arrive, and telling the family so — with the
  // provider's reason — is the sender's business, not theirs. The office sees
  // it under Sent and on the campaign's recipient list.
  final posts = <_Post>[
    for (final p in [..._logPosts(rows), ...bell])
      if (_reached(p.state)) p,
  ]..sort((a, b) {
      final x = a.at, y = b.at;
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return y.compareTo(x);
    });

  // The SCHOOL's date, so "Today" and "Yesterday" mean the same thing on a
  // handset in another zone as they do in the browser.
  final today = Register.schoolToday;
  final out = <PortalMessage>[];
  for (final run in _collapse(posts)) {
    final p = run.post;
    final at = p.at;
    final days = at == null
        ? 0
        : today.difference(DateTime(at.year, at.month, at.day)).inDays;
    out.add(
      PortalMessage(
        id: p.id,
        source: p.source,
        channel: p.channel,
        state: p.state,
        title: p.title,
        body: p.body,
        daysAgo: days < 0 ? 0 : days,
        dateLabel: at == null ? '' : dayMon(at),
        timeLabel: at == null
            ? ''
            : '${at.hour % 12 == 0 ? 12 : at.hour % 12}:'
                  '${at.minute.toString().padLeft(2, '0')} '
                  '${at.hour < 12 ? 'am' : 'pm'}',
        purpose: p.purpose,
        child: p.child,
        reason: p.reason,
        tag: p.tag,
        sender: p.sender,
        unread: p.unread,
        attempts: run.attempts,
        to: p.to,
        year: at?.year,
      ),
    );
  }
  liveMessages.value = out;
  // Either half reaching the window means there is older post off the end of
  // this list. Counted on the ROWS read, before `_collapse` folds them, which
  // is what the web's `rows.length >= LIMIT` counts too.
  liveMessagesTruncated.value =
      rows.length >= _postWindow || bell.length >= _postWindow;
  liveMessagesLoaded.value = true;
}

/// How many items of a family's post (gateway deliveries and bell rows,
/// folded exactly as the Messages screen folds them) arrived after [since].
///
/// For the home Messages tile. A text message has no read receipt, so the
/// badge is "new since you last opened Messages", and [since] is the device's
/// own record of that visit. Null when the log could not be read, so the
/// caller keeps the figure it had rather than flashing to nought.
///
/// A narrow window on purpose: this runs every time the family comes back to
/// the home screen, and a badge past 99 reads "99+" whatever the window.
Future<int?> countFamilyPostsSince(DateTime since) async {
  if (AppState.I.isShowroom) return null;
  final logged = Portal.messages(limit: 100);
  final belled = _bellPosts(limit: 100);
  final r = await logged;
  final bell = await belled;
  if (r.error != null) return null;
  final posts = <_Post>[
    for (final p in [..._logPosts(r.value ?? const []), ...bell])
      if (_reached(p.state)) p,
  ]..sort((a, b) {
      final x = a.at, y = b.at;
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return y.compareTo(x);
    });
  var n = 0;
  for (final run in _collapse(posts)) {
    final at = run.post.at;
    if (at != null && at.isAfter(since)) n++;
  }
  return n;
}

/// Record that this family has opened a bell row.
///
/// `notifications.read_at`, under `notifications_update` — which is
/// `user_id = auth.uid()`, so this reaches nothing but the signed-in person's
/// own row. The staff mailbox writes the same column (`Comms.markRead`), and
/// without the parent half the read state diverged in both directions: a
/// notification read on the phone went on bolding the web's header bell, and
/// one read in a browser came back unread here.
///
/// A gateway delivery is skipped rather than refused — there is nothing to
/// write, because nobody knows whether an SMS was looked at.
///
/// Best effort, exactly like `Portal.markNoticesRead`: a receipt is not worth
/// an error dialogue, and the list is corrected locally either way so the
/// badge does not sit there contradicting the page the reader just opened.
Future<void> markMessageRead(PortalMessage m) async {
  if (m.source != MsgSource.app || !m.unread || AppState.I.isShowroom) return;

  liveMessages.value = [
    for (final row in liveMessages.value)
      if (row.source == m.source && row.id == m.id)
        PortalMessage(
          id: row.id,
          source: row.source,
          channel: row.channel,
          state: row.state,
          title: row.title,
          body: row.body,
          daysAgo: row.daysAgo,
          dateLabel: row.dateLabel,
          timeLabel: row.timeLabel,
          purpose: row.purpose,
          child: row.child,
          reason: row.reason,
          route: row.route,
          routeLabel: row.routeLabel,
          tag: row.tag,
          sender: row.sender,
          unread: false,
          attempts: row.attempts,
        )
      else
        row,
  ];

  final c = AppState.I.client;
  if (c == null) return;
  try {
    await c
        .from('notifications')
        .update({'read_at': DateTime.now().toUtc().toIso8601String()})
        .eq('id', m.id);
  } catch (e) {
    debugPrint('[portal] mark message read failed: $e');
  }
}

/// `alert.fee.due_reminder` → "Fee due reminder".
///
/// The key is how the school's own alert catalogue names an event; a family
/// should not have to read a dotted path to learn a fee reminder was sent.
String _purposeTitle(String key) {
  if (key.isEmpty) return 'A message from the school';
  final last = key.split('.').last.replaceAll('_', ' ').trim();
  if (last.isEmpty) return 'A message from the school';
  return last[0].toUpperCase() + last.substring(1);
}

const _msgLog = <PortalMessage>[
  PortalMessage(
    id: 'demo-1',
    channel: MsgChannel.app,
    state: MsgState.received,
    title: 'Fee reminder',
    body:
        'The Term 2 instalment of ₹12,500 for Aarav Sharma is due on 15 '
        'November. Pay online from the app, or at the counter between 9:30 and '
        '2:30 on any working day.',
    daysAgo: 0,
    dateLabel: 'Fri 23 Oct',
    timeLabel: '9:02 am',
    purpose: 'Fee reminder',
    child: 'Aarav Sharma',
    route: '/fees',
    routeLabel: 'Open fees',
  ),
  PortalMessage(
    id: 'demo-3',
    channel: MsgChannel.app,
    state: MsgState.received,
    title: 'Unit Test 2 timetable published',
    body:
        'Unit Test 2 begins 10 November for Classes I–VII. The date sheet is on '
        'the Exams page, and admit slips print from Documents once the office '
        'releases them.',
    daysAgo: 0,
    dateLabel: 'Fri 23 Oct',
    timeLabel: '9:04 am',
    purpose: 'Examination',
    child: 'Aarav Sharma',
    route: '/notices',
    routeLabel: 'Open the notice',
  ),
  PortalMessage(
    id: 'demo-4',
    channel: MsgChannel.email,
    state: MsgState.failed,
    title: 'Term 1 report card',
    body:
        "Aarav Sharma's Term 1 report card has been published and is attached "
        'as a PDF. The card may also be viewed and printed from the Results page.',
    daysAgo: 1,
    dateLabel: 'Thu 22 Oct',
    timeLabel: '4:18 pm',
    purpose: 'Result published',
    child: 'Aarav Sharma',
    reason: 'The address on file bounced — priya.sharma@gmial.com.',
    route: '/results',
    routeLabel: 'Open results',
  ),
  PortalMessage(
    id: 'demo-5',
    channel: MsgChannel.app,
    state: MsgState.received,
    title: 'Annual Day consent — reply needed',
    body:
        'A consent form for the Annual Day auditions is waiting for your '
        'answer. It closes on Friday 24 October.',
    daysAgo: 1,
    dateLabel: 'Thu 22 Oct',
    timeLabel: '8:41 am',
    purpose: 'Consent',
    child: 'Aarav Sharma',
    route: '/forms',
    routeLabel: 'Open the form',
  ),
  PortalMessage(
    id: 'demo-6',
    channel: MsgChannel.email,
    state: MsgState.accepted,
    title: 'PTM invitation',
    body:
        'The Term 1 parent–teacher meeting is on Saturday 25 October from 9:00 '
        'to 12:30. Slots are ten minutes each and are booked from the Calendar.',
    daysAgo: 6,
    dateLabel: 'Fri 17 Oct',
    timeLabel: '11:30 am',
    purpose: 'Event invitation',
    route: '/calendar',
    routeLabel: 'Open the calendar',
  ),
  PortalMessage(
    id: 'demo-8',
    channel: MsgChannel.app,
    state: MsgState.received,
    title: 'Bus delay — Route 7',
    body:
        'Route 7 ran about ten minutes late this afternoon because of roadwork '
        'on Kamaraj Road. The drop at Anna Nagar Gate was at 4:22 pm.',
    daysAgo: 16,
    dateLabel: 'Tue 7 Oct',
    timeLabel: '4:05 pm',
    purpose: 'Transport alert',
    child: 'Aarav Sharma',
    route: '/transport',
    routeLabel: 'Open transport',
  ),
];

/// One folder of a family's post, as the Messages hub lists them.
///
///   * [inbox]   — everything, on every channel.
///   * [school]  — written by somebody at the school (a campaign has an author).
///   * [alerts]  — raised by the system on its own: fee reminders, attendance,
///                 results. No author, by definition — see [PortalMessage.sender].
///   * [unread]  — in-app notifications not opened yet.
///
/// There is no "did not arrive" folder: what did not reach a family is not in
/// their post at all — see [_reached].
enum MsgBox { inbox, school, alerts, unread }

/// Whether [m] belongs in [box]. One function, so the hub's counts and the
/// folder page's rows cannot disagree.
bool msgInBox(PortalMessage m, MsgBox box) => switch (box) {
  MsgBox.inbox => true,
  MsgBox.school => (m.sender?.trim() ?? '').isNotEmpty,
  MsgBox.alerts => (m.sender?.trim() ?? '').isEmpty,
  MsgBox.unread => m.unread,
};

/// The family's whole post as this screen draws it: live under a session, the
/// fixture in the showroom.
List<PortalMessage> get portalMessages => [
  for (final m in (AppState.I.isShowroom ? _msgLog : liveMessages.value))
    if (_reached(m.state)) m,
];

/// How many messages the school has sent this family, for the Communication
/// switcher — which has to print the figure without reaching into the log.
int get portalMessageCount =>
    // Live under a session, the fixture only in the showroom — the same fix
    // `noticeBoardCount` needed, and for the same reason: the switcher read
    // "9 sent to you" over a list of eighty.
    portalMessages.length;

/// The delivery log — the right half of Communication.
///
/// A pane rather than a screen: `ParentCommsScreen` owns the frame, the dock
/// and the page header. The board next door holds what the school PUT UP;
/// this holds what it SENT to this family, and the two headings say so in as
/// many words so nobody has to guess which pile a fee reminder is in.
class MessagesPane extends StatefulWidget {
  const MessagesPane({super.key, this.box = MsgBox.inbox});

  /// Which folder this pane is the page of. Everything else on it — channel
  /// tabs, tags, figures — narrows within that folder.
  final MsgBox box;
  @override
  State<MessagesPane> createState() => _MessagesPaneState();
}

class _MessagesPaneState extends State<MessagesPane> {
  /// 'all', 'unread', or a channel's name.
  String _lens = 'all';

  /// The chosen tag, or null for every tag.
  ///
  /// A second narrowing rather than another channel chip, because it answers a
  /// different question: the channel strip asks HOW the school reached you and
  /// this asks WHAT ABOUT. A parent looking for "that fee message" wants the
  /// second one and does not know or care whether it arrived by email.
  ///
  /// Null rather than the string 'all': a school is free to tag something
  /// "All", and a sentinel living in the same namespace as the data is how
  /// that becomes a bug nobody can reproduce.
  String? _tag;

  @override
  void initState() {
    super.initState();
    if (!AppState.I.isShowroom && !liveMessagesLoaded.value) {
      WidgetsBinding.instance.addPostFrameCallback(
        (_) => loadMessageLog().then((_) => mounted ? setState(() {}) : null),
      );
    }
  }

  /// The log this pane is drawing: live under a real session, the fixture in
  /// the showroom, never the fixture under a real session.
  List<PortalMessage> get _log => [
    for (final m in portalMessages)
      if (msgInBox(m, widget.box)) m,
  ];

  bool _inLens(PortalMessage m, String lens) => switch (lens) {
    'all' => true,
    'unread' => m.unread,
    _ => m.channel.name == lens,
  };

  bool _inTag(PortalMessage m) => _tag == null || m.tag?.trim() == _tag;

  /// Every tag actually in the pile, so the strip is never longer than what it
  /// narrows. A tag the school stopped using last term is not a filter anybody
  /// wants to scroll past.
  List<String> get _tags {
    final seen = <String>{};
    for (final m in _log) {
      final t = m.tag?.trim();
      if (t != null && t.isNotEmpty) seen.add(t);
    }
    final out = seen.toList()..sort();
    return out;
  }

  /// The divider a message sits under.
  ///
  /// The YEAR is part of it beyond yesterday, which it was not: `dateLabel` is
  /// `dayMon(at)` — "5 Nov", no year — so last year's 5 November post was
  /// drawn under this year's "5 Nov" divider with nothing on the row to tell
  /// them apart. The web's `dayLabel` falls through to `formatDate(iso)`,
  /// which is 'dd MMM yyyy', for exactly that reason.
  ///
  /// Null `year` is the showroom, whose fixtures were written as a day and a
  /// month and nothing more.
  String _group(PortalMessage m) => switch (m.daysAgo) {
    0 => 'Today',
    1 => 'Yesterday',
    _ => m.year == null ? m.dateLabel : '${m.dateLabel} ${m.year}',
  };

  /// The sentence under the lens strip.
  ///
  /// Takes the unread tally rather than reading it, because the App lens is
  /// the one place it means anything — a bell row is the only kind of post
  /// with a read receipt, and `notifications.read_at` is what the family's
  /// own header bell counts on the web. Until `_bellPosts` existed there was
  /// nothing on this surface that could be unread at all.
  String? _hint(int unread) => switch (_lens) {
    'all' => 'Every message the school has sent you, newest first.',
    'unread' => 'App notifications you have not opened yet.',
    'app' when unread > 0 =>
      unread == 1
          ? 'One notification is still unread. Opening it marks it read here '
                'and in the browser.'
          : '$unread notifications are still unread. Opening one marks it '
                'read here and in the browser.',
    _ => _chanMeta(MsgChannel.values.byName(_lens)).hint,
  };

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final shown = [
      for (final m in _log)
        if (_inLens(m, _lens) && _inTag(m)) m,
    ]..sort((a, b) => a.daysAgo.compareTo(b.daysAgo));
    final tags = _tags;

    /*
     * Consecutive RUNS, not a set of distinct labels.
     *
     * This was `if (!groups.contains(_group(m))) groups.add(_group(m))` and
     * the rows were then drawn as `shown.where((m) => _group(m) == g)` — so
     * every message sharing a heading was pulled up under the FIRST
     * occurrence of it, however far apart in time the two runs were. With the
     * year now in the label that can no longer merge two Novembers, but a
     * membership test is still the wrong shape for a timeline: the web builds
     * runs (`groups.at(-1)`, extended only while `last.day === day`) so a
     * repeated label is a repeated divider rather than a magnet.
     */
    final groups = <({String label, List<PortalMessage> rows})>[];
    for (final m in shown) {
      final label = _group(m);
      if (groups.isEmpty || groups.last.label != label) {
        groups.add((label: label, rows: <PortalMessage>[m]));
      } else {
        groups.last.rows.add(m);
      }
    }

    /*
     * All three figures count ATTEMPTS, not rows.
     *
     * `_collapse` folds a run of byte-identical sends into one row, so a
     * family refused four times in a quarter of an hour sees one line — and
     * "1 did not reach you" over it would undo the fold's whole point.
     * "4 did not reach you", on one legible row, is the fact. The web's own
     * page sums `item.attempts` for the same reason.
     *
     * "IN THE APP" is counted by CHANNEL, not by state, which is also what
     * the figure's own lens filters on — so the number and the tap agree. It
     * used to be `state == MsgState.received` and read 0 in every live
     * session: `received` is only reached from `delivered` or `read`, and
     * `message_log.status` carries exactly three words — sent, failed,
     * skipped (0051, and `SendOutcome` in `send.ts` types it the same way).
     * So "IN YOUR APP 0" sat over a family's notifications, which is an
     * assertion, not an absence. The bell rows `_bellPosts` now folds in are
     * `received` AND on the app channel, so both halves of that figure are
     * finally real.
     */
    int tally(bool Function(PortalMessage) pick) =>
        _log.where(pick).fold(0, (n, m) => n + m.attempts);

    final received = tally((_) => true);
    final inApp = tally((m) => m.channel == MsgChannel.app);
    // Unread is a property of the bell and of nothing else: a gateway has no
    // read receipt. Shown only once there is one, so the strip does not carry
    // a nought for a family whose school raises no notifications.
    final unread = _log.where((m) => m.unread).length;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        // No `PaneHead` any more — see `NoticesPane`. Messages is its own
        // screen since the split and the page header already names it.

        // ── the post at a glance; the third figure is the one worth tapping ──
        SRCard(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 13),
          child: Row(
            children: [
              _figure(c, 'RECEIVED', '$received', Tone.success, null),
              _vr(c),
              // The web's figures are read, not tapped, and it has no Unread
              // filter; the taps are app-only (`web_parity.dart`).
              _figure(c, 'IN THE APP', '$inApp', Tone.info,
                  appOnlyExtras ? 'app' : null),
              _vr(c),
              _figure(c, 'UNREAD', '$unread', Tone.brand,
                  appOnlyExtras ? 'unread' : null),
            ],
          ),
        ),
        const SizedBox(height: 12),

        // ── one lens per channel, the way the portal's own tabs read ──
        SizedBox(
          height: 32,
          child: ListView.separated(
            scrollDirection: Axis.horizontal,
            padding: EdgeInsets.zero,
            // SMS and WhatsApp were withdrawn on 2026-12-18. Post that came by
            // either before then is still under "Everything".
            itemCount: 3,
            separatorBuilder: (_, _) => const SizedBox(width: 7),
            itemBuilder: (_, i) {
              final (key, label) = switch (i) {
                0 => ('all', 'Everything'),
                1 => ('app', 'Notification'),
                _ => ('email', 'Email'),
              };
              return _chip(
                c,
                key,
                label,
                _log.where((m) => _inLens(m, key) && _inTag(m)).length,
              );
            },
          ),
        ),

        // ── and what it was ABOUT ──
        //
        // A second strip, and only when the school has tagged something. The
        // channel chips above ask how a message reached you; these ask what it
        // was about, which is the question somebody hunting for "that fee
        // message" is actually asking. One row reading "All tags" and nothing
        // else is a control that does nothing, so it is not drawn.
        if (tags.isNotEmpty) ...[
          const SizedBox(height: 8),
          SizedBox(
            height: 30,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              padding: EdgeInsets.zero,
              itemCount: tags.length + 1,
              separatorBuilder: (_, _) => const SizedBox(width: 7),
              itemBuilder: (_, i) {
                if (i == 0) {
                  return _tagChip(
                    c,
                    null,
                    'All tags',
                    _log.where((m) => _inLens(m, _lens)).length,
                  );
                }
                final t = tags[i - 1];
                return _tagChip(
                  c,
                  t,
                  t,
                  _log
                      .where((m) => _inLens(m, _lens) && m.tag?.trim() == t)
                      .length,
                );
              },
            ),
          ),
        ],

        if (_hint(unread) != null) ...[
          const SizedBox(height: 9),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 4),
            child: Text(
              _hint(unread)!,
              style: TextStyle(fontSize: 11.5, height: 1.4, color: c.faint),
            ),
          ),
        ],
        const SizedBox(height: 14),

        if (shown.isEmpty)
          SRCard(
            padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 26),
            child: Column(
              children: [
                Icon(Icons.mark_email_read_outlined, size: 30, color: c.faint),
                const SizedBox(height: 10),
                Text(
                  _tag != null
                      ? 'Nothing here about $_tag'
                      : _lens == 'unread'
                      ? 'Nothing unread'
                      : 'Nothing on this channel yet',
                  style: const TextStyle(
                    fontSize: 14.5,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  _tag != null
                      // Named rather than generic: the tag is the narrowing the
                      // reader chose last and the one they will think to undo.
                      ? 'Tap “All tags” to see everything the school sent you.'
                      : _lens == 'unread'
                      ? 'You have opened every notification the school sent.'
                      : 'The school has not used this channel to reach you.',
                  textAlign: TextAlign.center,
                  style: TextStyle(fontSize: 12.5, color: c.muted),
                ),
                const SizedBox(height: 14),
                BrandButton(
                  'Show everything',
                  ghost: true,
                  onTap: () => setState(() => _lens = 'all'),
                ),
              ],
            ),
          )
        else
          for (final g in groups) ...[
            Padding(
              padding: const EdgeInsets.only(left: 4, bottom: 8),
              child: Row(
                children: [
                  KLabel(g.label),
                  const SizedBox(width: 8),
                  Expanded(child: Container(height: 1, color: c.hairline)),
                ],
              ),
            ),
            for (final m in g.rows) ...[
              _messageCard(c, m),
              const SizedBox(height: 11),
            ],
            const SizedBox(height: 6),
          ],

        // ── what a green tick does and does not promise ──
        const SizedBox(height: 2),
        SRCard(
          padding: const EdgeInsets.fromLTRB(14, 13, 14, 13),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(Icons.info_outline, size: 17, color: c.faint),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  '“Sent” means the network accepted the message — not that it was '
                  'opened or read. '
                  // Said out loud, as the web's own footer says it. A fold
                  // nobody is told about is an omission; the row's own
                  // "N attempts" is the count it replaced.
                  'Identical messages sent more than once on the same day are '
                  'grouped into one line.'
                  // And the window, when it was reached — the web's own
                  // sentence. The three figures above are counted over what was
                  // fetched, so a list that is a window and does not say so
                  // makes them read as totals.
                  '${liveMessagesTruncated.value && !AppState.I.isShowroom ? ' Older messages than these are not kept on this page.' : ''}',
                  style: TextStyle(fontSize: 11.5, height: 1.5, color: c.muted),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }

  // ── pieces ──

  Widget _vr(SRColors c) => Container(width: 1, height: 38, color: c.hairline);

  Widget _figure(
    SRColors c,
    String label,
    String value,
    Tone tone,
    String? lens,
  ) {
    final on = lens != null && _lens == lens;
    return Expanded(
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: lens == null
            ? null
            : () => setState(() => _lens = on ? 'all' : lens),
        child: Column(
          children: [
            Text(
              label,
              style: TextStyle(
                fontSize: 9.5,
                fontWeight: FontWeight.w600,
                letterSpacing: 0.7,
                color: c.faint,
              ),
            ),
            const SizedBox(height: 3),
            Text(
              value,
              style: TextStyle(
                fontSize: 21,
                fontWeight: FontWeight.w700,
                height: 1.1,
                color: c.tone[tone],
              ),
            ),
            const SizedBox(height: 3),
            AnimatedContainer(
              duration: const Duration(milliseconds: 160),
              height: 2.5,
              width: on ? 22 : 0,
              decoration: BoxDecoration(
                color: c.tone[tone],
                borderRadius: BorderRadius.circular(99),
              ),
            ),
          ],
        ),
      ),
    );
  }

  /// A tag chip. Same shape as the channel chip beside it — they narrow the
  /// same pile and should not look like two different kinds of control — with
  /// its own selection, because the two narrowings compose.
  Widget _tagChip(SRColors c, String? tag, String label, int count) {
    final on = _tag == tag;
    return GestureDetector(
      onTap: () => setState(() => _tag = on && tag != null ? null : tag),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 140),
        curve: Curves.easeOut,
        padding: const EdgeInsets.symmetric(horizontal: 12),
        alignment: Alignment.center,
        decoration: BoxDecoration(
          gradient: on
              ? LinearGradient(colors: [c.brandSolid, c.brandSolid2])
              : null,
          color: on ? null : c.card,
          borderRadius: BorderRadius.circular(999),
          border: Border.all(color: on ? Colors.transparent : c.hairline),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (tag != null) ...[
              Icon(
                Icons.sell_outlined,
                size: 12,
                color: on ? Colors.white : c.faint,
              ),
              const SizedBox(width: 5),
            ],
            Text(
              label,
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w600,
                color: on ? Colors.white : c.muted,
              ),
            ),
            if (count > 0) ...[
              const SizedBox(width: 6),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                decoration: BoxDecoration(
                  color: on
                      ? Colors.white.withValues(alpha: 0.22)
                      : c.toneBg[Tone.neutral],
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Text(
                  '$count',
                  style: TextStyle(
                    fontSize: 10,
                    fontWeight: FontWeight.w700,
                    color: on ? Colors.white : c.muted,
                  ),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }

  Widget _chip(SRColors c, String key, String label, int count) {
    final on = _lens == key;
    return GestureDetector(
      onTap: () => setState(() => _lens = key),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 140),
        curve: Curves.easeOut,
        padding: const EdgeInsets.symmetric(horizontal: 12),
        alignment: Alignment.center,
        decoration: BoxDecoration(
          gradient: on
              ? LinearGradient(colors: [c.brandSolid, c.brandSolid2])
              : null,
          color: on ? null : c.card,
          borderRadius: BorderRadius.circular(999),
          border: Border.all(color: on ? Colors.transparent : c.hairline),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              label,
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w600,
                color: on ? Colors.white : c.muted,
              ),
            ),
            if (count > 0) ...[
              const SizedBox(width: 6),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                decoration: BoxDecoration(
                  color: on
                      ? Colors.white.withValues(alpha: 0.22)
                      : c.toneBg[Tone.neutral],
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Text(
                  '$count',
                  style: TextStyle(
                    fontSize: 10,
                    fontWeight: FontWeight.w700,
                    color: on ? Colors.white : c.faint,
                  ),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }

  Widget _messageCard(SRColors c, PortalMessage m) {
    final ch = _chanMeta(m.channel);
    final st = _stateMeta(m.state);
    return SRCard(
      accent: m.troubled ? c.tone[st.tone] : null,
      // Opening a bell row is what marks it read — here AND on the web's own
      // header bell, which reads the same `read_at`. Awaited rather than
      // fired and forgotten so the strip's figure and the row's dot are both
      // corrected; the write itself is best effort inside.
      onTap: () async {
        await markMessageRead(m);
        if (!mounted) return;
        await Navigator.of(
          context,
        ).push(MaterialPageRoute(builder: (_) => MessageScreen(message: m)));
        if (mounted) setState(() {});
      },
      padding: const EdgeInsets.fromLTRB(14, 13, 14, 13),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          NavChip(icon: ch.icon, tone: ch.tone, size: 38, radius: 12),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    // A bell row nobody has opened yet. The only unread there can
                    // be — a text message has no read receipt — and the same dot
                    // the web's timeline draws.
                    if (m.unread) ...[
                      Container(
                        width: 7,
                        height: 7,
                        margin: const EdgeInsets.only(right: 7),
                        decoration: BoxDecoration(
                          color: c.brandSolid,
                          shape: BoxShape.circle,
                        ),
                      ),
                    ],
                    Expanded(
                      child: Text(
                        m.title,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 13.5,
                          fontWeight: m.unread
                              ? FontWeight.w700
                              : FontWeight.w600,
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Text(
                      m.timeLabel,
                      style: TextStyle(fontSize: 10.5, color: c.faint),
                    ),
                  ],
                ),
                // Who it came from. The fourth of the four facts a message row
                // owes a reader — what it said, who sent it, when, and how — and
                // the one that was missing. A text with no sender on it leaves a
                // parent wondering who has their number.
                Text(
                  m.from,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 11.5,
                    fontWeight: FontWeight.w600,
                    color: c.muted,
                  ),
                ),
                const SizedBox(height: 3),
                // Flattened, not first-line: a message composed with paragraphs
                // opens on its salutation, so every row would summarise to
                // "Dear Parent,".
                Text(
                  m.body == null
                      ? 'The wording is not kept.'
                      : m.body!.replaceAll(RegExp(r'\s+'), ' '),
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 12.5,
                    height: 1.45,
                    fontStyle: m.body == null ? FontStyle.italic : null,
                    color: m.body == null ? c.faint : c.muted,
                  ),
                ),
                const SizedBox(height: 8),
                Row(
                  children: [
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 9,
                        vertical: 3.5,
                      ),
                      decoration: BoxDecoration(
                        color: c.toneBg[st.tone],
                        borderRadius: BorderRadius.circular(999),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(st.icon, size: 12, color: c.tone[st.tone]),
                          const SizedBox(width: 5),
                          Text(
                            st.label,
                            style: TextStyle(
                              fontSize: 11,
                              fontWeight: FontWeight.w600,
                              color: c.tone[st.tone],
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 7),
                    Flexible(
                      child: Text(
                        // How many identical attempts this one row stands for.
                        // Said out loud because the fold would otherwise hide it:
                        // four refused fee reminders inside a quarter of an hour
                        // are one line here, and a family comparing notes with
                        // the office has to be able to see that the school tried
                        // four times. See `_collapse`.
                        m.attempts > 1
                            ? '${ch.label} · ${m.attempts} attempts'
                            : ch.label,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontSize: 11.5, color: c.faint),
                      ),
                    ),
                    const Spacer(),
                    Icon(Icons.chevron_right, size: 17, color: c.faint),
                  ],
                ),
                if (m.reason != null) ...[
                  const SizedBox(height: 7),
                  Text(
                    m.reason!,
                    style: TextStyle(
                      fontSize: 11.5,
                      height: 1.4,
                      color: c.tone[st.tone],
                    ),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// One message, opened.
///
/// The list can only carry two lines of a four-paragraph fee reminder, and a
/// family quotes these to the office on the phone — so the whole text, what
/// became of it, and the page it is about all live at an address of their own.
class MessageScreen extends StatelessWidget {
  const MessageScreen({super.key, required this.message});

  final PortalMessage message;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final m = message;
    final ch = _chanMeta(m.channel);
    final st = _stateMeta(m.state);

    void toast(String s) =>
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s)));

    return SRScaffold(
      header: PageHead(
        title: ch.label,
        // Who · when, not the dotted purpose key: `alert.fee.due_reminder` is
        // the alert catalogue's own name for an event and not a sentence to
        // put in front of a family.
        sub: '${m.from} · ${m.dateLabel} · ${m.timeLabel}',
        icon: ch.icon,
        tone: ch.tone,
      ),
      dock: parentDock,
      children: [
        SRCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 10,
                      vertical: 4,
                    ),
                    decoration: BoxDecoration(
                      color: c.toneBg[st.tone],
                      borderRadius: BorderRadius.circular(999),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(st.icon, size: 13, color: c.tone[st.tone]),
                        const SizedBox(width: 5),
                        Text(
                          st.label,
                          style: TextStyle(
                            fontSize: 11.5,
                            fontWeight: FontWeight.w600,
                            color: c.tone[st.tone],
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              Text(
                m.title,
                style: const TextStyle(
                  fontSize: 19,
                  height: 1.25,
                  fontWeight: FontWeight.w700,
                  letterSpacing: -0.3,
                ),
              ),
              const SizedBox(height: 12),
              Container(height: 1, color: c.hairline),
              const SizedBox(height: 12),
              // Four facts, in the order a message header reads: who, when,
              // how — and which child, where it named one.
              //
              // There used to be an "About" row printing `m.purpose` verbatim,
              // which is the alert catalogue's dotted key —
              // `alert.fee.due_reminder`. That is machine vocabulary, the title
              // above already says the same thing in English ("Due reminder"),
              // and a family reading a fee notice should not have to parse a
              // path to learn what it is.
              _meta(c, Icons.person_outline, 'From', m.from),
              const SizedBox(height: 7),
              _meta(
                c,
                Icons.schedule,
                'Sent',
                '${m.dateLabel} · ${m.timeLabel}',
              ),
              const SizedBox(height: 7),
              _meta(c, Icons.alt_route, 'Channel', ch.label),
              // Only where the school tried more than once. `_collapse` folds a
              // run of byte-identical attempts into this one row, and a family
              // quoting it to the office needs the count the fold replaced —
              // "the reminder failed four times", not "a reminder failed".
              if (m.attempts > 1) ...[
                const SizedBox(height: 7),
                _meta(
                  c,
                  Icons.repeat,
                  'Attempts',
                  '${m.attempts} identical attempts on ${m.dateLabel}',
                ),
              ],
              if (m.child != null) ...[
                const SizedBox(height: 7),
                _meta(c, Icons.school_outlined, 'For', m.child!),
              ],
              // Which number or mailbox it actually went to.
              //
              // The commonest real failure on this product is a stale number or
              // a mistyped address, and it was diagnosable in the browser and
              // not on the phone: a parent read "Did not reach you" and could
              // not tell the office what to correct. `message_log.recipient` was
              // being read off the RPC the whole time and dropped between
              // `PortalDelivery` and `PortalMessage`. The web prints it as
              // `Fact label="Sent to"`.
              if (m.to != null) ...[
                const SizedBox(height: 7),
                _meta(c, Icons.alternate_email, 'Sent to', m.to!),
              ],
              const SizedBox(height: 14),
              Text(
                m.body ?? PortalMessage.withheld,
                style: TextStyle(
                  fontSize: 13.5,
                  height: 1.65,
                  color: m.body == null ? c.muted : c.ink,
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),

        if (m.reason != null)
          SRCard(
            accent: c.tone[st.tone],
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Icon(st.icon, size: 16, color: c.tone[st.tone]),
                    const SizedBox(width: 7),
                    Text(
                      st.label,
                      style: TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w700,
                        color: c.tone[st.tone],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                Text(
                  m.reason!,
                  style: TextStyle(fontSize: 12.5, height: 1.5, color: c.ink),
                ),
                if (st.note != null) ...[
                  const SizedBox(height: 4),
                  Text(
                    st.note!,
                    style: TextStyle(fontSize: 12, height: 1.5, color: c.muted),
                  ),
                ],
              ],
            ),
          ),
        if (m.reason != null) const SizedBox(height: 12),

        // The web's message page has no way on to the screen a message is
        // about, and no copy button: both are app-only (`web_parity.dart`).
        if (appOnlyExtras && m.route != null) ...[
          SizedBox(
            width: double.infinity,
            child: BrandButton(
              m.routeLabel ?? 'Open',
              icon: Icons.open_in_new,
              onTap: () => Navigator.of(context).pushNamed(m.route!),
            ),
          ),
          const SizedBox(height: 12),
        ],

        // Only where there is something to copy. A credential message has no
        // body on purpose, and a clipboard button over it was the one tap
        // between an unlocked phone and the family's password.
        //
        // No share and no reply here. A message from the school is read, not
        // answered or forwarded from this screen: there is no way to reach the
        // other guardian's inbox, and a reply path under every message turned
        // the school's announcements into chat threads. Chat has its own tile
        // for talking to the school.
        if (appOnlyExtras && m.body != null)
          SRCard(
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
            child: _row(c, Icons.copy_all_outlined, 'Copy the message', () {
              Clipboard.setData(ClipboardData(text: m.body!));
              toast('Message copied');
            }),
          ),
      ],
    );
  }

  Widget _meta(SRColors c, IconData icon, String k, String v) => Row(
    children: [
      Icon(icon, size: 15, color: c.faint),
      const SizedBox(width: 7),
      SizedBox(
        width: 62,
        child: Text(k, style: TextStyle(fontSize: 12, color: c.faint)),
      ),
      Expanded(
        child: Text(
          v,
          style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
        ),
      ),
    ],
  );

  Widget _row(SRColors c, IconData icon, String label, VoidCallback onTap) =>
      GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 13),
          child: Row(
            children: [
              Icon(icon, size: 18, color: c.muted),
              const SizedBox(width: 12),
              Expanded(
                child: Text(
                  label,
                  style: const TextStyle(
                    fontSize: 13.5,
                    fontWeight: FontWeight.w500,
                  ),
                ),
              ),
              Icon(Icons.chevron_right, size: 17, color: c.faint),
            ],
          ),
        ),
      );
}

// ═════════════════════════ Forms ═════════════════════════

/// Where a form stands for THIS family.
///
/// Named `ParentFormState` rather than `FormState`, which is Flutter's own.
/// The four cases mirror the portal's (`parent/forms/page.tsx`), and the
/// fourth is the one that matters: a form that shut with no answer in it is
/// not the same news as one that shut after you answered.
enum ParentFormState { open, pending, submitted, missed }

/// One block of a form, as this screen draws it.
///
/// ── Why it carries [extra] ───────────────────────────────────────────────
/// `kind` used to be a three-value enum — yes/no, choice, text — and
/// everything the web builder can emit that was not one of those collapsed
/// into a free text box: a `file` question drew a text box and no picker, a
/// `dropdown` drew a text box with the school's option list never shown, a
/// `multi_choice` drew single-select radios so a parent asked to tick every
/// allergy could pick exactly one, and `rating`, `number`, `date` and
/// `section` were all text with no validation. It is `FormQKindWire` now,
/// which is the eleven values the CHECK constraint on
/// `parent_form_questions.kind` admits, and the renderer has a control for
/// each.
///
/// [extra] is the other half: `settings` (a rating's scale, a number's range,
/// a file question's ceiling) and `show_when_*` (whether this question is on
/// screen at all). Neither was read, so a hidden REQUIRED question made the
/// form unsendable from the phone — see `missingFormAnswers`.
class FormQuestion implements FormAskable {
  const FormQuestion({
    required this.id,
    required this.ask,
    required this.kind,
    this.options = const <String>[],
    this.hint,
    this.mustAnswer = true,
    this.extra = FormQuestionExtra.none,
  });

  @override
  final String id;
  final String ask;
  @override
  final FormQKindWire kind;
  final List<String> options;
  final String? hint;
  final bool mustAnswer;
  @override
  final FormQuestionExtra extra;

  @override
  String get label => ask;
  @override
  bool get required_ => mustAnswer;

  /// The choices this one offers. Yes/No has none of its own — it stores the
  /// WORD so the school's export reads as English, which is why the two words
  /// are a constant rather than an options list every builder has to type.
  List<String> get choices => kind == FormQKindWire.yesNo ? formYesNo : options;
}

/// A question sheet the school sent home.
class ParentForm {
  const ParentForm({
    required this.id,
    required this.title,
    required this.audience,
    required this.body,
    required this.questions,
    this.opensOnLabel,
    this.closesOnLabel,
    this.daysLeft,
    this.closed = false,
    this.pending = false,
    this.answeredOn,
    this.allowEdit = true,
    this.saved = const <String, FormAnswer>{},
  });

  final String id, title, audience, body;
  final List<FormQuestion> questions;
  final String? opensOnLabel, closesOnLabel;

  /// Days from the demo's today (Friday 23 October) to the closing date.
  final int? daysLeft;
  final bool closed, pending;

  /// Set on a form that was already answered before this session began.
  final String? answeredOn;

  /// `parent_forms.allow_edit` — whether a family may revise an answer it has
  /// already sent. "Change my answer" is offered on that and not on a guess:
  /// a school collecting something that must not move after signature turns
  /// it off, and the web's filler keeps the fields dead when it is off.
  final bool allowEdit;

  /// What is already on file for this child, typed, straight out of
  /// `parent_form_answers`.
  ///
  /// This is the fix for a form that opened EMPTY on the phone after being
  /// answered in the browser: the screen seeded its draft from an in-memory
  /// Dart map and never looked at the answers the data layer had just read,
  /// so a parent saw twenty blank fields and reasonably concluded their reply
  /// had been lost. Empty in the showroom, which has no response row.
  final Map<String, FormAnswer> saved;
}

/// The forms this child was actually sent, live.
///
/// `parent_form_recipients` is the audience FROZEN at publish, which is why it
/// is the list and `parent_forms` is only the detail: a form sent to LKG in
/// September is still that child's form in November, whatever class they sit
/// in now.
///
/// Answers used to go into `AppState.formResponses` — a Dart map. The staff
/// side of Forms has been live for a while, so the school published real forms
/// and saw no replies to them.
final liveForms = ValueNotifier<List<ParentForm>>(const []);
final liveFormsLoaded = ValueNotifier<bool>(false);
String? liveFormsError;

/// fixture id → the live form behind it, for the detail screen's write.
final liveFormRows = <String, PortalForm>{};

/// The child [liveForms] and [liveFormRows] were read for.
///
/// Nothing used to say. The app bar's child band is drawn on this screen — it
/// is on every `SRScaffold` — so a tap on the sibling changed `_app.child`
/// and left the list standing: the header said one name, the forms belonged
/// to the other, and "Send my answer" then wrote the NEW child's id against
/// the OLD child's response row. The web cannot have that bug, because every
/// page is re-rendered from the cookie after `selectChild`. This is how the
/// screen notices, and how the write refuses when it has not caught up yet.
String? liveFormsFor;

Future<void> loadParentForms() async {
  final app = AppState.I;
  if (app.isShowroom) return;

  // Captured once. Everything below is checked against it, because two awaits
  // is plenty of time for the band to switch child under us — and a list
  // stamped with the wrong child is exactly the bug this guard exists for.
  final childId = app.child.id;

  final r = await Portal.forms(childId);
  if (app.child.id != childId) return;
  liveFormsError = r.error;
  final rows = r.value ?? const <PortalForm>[];
  liveFormRows
    ..clear()
    ..addEntries(rows.map((f) => MapEntry(f.id, f)));

  // The two columns `Portal.forms` does not select, plus the answers already
  // on file in the five typed columns. Batched over every form at once, so
  // this costs two queries however many forms the family holds.
  final extras = await ParentForms.extras(
    formIds: [for (final f in rows) f.id],
    responseIds: [for (final f in rows) ?f.responseId],
  );
  if (app.child.id != childId) return;

  /*
   * The SCHOOL's date, not the handset's.
   *
   * This was `DateTime.now()`, so the "closes in N days" chip was counted
   * from whatever zone the phone is in. The authority is Asia/Kolkata on both
   * of the other two surfaces — `parent_form_is_open()` is
   * `(now() at time zone 'Asia/Kolkata')::date` (0308) and the web's list
   * mirrors it with `toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })`
   * — and the families this product serves are often abroad. East of IST the
   * phone counted a day fewer than the browser on the boundary day; west of
   * it, a day more.
   *
   * `PortalForm.pending` and `PortalForm.closed` still compare against the
   * device clock inside `portal_data.dart`, so the OPEN/CLOSED decision can
   * still differ from the database's by a day on that boundary. Fixing that
   * belongs in the same place as those two getters.
   */
  final today = Register.schoolToday;
  liveForms.value = [
    for (final f in rows)
      ParentForm(
        id: f.id,
        title: f.title,
        audience: 'Sent to your family',
        body: f.description,
        opensOnLabel: f.opensLabel,
        closesOnLabel: f.closesLabel,
        daysLeft: f.closesOn == null
            ? null
            : DateTime(
                f.closesOn!.year,
                f.closesOn!.month,
                f.closesOn!.day,
              ).difference(today).inDays,
        closed: f.closed,
        pending: f.pending,
        answeredOn: f.submittedAt == null ? null : dayMon(f.submittedAt),
        allowEdit: f.allowEdit,
        saved: f.responseId == null
            ? const <String, FormAnswer>{}
            : (extras.answers[f.responseId] ?? const <String, FormAnswer>{}),
        questions: [
          for (final q in f.questions)
            FormQuestion(
              id: q.id,
              ask: q.label,
              kind: FormQKindWire.of(q.kind),
              options: q.options,
              hint: q.help.isEmpty ? null : q.help,
              mustAnswer: q.required_,
              extra: extras.questions[q.id] ?? FormQuestionExtra.none,
            ),
        ],
      ),
  ];
  liveFormsFor = childId;
  liveFormsLoaded.value = true;
}

const _forms = <ParentForm>[
  ParentForm(
    id: 'annual-day',
    title: 'Annual Day audition — consent',
    audience: 'Classes IV–VII',
    body:
        'Auditions run Monday to Wednesday next week during the games period. '
        'A signed consent is needed before a child may audition.',
    closesOnLabel: 'Friday 31 October',
    daysLeft: 8,
    questions: [
      FormQuestion(
        id: 'take-part',
        ask: 'May Aarav take part in the Annual Day stage auditions?',
        kind: FormQKindWire.yesNo,
      ),
      FormQuestion(
        id: 'trying-for',
        ask: 'Which would he like to try for?',
        kind: FormQKindWire.singleChoice,
        options: ['Dance', 'The play', 'Choir', 'Not sure yet'],
        mustAnswer: false,
      ),
      FormQuestion(
        id: 'note',
        ask: 'Anything the teachers should know?',
        kind: FormQKindWire.longText,
        hint: 'Allergies, timings, anything else — optional.',
        mustAnswer: false,
      ),
    ],
  ),
  ParentForm(
    id: 'zoo-trip',
    title: 'Zoo trip — permission & lunch',
    audience: 'Class V',
    body:
        'Class V visits the Coimbatore zoo on 7 November. The ₹150 charge is '
        'added to the next instalment.',
    closesOnLabel: 'Monday 3 November',
    daysLeft: 11,
    questions: [
      FormQuestion(
        id: 'joins',
        ask: 'Does Aarav join the trip on 7 November?',
        kind: FormQKindWire.yesNo,
      ),
      FormQuestion(
        id: 'lunch',
        ask: 'Lunch on the day',
        kind: FormQKindWire.singleChoice,
        options: ['School lunch (₹60)', 'He will carry his own'],
      ),
      FormQuestion(
        id: 'reach',
        ask: 'A number we can reach you on that day',
        kind: FormQKindWire.shortText,
        hint: 'Used only on the day of the trip.',
        mustAnswer: false,
      ),
    ],
  ),
  ParentForm(
    id: 'photo-consent',
    title: 'Photographs on the school website',
    audience: 'Whole school',
    body:
        'The school would like to use classroom and event photographs on its '
        'website and prospectus. Consent may be withdrawn at any time.',
    questions: [
      FormQuestion(
        id: 'consent',
        ask: "May the school use photographs that include Aarav?",
        kind: FormQKindWire.yesNo,
      ),
      FormQuestion(
        id: 'where',
        ask: 'Where may they be used?',
        kind: FormQKindWire.singleChoice,
        options: [
          'Anywhere the school publishes',
          'Printed material only',
          'Inside the school only',
        ],
        mustAnswer: false,
      ),
    ],
  ),
  ParentForm(
    id: 'health-update',
    title: 'Health card — yearly update',
    audience: 'Class V',
    body:
        'The school updates each health card once a year. The form opens after '
        'the Diwali break.',
    opensOnLabel: 'Monday 3 November',
    pending: true,
    questions: [
      FormQuestion(
        id: 'changes',
        ask: 'Has anything changed since last year?',
        kind: FormQKindWire.yesNo,
      ),
    ],
  ),
  ParentForm(
    id: 'sports-day',
    title: 'Sports Day — house preference',
    audience: 'Classes I–VII',
    body:
        'Children were asked which house event they would like to enter at '
        'the November Sports Day.',
    closesOnLabel: '16 October',
    closed: true,
    questions: [
      FormQuestion(
        id: 'event',
        ask: 'Which event would he like to enter?',
        kind: FormQKindWire.shortText,
      ),
    ],
  ),
  ParentForm(
    id: 'transport-optin',
    title: 'Transport opt-in',
    audience: 'Class V',
    body: 'The yearly bus opt-in, taken at the start of the session.',
    closesOnLabel: '10 June',
    closed: true,
    answeredOn: '2 June',
    questions: [
      FormQuestion(
        id: 'bus',
        ask: 'Will Aarav use the school bus this year?',
        kind: FormQKindWire.yesNo,
      ),
      FormQuestion(
        id: 'stop',
        ask: 'Which stop?',
        kind: FormQKindWire.shortText,
      ),
    ],
  ),
];

class FormsScreen extends StatefulWidget {
  const FormsScreen({super.key});
  @override
  State<FormsScreen> createState() => _FormsScreenState();
}

class _FormsScreenState extends State<FormsScreen> {
  String _lens = 'all';

  /// The search box above the chips. Matches a form's title and its
  /// description, on the forms already read — no round trip per keystroke.
  final _search = TextEditingController();

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  bool _matches(ParentForm f) {
    final needle = _search.text.trim().toLowerCase();
    return needle.isEmpty ||
        f.title.toLowerCase().contains(needle) ||
        f.body.toLowerCase().contains(needle);
  }

  /// The child the list on screen was read for.
  ///
  /// The loader used to fire from `initState` only, and the app bar's child
  /// band is drawn on this screen — so tapping the sibling changed the header
  /// and left the forms alone. Fees (`_loadedFor`), Transport and Leave all
  /// compare the id in `build`; this now does the same.
  String? _loadedFor;
  bool _loading = false;

  @override
  void initState() {
    super.initState();
    _search.addListener(() => setState(() {}));
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  Future<void> _load({bool force = false}) async {
    if (_app.isShowroom) return;
    final id = _app.child.id;
    if (id == null) return;
    if (!force && _loadedFor == id) return;
    _loadedFor = id;
    if (mounted) setState(() => _loading = true);
    await loadParentForms();
    if (mounted) setState(() => _loading = false);
  }

  /// The forms this screen is drawing: live under a real session, the fixture
  /// in the showroom, never the fixture under a real session.
  ///
  /// Empty while the globals still hold the SIBLING's forms — `liveFormsFor`
  /// is the stamp. A list left over from the other child is the kind of wrong
  /// that looks right, and the one a tap would answer into the wrong row.
  List<ParentForm> get _list {
    if (_app.isShowroom) return _forms;
    if (liveFormsFor != _app.child.id) return const [];
    return liveForms.value;
  }

  /// Whether the screen is between children, or reading for the first time.
  bool get _reading =>
      !_app.isShowroom &&
      (_loading || (_app.child.id != null && liveFormsFor != _app.child.id));

  ParentFormState _stateOf(ParentForm f) {
    if (f.answeredOn != null || _app.formSubmitted.containsKey(f.id)) {
      return ParentFormState.submitted;
    }
    if (f.pending) return ParentFormState.pending;
    if (f.closed) return ParentFormState.missed;
    return ParentFormState.open;
  }

  /// The one line under a form's title.
  ///
  /// "This form is closed" was printed over two facts that are not the same
  /// news — answered-then-shut, and shut-with-nothing-in-it. The last case is
  /// said in the PASSIVE on purpose: a school can close a form early, so a
  /// missing answer is not proof a family ignored it.
  String _statusLine(ParentForm f, ParentFormState st) => switch (st) {
    ParentFormState.submitted =>
      'You answered this on ${_app.formSubmitted[f.id] ?? f.answeredOn}.',
    ParentFormState.pending => 'You can answer this from ${f.opensOnLabel}.',
    ParentFormState.open =>
      f.closesOnLabel == null
          ? 'There is no last date for this one.'
          : 'Please answer by ${f.closesOnLabel}.',
    ParentFormState.missed =>
      f.closesOnLabel == null
          ? 'The school is no longer collecting answers to this.'
          : 'The school stopped collecting answers on ${f.closesOnLabel}.',
  };

  ({String label, Tone tone}) _badge(ParentFormState st) => switch (st) {
    ParentFormState.open => (label: 'Reply needed', tone: Tone.warning),
    ParentFormState.pending => (label: 'Opens later', tone: Tone.info),
    ParentFormState.submitted => (label: 'Answered', tone: Tone.success),
    ParentFormState.missed => (label: 'Closed', tone: Tone.neutral),
  };

  bool _inLens(ParentForm f, String lens) => switch (lens) {
    'all' => true,
    // Without the "Opens later" chip a form not open yet is still owed, so
    // it sits under To answer, as on the web (`forms-browser.tsx`).
    'open' =>
      _stateOf(f) == ParentFormState.open ||
          (!appOnlyExtras && _stateOf(f) == ParentFormState.pending),
    'done' => _stateOf(f) == ParentFormState.submitted,
    'later' => _stateOf(f) == ParentFormState.pending,
    _ => _stateOf(f) == ParentFormState.missed,
  };

  /// How much of a form is filled in but not yet sent.
  ///
  /// From the answers actually ON FILE for a live session — a draft is a real
  /// `parent_form_responses` row now, not a Dart map that died with the
  /// process. `section` blocks are excluded: a titled break is not a question
  /// and counting it made every form read as permanently unfinished.
  (int, int) _progress(ParentForm f) {
    final asked = [
      for (final q in f.questions)
        if (q.kind.answerable) q,
    ];
    if (_app.isShowroom) {
      final answers = _app.formResponses[f.id] ?? const <String, String>{};
      final done = asked
          .where((q) => (answers[q.id] ?? '').trim().isNotEmpty)
          .length;
      return (done, asked.length);
    }
    final done = asked
        .where(
          (q) => (f.saved[q.id] ?? FormAnswer.empty).answersQuestion(q.kind),
        )
        .length;
    return (done, asked.length);
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) {
        // The chip can switch child under us; the list follows.
        if (!_app.isShowroom &&
            _app.child.id != null &&
            _loadedFor != _app.child.id) {
          WidgetsBinding.instance.addPostFrameCallback((_) => _load());
        }

        final searched = [
          for (final f in _list)
            if (_matches(f)) f,
        ];
        final shown = [
          for (final f in searched)
            if (_inLens(f, _lens)) f,
        ];
        final toAnswer = _list
            .where((f) => _stateOf(f) == ParentFormState.open)
            .length;
        final answered = _list
            .where((f) => _stateOf(f) == ParentFormState.submitted)
            .length;
        final shut = _list
            .where((f) => _stateOf(f) == ParentFormState.missed)
            .length;

        return SRScaffold(
          header: const PageHead(
            title: 'Forms',
            sub: 'Questions the school has asked you',
            glyph: 'forms',
          ),
          dock: parentDock,
          children: [
            // No figure row on the web's Forms page: each card says its own
            // state. App-only; see `web_parity.dart`.
            if (appOnlyExtras) ...[
            SRCard(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 13),
              child: Row(
                children: [
                  _figure(c, 'TO ANSWER', '$toAnswer', Tone.warning, 'open'),
                  _vr(c),
                  _figure(c, 'ANSWERED', '$answered', Tone.success, 'done'),
                  _vr(c),
                  _figure(c, 'CLOSED', '$shut', Tone.neutral, 'shut'),
                ],
              ),
            ),
            const SizedBox(height: 12),
            ],

            // Only once there are enough forms to need it.
            if (_list.length > 3) ...[
              TicketSearchField(controller: _search, hint: 'Search forms'),
              const SizedBox(height: 10),
            ],

            SizedBox(
              height: 32,
              child: ListView.separated(
                scrollDirection: Axis.horizontal,
                padding: EdgeInsets.zero,
                // The web's tabs are All, To answer, Answered and Closed;
                // "Opens later" is app-only (`web_parity.dart`).
                itemCount: appOnlyExtras ? 5 : 4,
                separatorBuilder: (_, _) => const SizedBox(width: 7),
                itemBuilder: (_, i) {
                  final (key, label) = switch (appOnlyExtras || i < 3 ? i : i + 1) {
                    0 => ('all', 'Everything'),
                    1 => ('open', 'To answer'),
                    2 => ('done', 'Answered'),
                    3 => ('later', 'Opens later'),
                    _ => ('shut', 'Closed'),
                  };
                  return _chip(
                    c,
                    key,
                    label,
                    searched.where((f) => _inLens(f, key)).length,
                  );
                },
              ),
            ),
            const SizedBox(height: 14),

            // A read in flight is not an absence. Without this the screen
            // said "Nothing is waiting on you" over a list it had not got
            // yet — and said it again for a second after every child switch.
            if (_reading)
              SRCard(
                padding: const EdgeInsets.symmetric(
                  horizontal: 18,
                  vertical: 26,
                ),
                child: Center(
                  child: Text(
                    'Reading ${_app.child.first}’s forms…',
                    style: TextStyle(fontSize: 12.5, color: c.faint),
                  ),
                ),
              )
            else if (liveFormsError != null && _list.isEmpty)
              SRCard(
                padding: const EdgeInsets.symmetric(
                  horizontal: 18,
                  vertical: 26,
                ),
                child: Center(
                  child: Text(
                    liveFormsError!,
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 12.5, color: c.muted),
                  ),
                ),
              )
            else if (shown.isEmpty)
              SRCard(
                padding: const EdgeInsets.symmetric(
                  horizontal: 18,
                  vertical: 26,
                ),
                child: Column(
                  children: [
                    Icon(Icons.task_alt, size: 30, color: c.faint),
                    const SizedBox(height: 10),
                    Text(
                      _search.text.trim().isNotEmpty
                          ? 'Nothing matches “${_search.text.trim()}”'
                          : _lens == 'open'
                          ? 'Nothing is waiting on you'
                          : 'Nothing here',
                      style: const TextStyle(
                        fontSize: 14.5,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      _lens == 'open'
                          ? 'Every form the school has open has your answer in it.'
                          : 'No form of the school’s is in this state.',
                      textAlign: TextAlign.center,
                      style: TextStyle(fontSize: 12.5, color: c.muted),
                    ),
                    const SizedBox(height: 14),
                    BrandButton(
                      'Show every form',
                      ghost: true,
                      onTap: () {
                        _search.clear();
                        setState(() => _lens = 'all');
                      },
                    ),
                  ],
                ),
              )
            else
              for (final f in shown) ...[
                _formCard(c, f),
                const SizedBox(height: 12),
              ],
          ],
        );
      },
    );
  }

  // ── pieces ──

  Widget _vr(SRColors c) => Container(width: 1, height: 38, color: c.hairline);

  Widget _figure(
    SRColors c,
    String label,
    String value,
    Tone tone,
    String lens,
  ) {
    final on = _lens == lens;
    return Expanded(
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () => setState(() => _lens = on ? 'all' : lens),
        child: Column(
          children: [
            Text(
              label,
              style: TextStyle(
                fontSize: 9.5,
                fontWeight: FontWeight.w600,
                letterSpacing: 0.7,
                color: c.faint,
              ),
            ),
            const SizedBox(height: 3),
            Text(
              value,
              style: TextStyle(
                fontSize: 21,
                fontWeight: FontWeight.w700,
                height: 1.1,
                color: c.tone[tone],
              ),
            ),
            const SizedBox(height: 3),
            AnimatedContainer(
              duration: const Duration(milliseconds: 160),
              height: 2.5,
              width: on ? 22 : 0,
              decoration: BoxDecoration(
                color: c.tone[tone],
                borderRadius: BorderRadius.circular(99),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _chip(SRColors c, String key, String label, int count) {
    final on = _lens == key;
    return GestureDetector(
      onTap: () => setState(() => _lens = key),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 140),
        curve: Curves.easeOut,
        padding: const EdgeInsets.symmetric(horizontal: 12),
        alignment: Alignment.center,
        decoration: BoxDecoration(
          gradient: on
              ? LinearGradient(colors: [c.brandSolid, c.brandSolid2])
              : null,
          color: on ? null : c.card,
          borderRadius: BorderRadius.circular(999),
          border: Border.all(color: on ? Colors.transparent : c.hairline),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              label,
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w600,
                color: on ? Colors.white : c.muted,
              ),
            ),
            if (count > 0) ...[
              const SizedBox(width: 6),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                decoration: BoxDecoration(
                  color: on
                      ? Colors.white.withValues(alpha: 0.22)
                      : c.toneBg[Tone.neutral],
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Text(
                  '$count',
                  style: TextStyle(
                    fontSize: 10,
                    fontWeight: FontWeight.w700,
                    color: on ? Colors.white : c.faint,
                  ),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }

  Widget _formCard(SRColors c, ParentForm f) {
    final st = _stateOf(f);
    final badge = _badge(st);
    final (done, total) = _progress(f);
    // `total` counts the ASKED blocks. A `section` is a titled break, so a
    // form with two questions under one heading used to call itself three.
    final drafting = st == ParentFormState.open && done > 0;

    return SRCard(
      accent: st == ParentFormState.open ? c.tone[Tone.warning] : null,
      onTap: () => Navigator.of(
        context,
      ).push(MaterialPageRoute(builder: (_) => ParentFormScreen(form: f))),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Text(
                  f.title,
                  style: const TextStyle(
                    fontSize: 14.5,
                    height: 1.3,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Pill(
                badge.label,
                tone: badge.tone,
                dot: st == ParentFormState.open,
              ),
            ],
          ),
          const SizedBox(height: 4),
          Text(
            '${f.audience} · $total question${total == 1 ? '' : 's'}',
            style: TextStyle(fontSize: 11.5, color: c.faint),
          ),
          const SizedBox(height: 8),
          Text(
            _statusLine(f, st),
            style: TextStyle(
              fontSize: 12.5,
              height: 1.45,
              fontWeight: FontWeight.w500,
              color: st == ParentFormState.open ? c.ink : c.muted,
            ),
          ),
          const SizedBox(height: 4),
          Text(
            f.body,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted),
          ),
          const SizedBox(height: 11),
          Row(
            children: [
              if (st == ParentFormState.open && f.daysLeft != null)
                _dueChip(c, f.daysLeft!),
              if (drafting) ...[
                if (f.daysLeft != null) const SizedBox(width: 7),
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 9,
                    vertical: 4,
                  ),
                  decoration: BoxDecoration(
                    color: c.toneBg[Tone.info],
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Text(
                    'Draft · $done of $total',
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w600,
                      color: c.tone[Tone.info],
                    ),
                  ),
                ),
              ],
              const Spacer(),
              Text(
                st == ParentFormState.open
                    ? (drafting ? 'Finish' : 'Answer')
                    : 'Open',
                style: TextStyle(
                  fontSize: 12.5,
                  fontWeight: FontWeight.w600,
                  color: c.brandInk,
                ),
              ),
              Icon(Icons.chevron_right, size: 17, color: c.brandInk),
            ],
          ),
        ],
      ),
    );
  }

  /// How close the last date is, which "closes Fri 31 Oct" never said.
  Widget _dueChip(SRColors c, int days) {
    final (label, tone) = switch (days) {
      <= 0 => ('Closes today', Tone.destructive),
      1 => ('Closes tomorrow', Tone.destructive),
      <= 3 => ('Closes in $days days', Tone.warning),
      _ => ('$days days left', Tone.neutral),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
      decoration: BoxDecoration(
        color: c.toneBg[tone],
        borderRadius: BorderRadius.circular(999),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(Icons.schedule, size: 12, color: c.tone[tone]),
          const SizedBox(width: 5),
          Text(
            label,
            style: TextStyle(
              fontSize: 11,
              fontWeight: FontWeight.w600,
              color: c.tone[tone],
            ),
          ),
        ],
      ),
    );
  }
}

/// A form, opened — where it is actually answered.
///
/// The list used to carry the whole thing: one sentence and a Yes/No pair per
/// card. That is why the zoo trip asked two questions in one breath and took
/// a single answer — "Yes" could not say anything about the lunch.
class ParentFormScreen extends StatefulWidget {
  const ParentFormScreen({super.key, required this.form});
  final ParentForm form;

  @override
  State<ParentFormScreen> createState() => _ParentFormScreenState();
}

class _ParentFormScreenState extends State<ParentFormScreen> {
  /// Controllers for the three kinds that are TYPED into — a line, a
  /// paragraph and a number. A date, a rating, a choice and a file are all
  /// chosen, so they hold no text.
  final _text = <String, TextEditingController>{};

  /// What the family has entered, one typed answer per question.
  ///
  /// Seeded from the answers ALREADY ON FILE — `widget.form.saved`, read out
  /// of `parent_form_answers` — rather than from `AppState.formResponses`,
  /// which is an in-memory Dart map. A parent who answered on the browser
  /// used to open the same form on the phone and find every field empty,
  /// which reads as the answer having been lost.
  late final Map<String, FormAnswer> _draft = {
    ...widget.form.saved,
    if (_app.isShowroom) ..._showroomDraft,
  };

  /// The showroom's own half-filled forms, which are text and nothing else.
  Map<String, FormAnswer> get _showroomDraft => {
    for (final e
        in (_app.formResponses[widget.form.id] ?? const <String, String>{})
            .entries)
      e.key: FormAnswer(text: e.value),
  };

  /// The answer sheet, once there is one. An upload needs it before any
  /// answer row exists, which is why the data layer hands it back.
  String? _responseId;

  bool _sendingAnswer = false;
  bool _savingDraft = false;

  /// The question whose file is in flight, so one card shows progress rather
  /// than the whole page.
  String? _uploading;

  /// The server's own refusal, kept on screen rather than flashed in a toast
  /// — the same treatment the Leave form gives it.
  String? _refusal;

  /// Set when the family taps "Change my answer".
  ///
  /// It used to be `_app.reopenForm(id)`, which removed the form from
  /// `formSubmitted` — and `_submitted` also read `widget.form.answeredOn`,
  /// which is non-null for every form that has actually been sent. So the
  /// flag could never go false, the fields stayed disabled, and the button
  /// did nothing at all. The amend belongs to the screen holding the fields.
  bool _amending = false;

  @override
  void initState() {
    super.initState();
    _responseId = liveFormRows[widget.form.id]?.responseId;
    for (final q in widget.form.questions) {
      if (_typed.contains(q.kind)) {
        _text[q.id] = TextEditingController(text: _typedInitial(q));
      }
    }
  }

  /// The kinds whose control is a text field.
  static const _typed = {
    FormQKindWire.shortText,
    FormQKindWire.longText,
    FormQKindWire.number,
  };

  String _typedInitial(FormQuestion q) {
    final a = _draft[q.id];
    if (a == null) return '';
    if (q.kind == FormQKindWire.number) {
      final n = a.number;
      return n == null ? '' : (n == n.roundToDouble() ? '${n.round()}' : '$n');
    }
    return a.text ?? '';
  }

  @override
  void dispose() {
    for (final t in _text.values) {
      t.dispose();
    }
    super.dispose();
  }

  /* ----------------------------- the state ----------------------------- */

  PortalForm? get _live =>
      _app.isShowroom ? null : liveFormRows[widget.form.id];

  bool get _submitted =>
      !_amending &&
      (widget.form.answeredOn != null ||
          _app.formSubmitted.containsKey(widget.form.id));

  /// Whether the school would still take a change — `allow_edit` and the form
  /// still open, which is exactly the web filler's gate.
  bool get _amendable => widget.form.allowEdit && !widget.form.closed;

  /// A year the family has left is readable and not writable, which is the
  /// portal's rule everywhere. The app enforced it on the Leave screen only,
  /// so an answer filed after a year switch went against a `students` row the
  /// child had been promoted out of — and the app said "Sent".
  String? get _yearRefusal => _app.isShowroom
      ? null
      : ParentForms.readOnlyYearRefusal('answer this form');

  /// The `edit` half of `parent_forms` — see [parentWriteRefusal]. The web
  /// draws its filler's controls on
  /// `canSubmit={sessionCan(session, 'parent_forms', 'edit') && …}`; the phone
  /// drew "Send my answer" for everybody and let the database do the refusing
  /// after the form had been filled in.
  String? get _grantRefusal =>
      parentWriteRefusal('parent_forms', 'answering forms');

  bool get _readOnly =>
      _submitted ||
      widget.form.pending ||
      widget.form.closed ||
      _yearRefusal != null ||
      _grantRefusal != null;

  List<FormQuestion> get _questions => widget.form.questions;

  /// Which questions are on screen right now.
  ///
  /// Recomputed on every build, as the web filler does, because answering the
  /// controlling question is what reveals or hides the ones below it.
  Set<String> get _visible => visibleFormQuestions([
    for (final q in _questions)
      FormCondition(
        id: q.id,
        controllerId: q.extra.showWhenQuestionId,
        wanted: q.extra.showWhenValues,
      ),
  ], _draft);

  /// What is still owed before this can go. Never a hidden question.
  List<FormAskable> get _missing => missingFormAnswers(_questions, _draft);

  bool get _complete => _missing.isEmpty;

  FormAnswer _answer(String id) => _draft[id] ?? FormAnswer.empty;

  /// Replace this question's answer.
  ///
  /// Each kind owns exactly ONE of the five typed columns, so the answer is
  /// REPLACED rather than merged — that is what lets a rating be un-picked
  /// and a date cleared, which a `copyWith` of optional fields cannot express.
  /// The files are carried over because they are written by their own action.
  void _put(
    FormQuestion q, {
    String? text,
    num? number,
    String? date,
    List<String>? options,
  }) => setState(() {
    _draft[q.id] = FormAnswer(
      text: text,
      number: number,
      date: date,
      options: options ?? const <String>[],
      files: _answer(q.id).files,
    );
    _refusal = null;
  });

  void _putFiles(FormQuestion q, List<FormUpload> files) => setState(() {
    _draft[q.id] = FormAnswer(files: files);
    _refusal = null;
  });

  void _toast(String s) =>
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s)));

  /* ------------------------------ the writes ----------------------------- */

  /// The child this screen's form list was read for must still be the child
  /// the app bar is showing.
  ///
  /// The band is drawn on the Forms screen and can switch child under it; the
  /// list is a file-level notifier that used not to be keyed on anybody. The
  /// write then read the CURRENT child and filed the elder's consent form
  /// into the younger child's response row. The web re-asserts the same thing
  /// with `.eq('student_id', child.id)` for the same reason.
  String? _writableChild() {
    final studentId = _app.child.id;
    if (studentId == null) return null;
    if (liveFormsFor != studentId) return null;
    return studentId;
  }

  Future<void> _saveDraft() async {
    final f = widget.form;

    if (_app.isShowroom) {
      for (final e in _draft.entries) {
        _app.saveFormAnswer(f.id, e.key, e.value.comparable.join(', '));
      }
      _toast('Demo data — nothing has gone to a school');
      Navigator.of(context).pop();
      return;
    }

    final live = _live;
    final studentId = _writableChild();
    if (live == null || studentId == null) {
      _toast(
        'This form could not be matched to your child — please reopen it.',
      );
      return;
    }

    setState(() {
      _savingDraft = true;
      _refusal = null;
    });
    final r = await ParentForms.save(
      form: live,
      studentId: studentId,
      answers: _draft,
      questions: _questions,
      submit: false,
      responseId: _responseId,
    );
    if (!mounted) return;
    setState(() {
      _savingDraft = false;
      _responseId = r.responseId ?? _responseId;
      _refusal = r.error;
    });
    if (r.error != null) return;

    // A real draft row, which the office's worklist shows as "Started, not
    // sent". This used to write a Dart map and say "Saved — nothing has gone
    // to the school yet", which was true in the worst way: twenty answers
    // died the moment Android reclaimed the process, and nobody at the school
    // knew the family had begun.
    _toast('Saved — the school sees this as started, not sent');
    await loadParentForms();
    if (mounted) Navigator.of(context).pop();
  }

  /// Send the answer to the school — for real, and in the right columns.
  ///
  /// This used to call `Portal.submitForm`, which took a `Map<String, String>`
  /// and wrote every answer into `answer_text` — so a number, a rating, a
  /// date, a tick list and a file all reached the office blank or in a column
  /// its exporter does not read. The showroom keeps the in-memory path,
  /// because there is no school to answer and no response row to open.
  Future<void> _sendAnswer() async {
    final f = widget.form;

    if (_app.isShowroom) {
      for (final e in _draft.entries) {
        _app.saveFormAnswer(f.id, e.key, e.value.comparable.join(', '));
      }
      _app.submitForm(f.id, f.title, 'today');
      _toast('Demo data — nothing was sent');
      Navigator.of(context).pop();
      return;
    }

    final live = _live;
    final studentId = _writableChild();
    if (live == null || studentId == null) {
      _toast(
        'This form could not be matched to your child — please reopen it.',
      );
      return;
    }

    setState(() {
      _sendingAnswer = true;
      _refusal = null;
    });
    final r = await ParentForms.save(
      form: live,
      studentId: studentId,
      answers: _draft,
      questions: _questions,
      submit: true,
      responseId: _responseId,
    );
    if (!mounted) return;
    setState(() {
      _sendingAnswer = false;
      _responseId = r.responseId ?? _responseId;
      _refusal = r.error;
    });
    if (r.error != null) return;

    // Keep the local copy so the list reads "Answered" before the re-read
    // lands; see `optimistic-list-survives-refresh`.
    _app.submitForm(f.id, f.title, 'today');
    _toast('Sent — the office has your answer');
    await loadParentForms();
    if (mounted) Navigator.of(context).pop();
  }

  /// Attach a file to a `file` question.
  ///
  /// Uploaded the moment it is chosen rather than held for the Send, which is
  /// the web's order too: a parent's first act on a form asking for a medical
  /// certificate is to go and photograph it, and bytes waiting in RAM for a
  /// button are bytes Android may reclaim first.
  Future<void> _attach(FormQuestion q) async {
    final live = _live;
    final studentId = _writableChild();
    if (live == null || studentId == null) {
      _toast(
        _app.isShowroom
            ? 'Sign in to send a file to your school.'
            : 'This form could not be matched to your child — please reopen it.',
      );
      return;
    }

    // The question's own types, or anything at all when the school chose none.
    final accept = q.extra.settings.accept;
    List<PlatformFile> picked;
    try {
      picked = await FilePicker.pickFiles(
        type: accept.isEmpty ? FileType.any : FileType.custom,
        allowedExtensions: accept.isEmpty
            ? null
            : [for (final e in accept) e.replaceFirst('.', '')],
      );
    } catch (_) {
      if (mounted) _toast('Could not open the file picker.');
      return;
    }
    if (picked.isEmpty) return;
    final file = picked.first;
    final bytes = await file.readAsBytes();
    if (!mounted) return;

    setState(() {
      _uploading = q.id;
      _refusal = null;
    });
    final r = await ParentForms.attach(
      form: live,
      studentId: studentId,
      question: q,
      fileName: file.name,
      bytes: bytes,
      existing: _answer(q.id).files,
      responseId: _responseId,
    );
    if (!mounted) return;
    setState(() {
      _uploading = null;
      _responseId = r.responseId ?? _responseId;
      _refusal = r.error;
    });
    if (r.files != null) _putFiles(q, r.files!);
  }

  Future<void> _detach(FormQuestion q, FormUpload file) async {
    setState(() {
      _uploading = q.id;
      _refusal = null;
    });
    final r = await ParentForms.detach(
      responseId: _responseId,
      question: q,
      file: file,
      existing: _answer(q.id).files,
    );
    if (!mounted) return;
    setState(() {
      _uploading = null;
      _refusal = r.error;
    });
    if (r.files != null) _putFiles(q, r.files!);
  }

  Future<void> _openFile(FormUpload file) async {
    final url = await ParentForms.fileLink(file.path);
    if (!mounted) return;
    if (url == null) {
      _toast('Could not open ${file.name} just now.');
      return;
    }
    if (!await launchUrl(
      Uri.parse(url),
      mode: LaunchMode.externalApplication,
    )) {
      if (mounted) _toast('Nothing on this phone could open ${file.name}.');
    }
  }

  Future<void> _pickDate(FormQuestion q) async {
    final current = _answer(q.id).date;
    final now = DateTime.now();
    final initial = current == null ? now : (DateTime.tryParse(current) ?? now);
    final picked = await showDatePicker(
      context: context,
      initialDate: initial,
      // Wide on both sides: a form asks for a date of birth as readily as for
      // the day of a trip, and a picker that cannot reach either is worse
      // than a text box.
      firstDate: DateTime(now.year - 100),
      lastDate: DateTime(now.year + 10, 12, 31),
      helpText: q.ask,
    );
    if (picked == null) return;
    _put(
      q,
      date:
          '${picked.year.toString().padLeft(4, '0')}-'
          '${picked.month.toString().padLeft(2, '0')}-'
          '${picked.day.toString().padLeft(2, '0')}',
    );
  }

  /* ------------------------------- the page ------------------------------ */

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final f = widget.form;
    final visible = _visible;

    // Section headings are not questions and hidden ones are not asked, so
    // the numbering runs over what is actually on screen. A `section` drawn
    // as "3." with a text box under it was the old renderer's doing.
    var number = 0;
    final blocks = <Widget>[];
    for (final q in _questions) {
      if (!visible.contains(q.id)) continue;
      if (q.kind == FormQKindWire.section) {
        blocks
          ..add(_sectionBlock(c, q))
          ..add(const SizedBox(height: 11));
        continue;
      }
      number += 1;
      blocks
        ..add(_question(c, number, q))
        ..add(const SizedBox(height: 11));
    }

    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) => SRScaffold(
        header: PageHead(
          title: 'Form',
          sub: f.audience,
          glyph: 'admission',
          tone: _submitted ? Tone.success : Tone.brand,
        ),
        dock: parentDock,
        children: [
          SRCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  f.title,
                  style: const TextStyle(
                    fontSize: 19,
                    height: 1.25,
                    fontWeight: FontWeight.w700,
                    letterSpacing: -0.3,
                  ),
                ),
                const SizedBox(height: 10),
                Text(
                  f.body,
                  style: TextStyle(fontSize: 13, height: 1.6, color: c.muted),
                ),
                if (f.closesOnLabel != null || f.opensOnLabel != null) ...[
                  const SizedBox(height: 12),
                  Container(height: 1, color: c.hairline),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Icon(Icons.schedule, size: 15, color: c.faint),
                      const SizedBox(width: 7),
                      Expanded(
                        child: Text(
                          f.pending
                              ? 'Opens ${f.opensOnLabel}'
                              : 'Closes ${f.closesOnLabel}',
                          style: const TextStyle(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                    ],
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(height: 12),

          // The year the family is looking at, named. The web prints the same
          // sentence above every portal page.
          if (_yearRefusal != null) ...[
            SRCard(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Icon(Icons.history, size: 17, color: c.faint),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      _yearRefusal!,
                      style: TextStyle(
                        fontSize: 12.5,
                        height: 1.5,
                        color: c.muted,
                      ),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 12),
          ],

          // The grant, where the school has withheld it. Its own card rather
          // than a branch inside the one below, because "not open yet" and
          // "your school does not take answers through the app" are different
          // news and a reader must not have to guess which applies.
          if (_grantRefusal != null && !_submitted) ...[
            SRCard(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Icon(Icons.lock_outline, size: 17, color: c.faint),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      _grantRefusal!,
                      style: TextStyle(
                        fontSize: 12.5,
                        height: 1.5,
                        color: c.muted,
                      ),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 12),
          ],

          if (_readOnly &&
              !_submitted &&
              _yearRefusal == null &&
              _grantRefusal == null) ...[
            SRCard(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Icon(
                    f.pending ? Icons.lock_clock : Icons.lock_outline,
                    size: 17,
                    color: c.faint,
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      f.pending
                          ? 'This one is not open yet. It can be answered from '
                                '${f.opensOnLabel}.'
                          : 'The school is no longer collecting answers to this '
                                'one. Nothing from you went in.',
                      style: TextStyle(
                        fontSize: 12.5,
                        height: 1.5,
                        color: c.muted,
                      ),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 12),
          ],

          ...blocks,

          if (_refusal != null) ...[
            const SizedBox(height: 2),
            SRCard(
              accent: c.tone[Tone.destructive],
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Icon(
                    Icons.error_outline,
                    size: 16,
                    color: c.tone[Tone.destructive],
                  ),
                  const SizedBox(width: 9),
                  Expanded(
                    child: Text(
                      _refusal!,
                      style: TextStyle(
                        fontSize: 12.5,
                        height: 1.45,
                        color: c.ink,
                      ),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 12),
          ],

          const SizedBox(height: 2),
          if (!_readOnly) ...[
            Row(
              children: [
                Expanded(
                  child: BrandButton(
                    _savingDraft ? 'Saving…' : 'Save for later',
                    ghost: true,
                    onTap: _savingDraft || _sendingAnswer ? null : _saveDraft,
                  ),
                ),
                const SizedBox(width: 9),
                Expanded(
                  child: BrandButton(
                    _sendingAnswer ? 'Sending…' : 'Send my answer',
                    icon: Icons.send,
                    onTap: _complete && !_sendingAnswer && !_savingDraft
                        ? _sendAnswer
                        : null,
                  ),
                ),
              ],
            ),
            if (!_complete) ...[
              const SizedBox(height: 8),
              Text(
                // Names them, because "every question marked needed" over a
                // form whose needed question is hidden behind a condition is
                // a sentence with no way out of it.
                _missing.length == 1
                    ? '“${_missing.first.label}” still needs an answer.'
                    : '${_missing.length} questions marked “needed” are still '
                          'blank — the first is “${_missing.first.label}”.',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 11.5, height: 1.4, color: c.faint),
              ),
            ],
          ] else if (_submitted) ...[
            SRCard(
              accent: c.tone[Tone.success],
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Icon(
                        Icons.check_circle_outline,
                        size: 16,
                        color: c.tone[Tone.success],
                      ),
                      const SizedBox(width: 7),
                      Text(
                        'Answered on '
                        '${_app.formSubmitted[f.id] ?? f.answeredOn}',
                        style: TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w700,
                          color: c.tone[Tone.success],
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  Text(
                    f.closed
                        ? 'This form has since closed, so the answer above is final.'
                        : _amendable
                        ? 'You can change this until the form closes.'
                        : 'The school did not allow answers to be changed '
                              'once sent.',
                    style: TextStyle(
                      fontSize: 12.5,
                      height: 1.5,
                      color: c.muted,
                    ),
                  ),
                  if (_amendable && _yearRefusal == null) ...[
                    const SizedBox(height: 12),
                    BrandButton(
                      'Change my answer',
                      ghost: true,
                      icon: Icons.edit_outlined,
                      onTap: () => setState(() {
                        _amending = true;
                        // The list's optimistic "Answered" goes with it,
                        // so the card does not contradict the screen.
                        _app.reopenForm(f.id);
                      }),
                    ),
                  ],
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }

  /// A titled break. Not a question — no number, no control, nothing filed.
  Widget _sectionBlock(SRColors c, FormQuestion q) => SRCard(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          q.ask,
          style: const TextStyle(
            fontSize: 15,
            height: 1.3,
            fontWeight: FontWeight.w700,
          ),
        ),
        if (q.hint != null) ...[
          const SizedBox(height: 5),
          Text(
            q.hint!,
            style: TextStyle(fontSize: 12, height: 1.5, color: c.muted),
          ),
        ],
      ],
    ),
  );

  Widget _question(SRColors c, int index, FormQuestion q) {
    final a = _answer(q.id);
    final answered = a.answersQuestion(q.kind);
    return SRCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                width: 22,
                height: 22,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: answered
                      ? c.toneBg[Tone.success]
                      : c.toneBg[Tone.neutral],
                  borderRadius: BorderRadius.circular(8),
                ),
                child: answered
                    ? Icon(Icons.check, size: 14, color: c.tone[Tone.success])
                    : Text(
                        '$index',
                        style: TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.w700,
                          color: c.faint,
                        ),
                      ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  q.ask,
                  style: const TextStyle(
                    fontSize: 13.5,
                    height: 1.4,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
              if (q.mustAnswer) ...[
                const SizedBox(width: 8),
                const Pill('Needed', tone: Tone.warning),
              ],
            ],
          ),
          if (q.hint != null) ...[
            const SizedBox(height: 5),
            Padding(
              padding: const EdgeInsets.only(left: 32),
              child: Text(
                q.hint!,
                style: TextStyle(fontSize: 11.5, color: c.faint),
              ),
            ),
          ],
          const SizedBox(height: 11),
          Padding(
            padding: const EdgeInsets.only(left: 32),
            child: _control(c, q, a),
          ),
        ],
      ),
    );
  }

  /// One control per kind — all eleven of them.
  ///
  /// `dropdown` draws the same radio list as `single_choice` rather than a
  /// menu. The web uses a Select because a browser has one; on a phone a
  /// bottom sheet hides the choices behind a tap, and the defect being fixed
  /// here was a parent being asked to GUESS an option the school never
  /// showed them. Both kinds store the chosen word, so nothing downstream can
  /// tell the two apart.
  Widget _control(SRColors c, FormQuestion q, FormAnswer a) => switch (q.kind) {
    FormQKindWire.section => const SizedBox.shrink(),
    FormQKindWire.yesNo => Row(
      children: [
        for (final (i, label) in formYesNo.indexed) ...[
          if (i > 0) const SizedBox(width: 9),
          Expanded(child: _pick(c, q, label, a.text == label)),
        ],
      ],
    ),
    FormQKindWire.singleChoice || FormQKindWire.dropdown => Column(
      children: [
        for (final (i, o) in q.choices.indexed) ...[
          if (i > 0) const SizedBox(height: 7),
          _radio(c, q, o, a.text == o),
        ],
        if (q.choices.isEmpty) _noChoices(c),
      ],
    ),
    FormQKindWire.multiChoice => Column(
      children: [
        for (final (i, o) in q.choices.indexed) ...[
          if (i > 0) const SizedBox(height: 7),
          _check(c, q, o, a.options.contains(o)),
        ],
        if (q.choices.isEmpty) _noChoices(c),
        if (q.choices.isNotEmpty) ...[
          const SizedBox(height: 7),
          Text(
            'Tick as many as apply.',
            style: TextStyle(fontSize: 11, color: c.faint),
          ),
        ],
      ],
    ),
    FormQKindWire.rating => _stars(c, q, a),
    FormQKindWire.date => _DateBox(
      label: 'Date',
      value: a.date == null ? null : _dateLabel(a.date!),
      onTap: _readOnly ? null : () => _pickDate(q),
    ),
    FormQKindWire.file => _files(c, q, a),
    FormQKindWire.number => Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        _field(c, q, lines: 1, number: true),
        if (q.extra.settings.rangeLabel case final r?) ...[
          const SizedBox(height: 5),
          Text(r, style: TextStyle(fontSize: 11, color: c.faint)),
        ],
      ],
    ),
    FormQKindWire.longText => _field(c, q, lines: 4),
    FormQKindWire.shortText => _field(c, q, lines: 1),
  };

  /// A choice question the school saved with no choices on it.
  ///
  /// The builder refuses to save one, so this is a hand-edited or older row.
  /// Saying so beats an empty gap the parent cannot answer — and if it is
  /// required, cannot get past.
  Widget _noChoices(SRColors c) => Text(
    'The school has not put any choices on this question yet. '
    'Please tell the office.',
    style: TextStyle(fontSize: 12, height: 1.45, color: c.muted),
  );

  /// `2026-11-25` → `25 Nov 2026`, which is what the rest of the app says.
  String _dateLabel(String iso) {
    final d = DateTime.tryParse(iso);
    return d == null ? iso : dayMon(d);
  }

  Widget _field(
    SRColors c,
    FormQuestion q, {
    required int lines,
    bool number = false,
  }) => TextField(
    controller: _text[q.id],
    enabled: !_readOnly,
    keyboardType: number
        ? const TextInputType.numberWithOptions(decimal: true, signed: true)
        : (lines > 1 ? TextInputType.multiline : TextInputType.text),
    onChanged: (v) {
      if (!number) {
        _put(q, text: v.trim().isEmpty ? null : v);
        return;
      }
      // A number question fills `answer_number`, which is what the
      // school's spreadsheet sums. Everything used to land in
      // `answer_text`, where it arrives in Excel as text and does not add
      // up. Half-typed input ("-", "1.") simply leaves the answer unset
      // rather than refusing the keystroke.
      final n = num.tryParse(v.trim());
      _put(q, number: n);
    },
    maxLines: lines,
    minLines: lines > 1 ? lines : null,
    style: const TextStyle(fontSize: 13.5),
    decoration: InputDecoration(
      isDense: true,
      filled: true,
      fillColor: c.canvas,
      hintText: _readOnly
          ? 'Nothing was entered'
          : (number ? 'Type a number' : 'Type your answer'),
      hintStyle: TextStyle(fontSize: 13, color: c.faint),
      contentPadding: const EdgeInsets.symmetric(horizontal: 13, vertical: 12),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(13),
        borderSide: BorderSide(color: c.hairline),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(13),
        borderSide: BorderSide(color: c.hairline),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(13),
        borderSide: BorderSide(color: c.brandSolid, width: 1.5),
      ),
    ),
  );

  /// The star strip, as many stars as `settings.scale` asked for.
  ///
  /// Tapping the star already chosen clears the answer, which is the only way
  /// to un-answer an optional rating.
  Widget _stars(SRColors c, FormQuestion q, FormAnswer a) {
    final scale = q.extra.settings.stars;
    final chosen = a.number?.round() ?? 0;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            for (var i = 1; i <= scale; i++)
              GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: _readOnly
                    ? null
                    : () => _put(q, number: chosen == i ? null : i),
                child: Padding(
                  padding: const EdgeInsets.only(right: 4),
                  child: Icon(
                    i <= chosen
                        ? Icons.star_rounded
                        : Icons.star_outline_rounded,
                    size: 30,
                    color: i <= chosen ? c.tone[Tone.warning] : c.hairline,
                  ),
                ),
              ),
          ],
        ),
        const SizedBox(height: 4),
        Text(
          chosen == 0 ? 'Out of $scale' : '$chosen out of $scale',
          style: TextStyle(fontSize: 11.5, color: c.faint),
        ),
      ],
    );
  }

  /// A `file` question: what is attached, and the button that attaches more.
  ///
  /// This used to be a text box. A school asking for a signed slip or a
  /// medical certificate got a sentence typed into it — no bytes in storage,
  /// nothing in the form's ZIP, and `collectUploads` returning an empty list
  /// for that child — while the family had been told "Sent — the office has
  /// your answer".
  Widget _files(SRColors c, FormQuestion q, FormAnswer a) {
    final busy = _uploading == q.id;
    final limit = q.extra.settings.fileLimit;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final file in a.files)
          Padding(
            padding: const EdgeInsets.only(bottom: 7),
            child: Container(
              padding: const EdgeInsets.fromLTRB(11, 8, 6, 8),
              decoration: BoxDecoration(
                color: c.canvas,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: c.hairline),
              ),
              child: Row(
                children: [
                  Icon(Icons.description_outlined, size: 16, color: c.faint),
                  const SizedBox(width: 9),
                  Expanded(
                    child: GestureDetector(
                      behavior: HitTestBehavior.opaque,
                      // The web's form shows the file's name and a remove
                      // button, with no way to open it again. See
                      // `web_parity.dart`.
                      onTap: busy || !appOnlyExtras
                          ? null
                          : () => _openFile(file),
                      child: Text(
                        file.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 12.5,
                          color: appOnlyExtras ? c.brandInk : null,
                          decoration:
                              appOnlyExtras ? TextDecoration.underline : null,
                          decorationColor: c.hairline,
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 6),
                  Text(
                    file.sizeLabel,
                    style: TextStyle(fontSize: 11, color: c.faint),
                  ),
                  if (!_readOnly)
                    IconButton(
                      icon: const Icon(Icons.close, size: 16),
                      color: c.tone[Tone.destructive],
                      visualDensity: VisualDensity.compact,
                      constraints: const BoxConstraints(
                        minWidth: 32,
                        minHeight: 32,
                      ),
                      padding: EdgeInsets.zero,
                      tooltip: 'Remove ${file.name}',
                      onPressed: busy ? null : () => _detach(q, file),
                    ),
                ],
              ),
            ),
          ),
        if (!_readOnly && a.files.length < limit)
          BrandButton(
            busy ? 'Sending…' : 'Attach a file',
            ghost: true,
            icon: busy ? Icons.hourglass_empty : Icons.attach_file,
            onTap: busy ? null : () => _attach(q),
          ),
        if (_readOnly && a.files.isEmpty)
          Text(
            'Nothing was attached.',
            style: TextStyle(fontSize: 12.5, color: c.faint),
          ),
        if (!_readOnly) ...[
          const SizedBox(height: 6),
          Text(
            q.extra.settings.accept.isEmpty
                ? (limit == 1
                    ? 'One file — any document, photo or file, up to 10 MB.'
                    : 'Up to $limit files — any document, photo or file, 10 MB each.')
                : (limit == 1
                    ? 'One file — ${describeFormAccept(q.extra.settings.accept)}, up to 10 MB.'
                    : 'Up to $limit files — ${describeFormAccept(q.extra.settings.accept)}, 10 MB each.'),
            style: TextStyle(fontSize: 11, height: 1.4, color: c.faint),
          ),
        ],
      ],
    );
  }

  Widget _pick(SRColors c, FormQuestion q, String label, bool on) =>
      GestureDetector(
        onTap: _readOnly ? null : () => _put(q, text: on ? null : label),
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 130),
          padding: const EdgeInsets.symmetric(vertical: 12),
          alignment: Alignment.center,
          decoration: BoxDecoration(
            gradient: on
                ? LinearGradient(colors: [c.brandSolid, c.brandSolid2])
                : null,
            color: on ? null : c.card,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: on ? Colors.transparent : c.hairline),
          ),
          child: Text(
            label,
            style: TextStyle(
              fontSize: 14,
              fontWeight: FontWeight.w600,
              color: on ? Colors.white : (_readOnly ? c.faint : c.ink),
            ),
          ),
        ),
      );

  Widget _radio(SRColors c, FormQuestion q, String label, bool on) =>
      _choiceRow(
        c,
        label,
        on,
        square: false,
        onTap: _readOnly ? null : () => _put(q, text: on ? null : label),
      );

  /// One of a tick list. A `multi_choice` used to draw [_radio], so a parent
  /// asked to tick every allergy or every trip day could choose exactly one —
  /// and the one they chose went into `answer_text`, which the school's
  /// exporter does not read for this kind.
  Widget _check(
    SRColors c,
    FormQuestion q,
    String label,
    bool on,
  ) => _choiceRow(
    c,
    label,
    on,
    square: true,
    onTap: _readOnly
        ? null
        : () {
            final next = [..._answer(q.id).options];
            if (on) {
              next.remove(label);
            } else {
              next.add(label);
            }
            // Kept in the school's own order rather than the order of tapping, so
            // the export column reads the way the question was written.
            _put(
              q,
              options: [
                for (final o in q.choices)
                  if (next.contains(o)) o,
              ],
            );
          },
  );

  Widget _choiceRow(
    SRColors c,
    String label,
    bool on, {
    required bool square,
    required VoidCallback? onTap,
  }) => GestureDetector(
    behavior: HitTestBehavior.opaque,
    onTap: onTap,
    child: Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
      decoration: BoxDecoration(
        color: on ? c.toneBg[Tone.brand] : c.card,
        borderRadius: BorderRadius.circular(13),
        border: Border.all(color: on ? Colors.transparent : c.hairline),
      ),
      child: Row(
        children: [
          Container(
            width: 17,
            height: 17,
            decoration: BoxDecoration(
              shape: square ? BoxShape.rectangle : BoxShape.circle,
              borderRadius: square ? BorderRadius.circular(5) : null,
              color: on ? c.brandSolid : Colors.transparent,
              border: Border.all(
                color: on ? c.brandSolid : c.hairline,
                width: 1.5,
              ),
            ),
            child: on
                ? const Icon(Icons.check, size: 11, color: Colors.white)
                : null,
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              label,
              style: TextStyle(
                fontSize: 13,
                fontWeight: on ? FontWeight.w600 : FontWeight.w500,
                color: _readOnly && !on ? c.faint : c.ink,
              ),
            ),
          ),
        ],
      ),
    ),
  );
}

// ═════════════════════════ Calendar ═════════════════════════

/// `holidays.holiday_type` → the words the browser prints.
///
/// ── Why a map and not the column ─────────────────────────────────────────
/// `loadCalendar` passes `e.kind` through verbatim, and `CalendarEntry.kind`
/// is `holidays.holiday_type` — so the type badge on a live row printed the
/// database's own spelling: an exam window read "exam", an optional holiday
/// read "optional", a staff meeting read "meeting". Lowercase, uninflected,
/// and the only thing on the card distinguishing two same-day events.
///
/// The web maps the same column through `EVENT_TYPE_META`
/// (`src/features/calendar/constants.ts`), which is where these eleven
/// strings come from. `eventTypeLabel` falls back to "Event"; this falls back
/// to the value it was handed instead, because the showroom's fixtures carry
/// their own already-capitalised words ("Notice") and the app bar's own
/// fallback for an empty column is the literal "Event".
String eventKindLabel(String kind) => switch (kind.toLowerCase()) {
  'holiday' => 'Holiday',
  'vacation' => 'Vacation',
  'optional' => 'Optional holiday',
  'exam' || 'exams' => 'Examination',
  'academic' => 'Academic event',
  'sports' => 'Sports',
  'cultural' => 'Cultural',
  'meeting' || 'ptm' => 'Meeting',
  'activity' => 'Activity',
  'event' => 'School event',
  'other' => 'Miscellaneous',
  _ => kind,
};

/// The glyph for a kind of day.
///
/// The day card's switch compared against 'Holiday' / 'Meeting' / 'Notice' —
/// the showroom's capitalised fixture words — so no live row ever matched one
/// and a holiday, a parent-teacher meeting and a sports day all got the
/// generic `Icons.event_outlined`. Lowercased first, like
/// `CalendarEntry.tone`, which is why the COLOUR was right on those same
/// cards while the icon and the word were not.
IconData eventKindIcon(String kind) => switch (kind.toLowerCase()) {
  'holiday' => Icons.celebration_outlined,
  'vacation' => Icons.beach_access_outlined,
  'optional' => Icons.event_available_outlined,
  'exam' || 'exams' => Icons.fact_check_outlined,
  'academic' => Icons.school_outlined,
  'sports' => Icons.sports_soccer_outlined,
  'cultural' => Icons.theater_comedy_outlined,
  'meeting' || 'ptm' => Icons.groups_outlined,
  'activity' => Icons.extension_outlined,
  'notice' => Icons.campaign_outlined,
  _ => Icons.event_outlined,
};

class CalendarScreen extends StatefulWidget {
  const CalendarScreen({super.key});
  @override
  State<CalendarScreen> createState() => _CalendarScreenState();
}

class _CalendarScreenState extends State<CalendarScreen> {
  int view = 0; // 0 month · 1 week · 2 day

  /// The day in focus, and the month it sits in.
  ///
  /// All three used to be constants: `selected = 23`, `e.month == 10`, and
  /// "1 Oct 2026 is a Thursday" baked into `_dow`. The screen showed October
  /// in November and could not be paged out of it.
  /// Opened on the SCHOOL's date, not the handset's — `Register.schoolToday`
  /// rather than `DateTime.now()`. A phone a few hours east of IST opened the
  /// calendar on tomorrow and rang the wrong cell, which on the 1st of a
  /// month is also the wrong MONTH.
  late int _year = _app.isShowroom ? 2026 : Register.schoolToday.year;
  late int _monthNo = _app.isShowroom ? 10 : Register.schoolToday.month;
  late int selected = _app.isShowroom ? 23 : Register.schoolToday.day;

  @override
  void initState() {
    super.initState();
    if (!_app.isShowroom) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _app.loadCalendar());
    }
  }

  static const _wkLong = [
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
    'Saturday',
    'Sunday',
  ];
  static const _wkShort = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  static const _monthNames = [
    '',
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];

  /// 0 = Monday, from the real calendar rather than from arithmetic written
  /// around one month of one year.
  int _dow(int day) => DateTime(_year, _monthNo, day).weekday - 1;
  int get _daysInMonth => DateTime(_year, _monthNo + 1, 0).day;

  /// Whether a day of the month in view is actually today.
  ///
  /// The ring, the week strip's highlight and the day view's "Today" were all
  /// the literal `d == 23` — the showroom's own date, Friday 23 October 2026.
  /// So a live session pointed at the 23rd of whatever month was on screen,
  /// which is wrong on 30 days out of 31. The showroom keeps its date, because
  /// its whole fixture is built around that week.
  bool _isToday(int day) {
    if (_app.isShowroom) return _year == 2026 && _monthNo == 10 && day == 23;
    final now = Register.schoolToday;
    return _year == now.year && _monthNo == now.month && day == now.day;
  }

  String get _monthLabel => '${_monthNames[_monthNo]} $_year';

  List<SchoolEvent> get _visible => _app.eventsForChild(_app.childIndex);

  /// Entries covering this day — `coversDay`, not `day ==`, because a holiday
  /// is a RANGE. A Diwali break from 29 Oct to 2 Nov belongs to five days and
  /// to two months, and matching on the start date put it on one.
  List<SchoolEvent> _on(int day) => _visible
      .where(
        (e) => _app.isShowroom
            ? (e.month == _monthNo && e.day == day)
            : e.coversDay(_year, _monthNo, day),
      )
      .toList();

  int get _weekStart => (selected - _dow(selected)).clamp(1, _daysInMonth);

  void _shiftMonth(int by) {
    var y = _year, m = _monthNo + by;
    if (m < 1) {
      m = 12;
      y -= 1;
    }
    if (m > 12) {
      m = 1;
      y += 1;
    }
    setState(() {
      _year = y;
      _monthNo = m;
      selected = 1;
    });
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) => SRScaffold(
        header: PageHead(
          title: 'Calendar',
          sub: '$_monthLabel · whole school + ${_app.child.klass}',
          glyph: 'calendar',
        ),
        dock: parentDock,
        children: [
          // Month | Week | Day
          //
          // The web's calendar is a month grid with no week or day view, so
          // the switch and the two views are app-only (`web_parity.dart`).
          if (appOnlyExtras) ...[
          Container(
            height: 42,
            padding: const EdgeInsets.all(4),
            decoration: BoxDecoration(
              color: c.card,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: c.hairline),
            ),
            child: Stack(
              children: [
                AnimatedAlign(
                  duration: const Duration(milliseconds: 220),
                  curve: Curves.easeOutCubic,
                  alignment: [
                    Alignment.centerLeft,
                    Alignment.center,
                    Alignment.centerRight,
                  ][view],
                  child: FractionallySizedBox(
                    widthFactor: 1 / 3,
                    heightFactor: 1,
                    child: Container(
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(10),
                        gradient: LinearGradient(
                          colors: [c.brandSolid, c.brandSolid2],
                        ),
                      ),
                    ),
                  ),
                ),
                Row(
                  children: [
                    for (final (i, label) in const [
                      (0, 'Month'),
                      (1, 'Week'),
                      (2, 'Day'),
                    ])
                      Expanded(
                        child: GestureDetector(
                          behavior: HitTestBehavior.opaque,
                          onTap: () => setState(() => view = i),
                          child: Center(
                            child: Text(
                              label,
                              style: TextStyle(
                                fontSize: 13,
                                fontWeight: FontWeight.w600,
                                color: view == i ? Colors.white : c.muted,
                              ),
                            ),
                          ),
                        ),
                      ),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),
          ],
          if (view == 0 || !appOnlyExtras) ..._month(c),
          if (appOnlyExtras && view == 1) ..._week(c),
          if (appOnlyExtras && view == 2) ..._day(c),
        ],
      ),
    );
  }

  /// Days of the month in view carrying something, and how many of them shut
  /// the school. The web's `monthStats`, counted over the same filtered set
  /// the grid draws.
  (int, int) get _monthStats {
    var days = 0, closed = 0;
    for (var d = 1; d <= _daysInMonth; d++) {
      final evs = _on(d);
      if (evs.isEmpty) continue;
      days += 1;
      if (evs.any((e) => e.closesSchool)) closed += 1;
    }
    return (days, closed);
  }

  // ── month: the grid with event dots, then the tapped day ──
  List<Widget> _month(SRColors c) {
    final cells = <Widget>[];
    for (final h in ['M', 'T', 'W', 'T', 'F', 'S', 'S']) {
      cells.add(
        Center(
          child: Text(
            h,
            style: TextStyle(
              fontSize: 10.5,
              fontWeight: FontWeight.w600,
              color: c.faint,
            ),
          ),
        ),
      );
    }
    // The leading blanks, from the real calendar.
    //
    // This was `for (var i = 0; i < 3; i++)` with the comment "Oct 2026 starts
    // Thursday" beside it — correct for that one month and wrong for every
    // other. 1 November 2026 is a Sunday and was drawn in the Thursday
    // column, so a parent read the wrong weekday for every holiday, exam and
    // PTM in eleven months out of twelve. The web builds the same grid from
    // `startOfWeek(startOfMonth(cursor))`.
    for (var i = 0; i < _dow(1); i++) {
      cells.add(const SizedBox());
    }
    // `_daysInMonth`, not 31. November used to render a "31 November" cell,
    // and `_on(31)` → `coversDay(2026, 11, 31)` rolls over to 1 December in
    // Dart's DateTime — so a 1 December event was shown under a day that does
    // not exist.
    for (var d = 1; d <= _daysInMonth; d++) {
      final evs = _on(d);
      final isSel = d == selected;
      final weekend = _dow(d) >= 5;
      cells.add(
        GestureDetector(
          onTap: () => setState(() => selected = d),
          child: Container(
            decoration: BoxDecoration(
              color: evs.isNotEmpty
                  ? c.toneBg[evs.first.tone]!.withValues(alpha: 0.55)
                  : null,
              borderRadius: BorderRadius.circular(11),
              border: Border.all(
                color: isSel
                    ? c.brandSolid
                    : (_isToday(d)
                          ? c.brandSolid.withValues(alpha: 0.45)
                          : c.hairline),
                width: isSel ? 2 : 1,
              ),
            ),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Text(
                  '$d',
                  style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: isSel || evs.isNotEmpty
                        ? FontWeight.w700
                        : FontWeight.w500,
                    color: weekend && evs.isEmpty ? c.faint : c.ink,
                  ),
                ),
                SizedBox(
                  height: 6,
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      for (final e in evs.take(3))
                        Container(
                          width: 5,
                          height: 5,
                          margin: const EdgeInsets.symmetric(horizontal: 1),
                          decoration: BoxDecoration(
                            color: c.tone[e.tone],
                            shape: BoxShape.circle,
                          ),
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      );
    }
    return [
      SRCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                GestureDetector(
                  onTap: () => _shiftMonth(-1),
                  child: Icon(Icons.chevron_left, size: 20, color: c.brandInk),
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    _monthLabel,
                    style: const TextStyle(
                      fontSize: 14.5,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
                GestureDetector(
                  onTap: () => _shiftMonth(1),
                  child: Icon(Icons.chevron_right, size: 20, color: c.brandInk),
                ),
                const SizedBox(width: 6),
                Text(
                  'tap a day',
                  style: TextStyle(fontSize: 11, color: c.faint),
                ),
              ],
            ),
            // ── How many days, and how many of them shut the school ────────
            //
            // The web's month panel prints the same pair ("3 days with
            // something on · 1 closure", `monthStats` in
            // `portal-calendar.tsx`). The phone had no closure count anywhere —
            // and a closure is the entry a family plans around, so counting
            // them is the one summary this grid owed its reader.
            if (_monthStats.$1 > 0) ...[
              const SizedBox(height: 3),
              Text(
                '${_monthStats.$1} day${_monthStats.$1 == 1 ? '' : 's'} with '
                'something on'
                '${_monthStats.$2 == 0 ? '' : ' · ${_monthStats.$2} '
                          'closure${_monthStats.$2 == 1 ? '' : 's'}'}',
                style: TextStyle(fontSize: 11.5, color: c.muted),
              ),
            ],
            const SizedBox(height: 10),
            GridView.count(
              crossAxisCount: 7,
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              mainAxisSpacing: 6,
              crossAxisSpacing: 6,
              children: cells,
            ),
          ],
        ),
      ),
      const SizedBox(height: 12),
      ..._dayCards(c, selected),
    ];
  }

  // ── week: the seven days around the selected one, as an agenda ──
  List<Widget> _week(SRColors c) {
    final start = _weekStart;
    final days = [
      for (var d = start; d <= (start + 6).clamp(1, _daysInMonth); d++) d,
    ];
    return [
      Row(
        children: [
          _arrow(
            c,
            Icons.chevron_left,
            () => setState(
              () => selected = (selected - 7).clamp(1, _daysInMonth),
            ),
          ),
          Expanded(
            child: Center(
              child: Text(
                'Week of ${days.first}–${days.last} ${_monthNames[_monthNo]}',
                style: const TextStyle(
                  fontSize: 14.5,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ),
          _arrow(
            c,
            Icons.chevron_right,
            () => setState(
              () => selected = (selected + 7).clamp(1, _daysInMonth),
            ),
          ),
        ],
      ),
      const SizedBox(height: 12),
      SRCard(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 5),
        child: Column(
          children: [
            for (final (i, d) in days.indexed) ...[
              if (i > 0) Container(height: 1, color: c.hairline),
              GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: () => setState(() {
                  selected = d;
                  view = 2;
                }),
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 10),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      SizedBox(
                        width: 46,
                        child: Column(
                          children: [
                            Text(
                              _wkShort[_dow(d)].toUpperCase(),
                              style: TextStyle(
                                fontSize: 9.5,
                                fontWeight: FontWeight.w700,
                                letterSpacing: 0.6,
                                color: _isToday(d) ? c.brandInk : c.faint,
                              ),
                            ),
                            Text(
                              '$d',
                              style: TextStyle(
                                fontSize: 17,
                                fontWeight: FontWeight.w700,
                                color: _isToday(d) ? c.brandInk : c.ink,
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: _on(d).isEmpty
                            ? Padding(
                                padding: const EdgeInsets.only(top: 10),
                                child: Text(
                                  _dow(d) >= 5
                                      ? 'Weekend'
                                      : 'Regular school day',
                                  style: TextStyle(
                                    fontSize: 12.5,
                                    color: c.faint,
                                  ),
                                ),
                              )
                            : Column(
                                children: [
                                  for (final e in _on(d))
                                    Padding(
                                      padding: const EdgeInsets.only(bottom: 4),
                                      child: Row(
                                        children: [
                                          Container(
                                            width: 3.5,
                                            height: 30,
                                            decoration: BoxDecoration(
                                              color: c.tone[e.tone],
                                              borderRadius:
                                                  BorderRadius.circular(99),
                                            ),
                                          ),
                                          const SizedBox(width: 9),
                                          Expanded(
                                            child: Column(
                                              crossAxisAlignment:
                                                  CrossAxisAlignment.start,
                                              children: [
                                                Text(
                                                  e.title,
                                                  maxLines: 1,
                                                  overflow:
                                                      TextOverflow.ellipsis,
                                                  style: const TextStyle(
                                                    fontSize: 13,
                                                    fontWeight: FontWeight.w600,
                                                  ),
                                                ),
                                                Text(
                                                  '${e.time ?? eventKindLabel(e.kind)} \u00b7 ${e.scopeLabel}',
                                                  maxLines: 1,
                                                  overflow:
                                                      TextOverflow.ellipsis,
                                                  style: TextStyle(
                                                    fontSize: 11,
                                                    color: c.muted,
                                                  ),
                                                ),
                                              ],
                                            ),
                                          ),
                                          Pill(
                                            eventKindLabel(e.kind),
                                            tone: e.tone,
                                          ),
                                        ],
                                      ),
                                    ),
                                ],
                              ),
                      ),
                    ],
                  ),
                ),
              ),
            ],
          ],
        ),
      ),
    ];
  }

  // ── day: one date in full ──
  List<Widget> _day(SRColors c) {
    return [
      Row(
        children: [
          _arrow(
            c,
            Icons.chevron_left,
            () => setState(
              () => selected = (selected - 1).clamp(1, _daysInMonth),
            ),
          ),
          Expanded(
            child: Center(
              child: Column(
                children: [
                  Text(
                    '${_wkLong[_dow(selected)]} $selected ${_monthNames[_monthNo]}',
                    style: const TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  if (_isToday(selected))
                    Text(
                      'Today',
                      style: TextStyle(
                        fontSize: 11.5,
                        fontWeight: FontWeight.w600,
                        color: c.brandInk,
                      ),
                    ),
                ],
              ),
            ),
          ),
          _arrow(
            c,
            Icons.chevron_right,
            () => setState(
              () => selected = (selected + 1).clamp(1, _daysInMonth),
            ),
          ),
        ],
      ),
      const SizedBox(height: 12),
      ..._dayCards(c, selected),
    ];
  }

  /// Whether a reminder was actually placed for this entry — see the note on
  /// the caption in [_dayCards].
  bool _remindsOn(SchoolEvent e) {
    if (_app.isShowroom) return false;
    if (!e.closesSchool) return false;
    final y = e.year;
    if (y == null) return false;
    // Placed on the entry's START day, which is the day
    // `scheduleCalendarReminders` passes, and only if that day is still to
    // come. Measured against the school's date, like everything else that
    // decides what day it is here.
    return !DateTime(y, e.month, e.day).isBefore(Register.schoolToday);
  }

  List<Widget> _dayCards(SRColors c, int day) {
    final evs = _on(day);
    if (evs.isEmpty) {
      return [
        SRCard(
          child: Row(
            children: [
              NavChip(
                icon: _dow(day) >= 5
                    ? Icons.weekend_outlined
                    : Icons.school_outlined,
                tone: Tone.neutral,
                size: 42,
                radius: 13,
              ),
              const SizedBox(width: 13),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      _dow(day) >= 5 ? 'Weekend' : 'Regular school day',
                      style: const TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    Text(
                      'No events on ${_wkLong[_dow(day)]} $day ${_monthNames[_monthNo]}',
                      style: TextStyle(fontSize: 12, color: c.muted),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ];
    }
    return [
      for (final e in evs) ...[
        SRCard(
          accent: c.tone[e.tone],
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              NavChip(
                icon: eventKindIcon(e.kind),
                tone: e.tone,
                size: 42,
                radius: 13,
              ),
              const SizedBox(width: 13),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            e.title,
                            style: const TextStyle(
                              fontSize: 14.5,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ),
                        Pill(eventKindLabel(e.kind), tone: e.tone),
                      ],
                    ),
                    // ── "School closed", in words ─────────────────────────────
                    //
                    // `closes_school` is the flag that stops the attendance
                    // register, so it is the one fact on this card that has to be
                    // stated rather than inferred. `loadCalendar` collapses it
                    // into the SUBTITLE —
                    // `description.isEmpty ? (closesSchool ? 'School closed' :
                    // kind) : description` — so a holiday carrying a note
                    // ("Classes resume Monday 13 October") showed the note, a red
                    // accent, and no statement anywhere that the school was shut.
                    // A parent had to read the closure off a tint.
                    //
                    // The web keeps the two separate: a red `CalendarOff` chip
                    // reading "School closed" on every occurrence, with the
                    // description printed below it. Same shape here.
                    if (e.closesSchool) ...[
                      const SizedBox(height: 5),
                      Row(
                        children: [
                          Icon(
                            Icons.event_busy_outlined,
                            size: 13,
                            color: c.tone[Tone.destructive],
                          ),
                          const SizedBox(width: 5),
                          Text(
                            'School closed',
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w700,
                              color: c.tone[Tone.destructive],
                            ),
                          ),
                        ],
                      ),
                    ],
                    // The subtitle, unless it IS the closure sentence the loader
                    // put there in place of a description — printing it twice
                    // would be the collapse by another route.
                    if (e.sub.isNotEmpty && e.sub != 'School closed') ...[
                      const SizedBox(height: 3),
                      Text(
                        e.sub,
                        style: TextStyle(
                          fontSize: 12.5,
                          height: 1.45,
                          color: c.muted,
                        ),
                      ),
                    ],
                    const SizedBox(height: 6),
                    Row(
                      children: [
                        Pill(
                          e.scopeLabel,
                          tone: e.scope == null ? Tone.neutral : Tone.brand,
                        ),
                        const Spacer(),
                        // ── The reminder claim, only where one was placed ───────
                        //
                        // This line was drawn on EVERY event card. Two of the three
                        // conditions that decide whether anything is actually
                        // scheduled are visible from here:
                        //
                        //   * `scheduleCalendarReminders` places reminders for
                        //     CLOSURES only (`if (!e.closesSchool) continue;`) —
                        //     because a closure is the one calendar entry a school
                        //     actively tells a family about, and two local pushes
                        //     per sports day was the app volunteering announcements
                        //     the school never approved.
                        //   * `place()` drops anything already past, so the line was
                        //     false for a holiday last month.
                        //
                        // The third is not visible from here and is named rather
                        // than guessed: `scheduleEventReminders` returns at once
                        // when `_localReady` is false — initialisation or the
                        // Android notification permission having failed — and
                        // `PushService` exposes no getter for it. Until it does, a
                        // phone whose permission was declined still reads this line.
                        // The phone no longer places these (the web calendar
                        // has no reminders), so it does not promise them.
                        if (appOnlyExtras && _remindsOn(e)) ...[
                          Icon(
                            Icons.notifications_active_outlined,
                            size: 13,
                            color: c.faint,
                          ),
                          const SizedBox(width: 4),
                          Text(
                            'reminds 8:00 · 9:00${e.hour != null ? ' · at time' : ''}',
                            style: TextStyle(fontSize: 10.5, color: c.faint),
                          ),
                        ],
                      ],
                    ),
                    if (e.time != null) ...[
                      const SizedBox(height: 6),
                      Row(
                        children: [
                          Icon(Icons.schedule, size: 13, color: c.tone[e.tone]),
                          const SizedBox(width: 5),
                          Text(
                            e.time!,
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w600,
                              color: c.tone[e.tone],
                            ),
                          ),
                        ],
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),
      ],
    ];
  }

  Widget _arrow(SRColors c, IconData icon, VoidCallback onTap) =>
      GestureDetector(
        onTap: onTap,
        child: Container(
          width: 34,
          height: 34,
          decoration: BoxDecoration(
            color: c.card,
            borderRadius: BorderRadius.circular(11),
            border: Border.all(color: c.hairline),
          ),
          child: Icon(icon, size: 18, color: c.muted),
        ),
      );
}

// ═════════════════════════ Documents ═════════════════════════

/// Where one paper stands.
///
/// `submitted` is the state the old screen had no word for: a parent who
/// uploads a transfer certificate has not had it verified, and showing it as
/// "On file" the moment it leaves the phone would say the office has done
/// something it has not done yet.
enum DocState { onFile, submitted, needed, notRequired, issuable }

class SchoolDoc {
  const SchoolDoc({
    required this.name,
    required this.state,
    required this.note,
    this.fileNote = '',
    this.issuedNote = '',
    this.available = true,
  });

  final String name, note, fileNote, issuedNote;
  final DocState state;

  /// False for a certificate the school will not issue yet.
  final bool available;
}

/// The school's own checklist for this child, live.
///
/// `student_documents` is readable by a guardian holding `parent_documents`;
/// what a guardian may NOT do is write to it, which is why sending a paper in
/// goes through `record_my_childs_document` (0586) rather than an update.
///
/// Adapted into [SchoolDoc] so the screen's own grouping — needed, held,
/// everything else — did not have to change.
final liveDocs = ValueNotifier<List<SchoolDoc>>(const []);
final liveDocsLoaded = ValueNotifier<bool>(false);
String? liveDocsError;

/// name → the row it came from, so an upload knows what it is answering.
final _liveDocRows = <String, PortalDocument>{};

/// The child [liveDocs] and [_liveDocRows] were read for.
///
/// `record_my_childs_document` matches on `(student_id, document_name)`, so a
/// checklist name both siblings are asked for — Birth certificate, Aadhaar —
/// files successfully against whoever is selected NOW. The loader used to run
/// from `initState` only while the app bar's child band sat on this screen,
/// so a parent of two opened the elder's checklist, tapped the sibling (the
/// header changed, the list did not), photographed the certificate, and it
/// was filed against the younger child. This stamp is how the screen notices.
String? liveDocsFor;

DocState _docStateOf(PortalDocument d) {
  // The school's own word. `collected` means somebody has seen the original;
  // `soft_copy` means a copy is in, and the office has not checked it yet.
  if (d.status == 'collected' || d.status == 'verified') return DocState.onFile;
  if (d.status == 'soft_copy' || d.status == 'submitted') {
    return DocState.submitted;
  }
  if (d.status == 'not_required' || d.status == 'waived') {
    return DocState.notRequired;
  }
  return DocState.needed;
}

Future<void> loadChildDocuments() async {
  final app = AppState.I;
  if (app.isShowroom) return;
  // Captured once, and checked after the await: the band can switch child
  // while this is in flight, and a list stamped with the wrong child is the
  // bug this whole stamp exists for.
  final childId = app.child.id;
  final r = await Portal.documents(childId);
  if (app.child.id != childId) return;
  liveDocsError = r.error;
  final rows = r.value ?? const <PortalDocument>[];
  _liveDocRows
    ..clear()
    ..addEntries(rows.map((d) => MapEntry(d.name, d)));
  liveDocs.value = [
    for (final d in rows)
      SchoolDoc(
        name: d.name,
        state: _docStateOf(d),
        note: d.note.isNotEmpty
            ? d.note
            : switch (_docStateOf(d)) {
                DocState.onFile => 'The office has seen the original.',
                DocState.submitted =>
                  'A copy is with the office; they will check it against the original.',
                DocState.notRequired =>
                  'The school is not asking for this one.',
                _ => 'The school has asked for this.',
              },
        fileNote: d.onFile ? 'A copy is on file' : '',
        issuedNote: d.issuedOn == null ? '' : 'Issued ${dayMon(d.issuedOn)}',
      ),
  ];
  liveDocsFor = childId;
  liveDocsLoaded.value = true;
}

const _childDocs = <SchoolDoc>[
  SchoolDoc(
    name: 'Aadhaar card (child)',
    state: DocState.onFile,
    note: 'Verified 12 June by the admission desk',
    fileNote: 'PDF · 420 KB',
  ),
  SchoolDoc(
    name: 'Birth certificate',
    state: DocState.onFile,
    note: 'Verified 12 June by the admission desk',
    fileNote: 'PDF · 1.1 MB',
  ),
  SchoolDoc(
    name: 'Passport photograph',
    state: DocState.onFile,
    note: 'Verified 12 June · used on the ID card',
    fileNote: 'JPG · 180 KB',
  ),
  SchoolDoc(
    name: 'Transfer certificate',
    state: DocState.needed,
    note: 'A photocopy is held. The office needs the original.',
  ),
  SchoolDoc(
    name: 'Medical fitness certificate',
    state: DocState.needed,
    note: 'Asked for before the November sports day.',
  ),
  SchoolDoc(
    name: 'Caste certificate',
    state: DocState.notRequired,
    note: 'Not required for this admission.',
  ),
];

/// The showroom's certificate counter — a FIXTURE, and showroom-only now.
///
/// ── Why a live family must not see this ──────────────────────────────────
/// These four are Dart constants with delivery promises nobody at any school
/// made: "Usually ready the same day", "Takes two working days". They were
/// rendered unconditionally, so a signed-in family saw four certificates
/// their school may not issue, and `_issuedRow`'s Request button's entire
/// body was `setState(() => _requested.add(d.name))` plus the toast "Asked
/// for — the office will put it in Messages". Nothing was inserted, no ticket
/// was raised, no message was sent: a family needing a bonafide certificate
/// for a passport watched the chip turn green and waited for a document that
/// had never been requested.
///
/// There is no certificate-request feature anywhere in this product — the
/// web's `/parent/documents` offers none, and `/parent/fees/certificates`
/// deliberately offers no "create" button either, because issuing one moves
/// the school's number series. What the web DOES have is a read of
/// `issued_documents` (`parent-certificate-data.ts`), which nothing in
/// `mobile/lib` touches; until it does, the live screen says so rather than
/// drawing a counter that is not there.
///
/// `mobile/README.md` pins the hand-written fixtures through `AppState.d`,
/// and `test/no_fixture_leak_test.dart` asserts on that shape — which is why
/// this one, a top-level const in a screen file, leaked past the guard.
const _issued = <SchoolDoc>[
  SchoolDoc(
    name: 'Bonafide certificate',
    state: DocState.issuable,
    note: 'Proof that the child studies here',
    issuedNote: 'Usually ready the same day',
  ),
  SchoolDoc(
    name: 'Fee payment certificate',
    state: DocState.issuable,
    note: 'What was paid this year, for income-tax proof',
    issuedNote: 'Covers the current session',
  ),
  SchoolDoc(
    name: 'Conduct certificate',
    state: DocState.issuable,
    note: 'Signed by the class teacher and the principal',
    issuedNote: 'Takes two working days',
  ),
  SchoolDoc(
    name: 'Transfer certificate',
    state: DocState.issuable,
    note: 'Issued only when a child leaves the school',
    issuedNote: 'Not available while the child is on the roll',
    available: false,
  ),
];

class DocumentsScreen extends StatefulWidget {
  const DocumentsScreen({super.key});
  @override
  State<DocumentsScreen> createState() => _DocumentsScreenState();
}

class _DocumentsScreenState extends State<DocumentsScreen> {
  /// Papers sent from this device this session: name → the file that went.
  ///
  /// Kept only so the row can say "sent just now" before the list is re-read;
  /// it is no longer the record of anything. It used to BE the record — the
  /// upload wrote a file name in here, told the family the office would verify
  /// it, and touched neither the bucket nor the table.
  final Map<String, String> _sent = {};

  /// The row being uploaded, so one card shows progress rather than the page.
  String? _sending;

  /// The row whose signed link is being fetched.
  String? _opening;

  /// The child the checklist on screen was read for — see [liveDocsFor].
  String? _loadedFor;
  bool _loading = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  Future<void> _load({bool force = false}) async {
    if (_app.isShowroom) return;
    final id = _app.child.id;
    if (id == null) return;
    if (!force && _loadedFor == id) return;
    _loadedFor = id;
    if (mounted) setState(() => _loading = true);
    await loadChildDocuments();
    if (mounted) setState(() => _loading = false);
  }

  /// The checklist this screen is drawing.
  ///
  /// Empty while the globals still hold the SIBLING's rows, so the screen
  /// cannot offer an upload against a list that is not this child's.
  List<SchoolDoc> get _docs {
    if (_app.isShowroom) return _childDocs;
    if (liveDocsFor != _app.child.id) return const [];
    return liveDocs.value;
  }

  bool get _reading =>
      !_app.isShowroom &&
      (_loading || (_app.child.id != null && liveDocsFor != _app.child.id));

  /// A year the family has left is readable and not writable — the portal's
  /// rule everywhere, and the one this screen did not have. 0586 checks the
  /// guardianship, the grant, the path and that the school asked for the
  /// document; it never checks the session, so a certificate photographed
  /// after a year switch was filed against a `students` row the child had
  /// been promoted out of, and the app said "sent".
  String? get _yearRefusal => _app.isShowroom
      ? null
      : ParentForms.readOnlyYearRefusal('send a document in');

  /// The `edit` half of `parent_documents` — see [parentWriteRefusal]. The web
  /// draws its upload control on
  /// `canUpload = sessionCan(session, 'parent_documents', 'edit') && …`, and
  /// the phone drew "Send a photo or PDF" on every needed row whatever the
  /// school had set. 0586 does refuse the write, so this is the difference
  /// between a sentence and a raw Postgres exception after a file has been
  /// chosen and uploaded.
  String? get _grantRefusal =>
      parentWriteRefusal('parent_documents', 'sending documents in');

  /// Certificates asked for during the showroom tour. Local, and the tour is
  /// the only place the chip is drawn — see [_issued].
  final Set<String> _requested = {};

  void _toast(String s) =>
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s)));

  DocState _stateOf(SchoolDoc d) =>
      _sent.containsKey(d.name) ? DocState.submitted : d.state;

  ({String label, Tone tone, IconData icon}) _badge(DocState s) => switch (s) {
    DocState.onFile => (
      label: 'On file',
      tone: Tone.success,
      icon: Icons.check,
    ),
    DocState.submitted => (
      label: 'With the office',
      tone: Tone.info,
      icon: Icons.schedule,
    ),
    DocState.needed => (
      label: 'Needed',
      tone: Tone.warning,
      icon: Icons.priority_high,
    ),
    DocState.notRequired => (
      label: 'Not needed',
      tone: Tone.neutral,
      icon: Icons.remove,
    ),
    DocState.issuable => (
      label: 'On request',
      tone: Tone.info,
      icon: Icons.download_outlined,
    ),
  };

  /// Send a paper in — for real.
  ///
  /// The bytes go to `student-docs` with a declared content type (an upload
  /// with none is sent as `application/octet-stream`, which the bucket's
  /// allow-list refuses, naming a type the family never chose). The checklist
  /// row is then moved by `record_my_childs_document` (0586) rather than by an
  /// UPDATE — a guardian's update matches zero rows and PostgREST calls that
  /// success, so the file would land and the checklist would not move.
  Future<void> _upload(SchoolDoc d) async {
    if (_app.isShowroom) {
      _toast('Sign in to send a document to your school.');
      return;
    }
    final studentId = _app.child.id;
    if (studentId == null) {
      _toast('The child’s record is still loading — try again in a moment.');
      return;
    }
    final year = _yearRefusal;
    if (year != null) {
      _toast(year);
      return;
    }
    // Checked here as well as on the control, because the grants can land
    // after the first frame and a card drawn before they did must not become
    // a write.
    final grant = _grantRefusal;
    if (grant != null) {
      _toast(grant);
      return;
    }
    // The checklist on screen must belong to the child the band is showing
    // now. Without this the row came from the sibling's list and
    // `record_my_childs_document` filed the paper against the wrong child.
    if (liveDocsFor != studentId) {
      _toast('Reading ${_app.child.first}’s file — try again in a moment.');
      return;
    }
    try {
      final files = await FilePicker.pickFiles(
        type: FileType.custom,
        allowedExtensions: studentDocExtensions,
      );
      if (files.isEmpty) return;
      final file = files.single;
      final bytes = await file.readAsBytes();
      if (!mounted) return;

      setState(() => _sending = d.name);
      final row = _liveDocRows[d.name];
      if (row == null) {
        setState(() => _sending = null);
        _toast('The school is not asking for “${d.name}”.');
        return;
      }

      final message = await Portal.uploadDocument(
        doc: row,
        studentId: studentId,
        fileName: file.name,
        bytes: bytes,
      );
      if (!mounted) return;
      setState(() => _sending = null);
      if (message != null) {
        _toast(message);
        return;
      }
      setState(() => _sent[d.name] = file.name);
      _toast(
        '${file.name} sent — the office will check it against the original',
      );
      await loadChildDocuments();
      if (mounted) setState(() {});
    } catch (_) {
      if (mounted) {
        setState(() => _sending = null);
        _toast('Could not open the file picker.');
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    // The page reads one child's file, so it has to rebuild when the chip
    // switches child — it used to read AppState.I directly and sit still.
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) {
        // The chip can switch child under us; the checklist follows. It used
        // to load from `initState` only, so the header changed and the list
        // stood still — and the next upload went to the wrong child.
        if (!_app.isShowroom &&
            _app.child.id != null &&
            _loadedFor != _app.child.id) {
          WidgetsBinding.instance.addPostFrameCallback((_) => _load());
        }

        final kid = _app.child;
        final needed = _docs
            .where((d) => _stateOf(d) == DocState.needed)
            .toList();
        final held = _docs
            .where(
              (d) =>
                  _stateOf(d) == DocState.onFile ||
                  _stateOf(d) == DocState.submitted,
            )
            .toList();
        // Still listed at the foot: the web shows them with the settled rows.
        // Only the NOT NEEDED count, which the web does not show, was dropped.
        final other = _docs
            .where((d) => _stateOf(d) == DocState.notRequired)
            .toList();

        return SRScaffold(
          header: PageHead(
            title: 'Documents',
            sub: '${kid.name} · admission file',
            glyph: 'documents',
          ),
          dock: parentDock,
          children: [
            SRCard(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 13),
              child: Row(
                children: [
                  _figure(c, 'ON FILE', '${held.length}', Tone.success),
                  _vr(c),
                  _figure(
                    c,
                    'NEEDED',
                    '${needed.length}',
                    needed.isEmpty ? Tone.neutral : Tone.warning,
                  ),
                  // "ON REQUEST" counted [_issued] — four Dart constants — so a
                  // live family's third figure was the same 3 whatever their
                  // school asks for. It became "NOT NEEDED", a count of
                  // 'not_required' and 'waived' rows — statuses the school's
                  // checklist does not have (pending, soft copy, collected),
                  // so it read 0 for everybody. Live families get the two
                  // figures that are real; the tour keeps its own third.
                  if (_app.isShowroom) ...[
                    _vr(c),
                    _figure(
                      c,
                      'ON REQUEST',
                      '${_issued.where((d) => d.available).length}',
                      Tone.info,
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 14),

            // A read in flight is not an absence: without this the three
            // figures read 0 · 0 · 0 over a file the office has, which is a
            // figure rather than a loading state.
            if (_reading) ...[
              SRCard(
                padding: const EdgeInsets.symmetric(
                  horizontal: 18,
                  vertical: 22,
                ),
                child: Center(
                  child: Text(
                    'Reading ${kid.first}’s file…',
                    style: TextStyle(fontSize: 12.5, color: c.faint),
                  ),
                ),
              ),
              const SizedBox(height: 14),
            ] else if (liveDocsError != null && _docs.isEmpty) ...[
              SRCard(
                padding: const EdgeInsets.symmetric(
                  horizontal: 18,
                  vertical: 22,
                ),
                child: Center(
                  child: Text(
                    liveDocsError!,
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 12.5, color: c.muted),
                  ),
                ),
              ),
              const SizedBox(height: 14),
            ],

            // The school has not opened document upload to families. Its
            // own card, above the checklist, so the absence of every Send
            // button below it has a stated reason.
            if (_grantRefusal != null) ...[
              SRCard(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Icon(Icons.lock_outline, size: 17, color: c.faint),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        _grantRefusal!,
                        style: TextStyle(
                          fontSize: 12.5,
                          height: 1.5,
                          color: c.muted,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 14),
            ],

            // The year being looked at, named — the web prints the same
            // sentence above every portal page, and nothing may be sent in.
            if (_yearRefusal != null) ...[
              SRCard(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Icon(Icons.history, size: 17, color: c.faint),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        _yearRefusal!,
                        style: TextStyle(
                          fontSize: 12.5,
                          height: 1.5,
                          color: c.muted,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 14),
            ],

            // ── what is owed, first, because it is the only part that asks
            //    anything of the reader ──
            if (needed.isNotEmpty) ...[
              _sectionLabel(c, 'The school is waiting for'),
              for (final d in needed) ...[
                // No Send button in a year the family has left — nothing may
                // be written into one. The banner above says which year.
                _docCard(
                  c,
                  d,
                  action: _yearRefusal == null && _grantRefusal == null
                      ? _uploadButton(c, d)
                      : null,
                ),
                const SizedBox(height: 11),
              ],
              const SizedBox(height: 4),
            ],

            _sectionLabel(c, 'On file for ${kid.first}'),
            SRCard(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
              child: Column(
                children: [
                  for (final (i, d) in held.indexed) ...[
                    if (i > 0) Container(height: 1, color: c.hairline),
                    _heldRow(c, d),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 14),

            // Not on the web's Documents page; app-only (`web_parity.dart`).
            if (appOnlyExtras) ...[
            _sectionLabel(c, 'Certificates the school issues'),
            if (_app.isShowroom)
              SRCard(
                padding: const EdgeInsets.symmetric(
                  horizontal: 16,
                  vertical: 4,
                ),
                child: Column(
                  children: [
                    for (final (i, d) in _issued.indexed) ...[
                      if (i > 0) Container(height: 1, color: c.hairline),
                      _issuedRow(c, d),
                    ],
                  ],
                ),
              )
            else
              // Blank, and saying why. The four rows that used to sit here
              // were fixtures with invented delivery times, and the Request
              // button under them wrote nothing at all while telling the
              // family the office had been told. Naming the limit is the
              // honest version of that; see [_issued].
              SRCard(
                padding: const EdgeInsets.fromLTRB(14, 13, 14, 13),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Icon(
                      Icons.workspace_premium_outlined,
                      size: 17,
                      color: c.faint,
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        // It said the app could not list signed certificates,
                        // while Fees → Fee Certificate does exactly that.
                        'Certificates — bonafide, conduct, a fee-payment '
                        'certificate for your tax return — are issued by the '
                        'office; ask there for a new one. Fee certificates '
                        'already signed are under Fees → Fee Certificate.',
                        style: TextStyle(
                          fontSize: 11.5,
                          height: 1.5,
                          color: c.muted,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            const SizedBox(height: 14),
            ],

            if (other.isNotEmpty) ...[
              SRCard(
                padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
                child: Column(
                  children: [
                    for (final d in other)
                      Row(
                        children: [
                          Icon(
                            Icons.remove_circle_outline,
                            size: 16,
                            color: c.faint,
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Text(
                              '${d.name} — ${d.note.toLowerCase()}',
                              style: TextStyle(
                                fontSize: 11.5,
                                height: 1.4,
                                color: c.faint,
                              ),
                            ),
                          ),
                        ],
                      ),
                  ],
                ),
              ),
              const SizedBox(height: 14),
            ],

            SRCard(
              padding: const EdgeInsets.fromLTRB(14, 13, 14, 13),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Icon(Icons.info_outline, size: 17, color: c.faint),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      'A paper sent from here reaches the admission desk, which '
                      'verifies it by hand — it stays “with the office” until '
                      'someone there has seen it. Originals still have to be '
                      'shown at the desk once.',
                      style: TextStyle(
                        fontSize: 11.5,
                        height: 1.5,
                        color: c.muted,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
        );
      },
    );
  }

  // ── pieces ──

  Widget _vr(SRColors c) => Container(width: 1, height: 36, color: c.hairline);

  Widget _figure(SRColors c, String label, String value, Tone tone) => Expanded(
    child: Column(
      children: [
        Text(
          label,
          style: TextStyle(
            fontSize: 9.5,
            fontWeight: FontWeight.w600,
            letterSpacing: 0.7,
            color: c.faint,
          ),
        ),
        const SizedBox(height: 3),
        Text(
          value,
          style: TextStyle(
            fontSize: 21,
            fontWeight: FontWeight.w700,
            height: 1.1,
            color: c.tone[tone],
          ),
        ),
      ],
    ),
  );

  Widget _sectionLabel(SRColors c, String text) => Padding(
    padding: const EdgeInsets.only(left: 4, bottom: 8),
    child: Row(
      children: [
        KLabel(text),
        const SizedBox(width: 8),
        Expanded(child: Container(height: 1, color: c.hairline)),
      ],
    ),
  );

  Widget _docCard(SRColors c, SchoolDoc d, {Widget? action}) {
    final st = _stateOf(d);
    final b = _badge(st);
    return SRCard(
      accent: st == DocState.needed ? c.tone[Tone.warning] : null,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  d.name,
                  style: const TextStyle(
                    fontSize: 14.5,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Pill(b.label, tone: b.tone, dot: st == DocState.needed),
            ],
          ),
          const SizedBox(height: 5),
          Text(
            d.note,
            style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted),
          ),
          if (action != null) ...[const SizedBox(height: 12), action],
        ],
      ),
    );
  }

  Widget _uploadButton(SRColors c, SchoolDoc d) {
    final busy = _sending == d.name;
    return Row(
      children: [
        Expanded(
          child: BrandButton(
            busy ? 'Sending…' : 'Send a photo or PDF',
            icon: busy ? Icons.hourglass_empty : Icons.upload_outlined,
            onTap: busy ? null : () => _upload(d),
          ),
        ),
      ],
    );
  }

  /// Whether this row may be sent in again.
  ///
  /// ── A copy already sent could not be replaced ────────────────────────
  /// `_uploadButton` had exactly one call site: the `needed` loop. Everything
  /// in the held group — a copy with the office (`soft_copy`) as well as an
  /// original the office has seen (`collected`) — came through [_heldRow],
  /// which offered a View chip or a status pill and no way to send anything.
  /// So the commonest correction a family is asked to make, "that photo is
  /// blurred, send a clearer one", had no route on the phone at all: the only
  /// list the row appears on is this one, and they had to find a browser.
  ///
  /// The web offers upload on every row except `collected`, and relabels it
  /// "Replace copy" when a file is already there, with the reason in the
  /// source: "a clearer scan of a blurred one is worth having".
  ///
  /// Only the `submitted` state here, which is `soft_copy` — the office has a
  /// COPY and has not checked it against the original. `onFile` is
  /// `collected` or `verified`, where somebody has seen the original and a
  /// fresh photograph changes nothing. That is a strictly smaller set than
  /// the browser's, which is the safe direction for a divergence to run.
  bool _canReplace(SchoolDoc d) =>
      !_app.isShowroom &&
      _stateOf(d) == DocState.submitted &&
      _yearRefusal == null &&
      _grantRefusal == null &&
      _liveDocRows[d.name] != null;

  Widget _heldRow(SRColors c, SchoolDoc d) {
    final st = _stateOf(d);
    final b = _badge(st);
    final sentName = _sent[d.name];
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 11),
      child: Row(
        children: [
          NavChip(icon: b.icon, tone: b.tone, size: 38, radius: 12),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  d.name,
                  style: const TextStyle(
                    fontSize: 13.5,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                Text(
                  sentName != null
                      ? 'Sent from this device · $sentName'
                      : '${d.note}${d.fileNote.isEmpty ? '' : ' · ${d.fileNote}'}',
                  maxLines: 2,
                  style: TextStyle(fontSize: 11.5, height: 1.4, color: c.muted),
                ),
              ],
            ),
          ),
          const SizedBox(width: 8),
          if (_canView(d))
            GestureDetector(
              onTap: _opening == d.name ? null : () => _openDoc(d),
              child: Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 11,
                  vertical: 7,
                ),
                decoration: BoxDecoration(
                  color: c.toneBg[Tone.brand],
                  borderRadius: BorderRadius.circular(11),
                ),
                child: Text(
                  _opening == d.name ? 'Opening…' : 'View',
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    color: c.tone[Tone.brand],
                  ),
                ),
              ),
            )
          else
            Pill(b.label, tone: b.tone),
          // Send a clearer copy — see [_canReplace]. After the pill rather than
          // instead of it, because "With the office" is still the state and the
          // replace is an action on it.
          if (_canReplace(d)) ...[
            const SizedBox(width: 7),
            GestureDetector(
              onTap: _sending == d.name ? null : () => _upload(d),
              child: Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 11,
                  vertical: 7,
                ),
                decoration: BoxDecoration(
                  color: c.canvas,
                  borderRadius: BorderRadius.circular(11),
                  border: Border.all(color: c.hairline),
                ),
                child: Text(
                  _sending == d.name ? 'Sending…' : 'Replace copy',
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    color: c.muted,
                  ),
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }

  /// Whether this row has something to open, and this login may.
  ///
  /// Three conditions, none of which the old chip asked. The `print` grant,
  /// because the web's Download is drawn on `parent_documents:print` and a
  /// school that withheld it still got the control here. A `file_url`,
  /// because `collected` means the office has SEEN the original and may hold
  /// no scan at all — a View over nothing is the same decoration by another
  /// route. And the showroom, which has no bucket.
  bool _canView(SchoolDoc d) {
    if (_app.isShowroom) return false;
    if (_stateOf(d) != DocState.onFile) return false;
    if (!_app.can('parent_documents', 'print')) return false;
    final path = _liveDocRows[d.name]?.fileUrl;
    return path != null && path.isNotEmpty;
  }

  /// Open a document the office holds, through a link signed on demand.
  ///
  /// The chip's entire handler used to be `_toast('Opening ${d.name}…')` —
  /// a parent tapped View on their child's birth certificate, read the
  /// sentence, and nothing ever opened. There was no error and no retry. The
  /// signing was already written and correct (`Portal.documentLink`); nothing
  /// called it. The web does the same thing through
  /// `downloadMyChildsDocument`, which signs a five-minute URL and opens it.
  Future<void> _openDoc(SchoolDoc d) async {
    final path = _liveDocRows[d.name]?.fileUrl;
    if (path == null || path.isEmpty) return;
    setState(() => _opening = d.name);
    final url = await Portal.documentLink(path);
    if (!mounted) return;
    setState(() => _opening = null);
    if (url == null) {
      _toast('Could not open ${d.name} just now.');
      return;
    }
    if (!await launchUrl(
      Uri.parse(url),
      mode: LaunchMode.externalApplication,
    )) {
      if (mounted) _toast('Nothing on this phone could open ${d.name}.');
    }
  }

  Widget _issuedRow(SRColors c, SchoolDoc d) {
    final asked = _requested.contains(d.name);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 11),
      child: Row(
        children: [
          NavChip(
            icon: d.available ? Icons.download_outlined : Icons.lock_outline,
            tone: d.available ? Tone.info : Tone.neutral,
            size: 38,
            radius: 12,
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  d.name,
                  style: TextStyle(
                    fontSize: 13.5,
                    fontWeight: FontWeight.w600,
                    color: d.available ? c.ink : c.muted,
                  ),
                ),
                Text(
                  '${d.note} · ${d.issuedNote}',
                  maxLines: 2,
                  style: TextStyle(fontSize: 11.5, height: 1.4, color: c.faint),
                ),
              ],
            ),
          ),
          const SizedBox(width: 8),
          GestureDetector(
            onTap: !d.available
                ? null
                : () {
                    setState(() => _requested.add(d.name));
                    // The tour's own chip. It used to say "Asked for — the
                    // office will put it in Messages" to live families too,
                    // which nothing in this app could make true.
                    _toast('Demo data — no request was sent to a school');
                  },
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 7),
              decoration: BoxDecoration(
                color: !d.available
                    ? c.toneBg[Tone.neutral]
                    : asked
                    ? c.toneBg[Tone.success]
                    : c.toneBg[Tone.info],
                borderRadius: BorderRadius.circular(11),
              ),
              child: Text(
                !d.available ? 'Locked' : (asked ? 'Asked' : 'Request'),
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: !d.available
                      ? c.faint
                      : asked
                      ? c.tone[Tone.success]
                      : c.tone[Tone.info],
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

// ═════════════════════════ Help Desk ═════════════════════════

/// The five desks a question can land on. Routing it at the point of asking
/// is what stops "my question" tickets sitting in the wrong queue.
const _hdCategories = [
  'Fees',
  'Transport',
  'Academics',
  'Certificates',
  'Other',
];

/// Asked so often that answering them here empties part of the queue.
const _hdFaq = [
  (
    'When do winter uniforms start?',
    'From the first Monday after the Diwali break. The full-sleeve shirt and '
        'the blazer are both optional until December.',
  ),
  (
    'How do I get a duplicate ID card?',
    'Raise a question below under Certificates. A replacement costs ₹120 and '
        'is added to the next instalment.',
  ),
  (
    'Can I pay fees in parts?',
    'Each instalment has to be settled in full, but the school setting that '
        'governs this is on the Fees page — untick a line to leave it for later.',
  ),
];

class HelpdeskScreen extends StatefulWidget {
  const HelpdeskScreen({super.key});
  @override
  State<HelpdeskScreen> createState() => _HelpdeskScreenState();
}

class _HelpdeskScreenState extends State<HelpdeskScreen> {
  final subject = TextEditingController();
  final detail = TextEditingController();
  final _search = TextEditingController();
  final _files = <DeskPick>[];
  String _category = 'Fees';
  String _lens = 'all';
  int? _openFaq;
  bool _asking = false;

  /* ── The live half ──────────────────────────────────────────────────────
   * Everything below is null and empty in the showroom, which has no school
   * to read a ticket from and draws `_app.tickets` instead. A signed-in
   * family reads and writes the real `tickets` table: same screen, same
   * markup, a different source.
   */
  List<DeskTicket> _live = const [];
  List<DeskStatus> _statuses = const [];
  List<DeskQueue> _queues = const [];
  DeskQueue? _queue;
  String? _queueCategoryId;
  bool _loading = false, _sending = false;

  @override
  void initState() {
    super.initState();
    _search.addListener(() => setState(() {}));
    if (!_app.isShowroom) _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final tickets = await Desk.tickets();
    final statuses = await Desk.statuses();
    final queues = await Desk.queues(forParents: true);
    if (!mounted) return;
    setState(() {
      _live = tickets;
      _statuses = statuses;
      _queues = queues;
      _queue ??= queues.isEmpty ? null : queues.first;
      _loading = false;
    });
  }

  /// Finished — asked of the school's own status row, never of the word.
  /// A school may rename "Closed" to "Settled"; `is_terminal` is the fact.
  bool _settled(DeskTicket t) =>
      _statuses.where((s) => s.slug == t.status).firstOrNull?.isTerminal ??
      false;

  /// The three figures at the top of this screen, mapped onto a status list
  /// the school configures: nobody has written back yet, somebody has, and
  /// it is finished.
  bool _waitingOn(DeskTicket t) => !_settled(t) && t.replyCount == 0;
  bool _answeredOn(DeskTicket t) => !_settled(t) && t.replyCount > 0;

  bool _inLensLive(DeskTicket t) => switch (_lens) {
    'open' => _waitingOn(t),
    'answered' => _answeredOn(t),
    'closed' => _settled(t),
    _ => true,
  };

  /// The desks the ask-form offers: the school's parent-facing queues when
  /// there is a session, the fixture list in the showroom. Built as one
  /// shape so the chips below keep a single piece of markup.
  List<({String label, bool on, VoidCallback pick})> get _desks =>
      _app.isShowroom
      ? [
          for (final k in _hdCategories)
            (
              label: k,
              on: _category == k,
              pick: () => setState(() => _category = k),
            ),
        ]
      : [
          for (final q in _queues)
            (
              label: q.name,
              on: _queue?.id == q.id,
              pick: () => setState(() {
                _queue = q;
                _queueCategoryId = null;
              }),
            ),
        ];

  /// A year the family has left is readable and not writable — the portal's
  /// rule on every other parent screen, and the one this one did not have.
  ///
  /// `_send` went straight to `Desk.raiseAsFamily` with `studentId:
  /// _app.child.id`, which is the row the child list filtered by
  /// `activeYearId` — so a parent who switched the year to check last
  /// session's attendance and then asked a question filed it against an
  /// enrolment the child has been promoted out of. `Desk.raiseAsFamily` has
  /// no year check and nothing on `tickets` enforces one:
  /// `trg_tickets_stamp_session` RECORDS the session rather than restricting
  /// it (0547). So the ticket landed in a queue stamped with last year's
  /// session — the web's own refusal calls it "a row no clerk will ever look
  /// for" — and the family got a number and an answer that never came.
  String? get _yearRefusal => _app.isShowroom
      ? null
      : ParentForms.readOnlyYearRefusal('ask the school something');

  /// The `edit` half of `parent_helpdesk` — see [parentWriteRefusal]. The web
  /// suppresses the whole ask-form on `mayRaise`.
  String? get _grantRefusal =>
      parentWriteRefusal('parent_helpdesk', 'the help desk');

  Future<void> _send() async {
    final q = _queue;
    if (q == null) {
      _toast('The school is not taking questions here at the moment');
      return;
    }
    // Both checked here as well as on the control: the grants and the year
    // can land after the form was opened.
    final year = _yearRefusal;
    if (year != null) {
      _toast(year);
      return;
    }
    final grant = _grantRefusal;
    if (grant != null) {
      _toast(grant);
      return;
    }
    if (subject.text.trim().length < 5) {
      _toast('Say in a line what this is about');
      return;
    }
    // ── The body is required, as it is in the browser ────────────────────
    //
    // `raiseFamilyTicketSchema` enforces `description` min 10 with this exact
    // sentence, and `raiseFamilyTicket` parses against it before touching the
    // table. The phone checked the SUBJECT only and passed `detail.text`
    // straight through, and the table is no backstop either: `description` is
    // a plain nullable `text` with no CHECK, while `subject` carries
    // `tickets_subject_sane` (0547).
    //
    // So tickets arrived at the desk with a five-word subject and no body,
    // which is the thing the web's minimum exists to prevent: the clerk then
    // has to ring the family to find out what the complaint actually is. And
    // the app's own thread screen hides the description block when it is
    // blank (`desk_screens.dart`), so the family could not even see that they
    // had sent nothing.
    if (detail.text.trim().length < 10) {
      _toast('Tell the school what happened — a line or two is enough');
      return;
    }
    setState(() => _sending = true);
    final res = await Desk.raiseAsFamily(
      queue: q,
      subject: subject.text,
      description: detail.text,
      categoryId: _queueCategoryId,
      // The child the switcher is on. A family's ticket is about a child by
      // construction, and asking a parent of three to name one twice is how
      // it gets filed against the wrong one.
      studentId: _app.child.id,
    );
    if (!mounted) return;
    if (res.error != null) {
      setState(() => _sending = false);
      _toast(res.error!);
      return;
    }
    // The question exists now, so its files have somewhere to go. One that
    // fails does not unsend the question — it is said, and the parent can add
    // it from the conversation.
    final problems = res.ticketId == null || _files.isEmpty
        ? const <String>[]
        : await uploadDeskFiles(res.ticketId!, _files);
    if (!mounted) return;
    subject.clear();
    detail.clear();
    setState(() {
      _sending = false;
      _files.clear();
      _asking = false;
    });
    await _load();
    if (!mounted) return;
    final no = res.ticketNo ?? 'the office has it';
    _toast(problems.isEmpty
        ? 'Sent — $no'
        : problems.length == 1
        ? 'Sent — $no. ${problems.first}'
        : 'Sent — $no. ${problems.length} files could not be attached; add them from the conversation.');
  }

  Future<void> _openThread(DeskTicket t) async {
    await Navigator.of(context).push(
      MaterialPageRoute(builder: (_) => TicketThreadScreen(ticketId: t.id)),
    );
    if (mounted) await _load();
  }

  @override
  void dispose() {
    subject.dispose();
    detail.dispose();
    _search.dispose();
    super.dispose();
  }

  bool _inLens(Ticket t) => switch (_lens) {
    'open' => t.status == 'Open',
    'answered' => t.status == 'Answered',
    'closed' => t.status == 'Closed',
    _ => true,
  };

  Tone _toneOf(String status) => switch (status) {
    'Answered' => Tone.success,
    'Closed' => Tone.neutral,
    _ => Tone.warning,
  };

  void _toast(String s) =>
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s)));

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) {
        final showroom = _app.isShowroom;

        // The fixtures, which only the showroom draws…
        final all = _app.tickets;
        final shown = all.where(_inLens).toList();
        // …and the real ones.
        final liveShown = _live
            .where((t) => _inLensLive(t) && ticketMatches(t, _search.text))
            .toList()
          ..sort((a, b) => b.updatedAt.compareTo(a.updatedAt));

        final open = showroom
            ? all.where((t) => t.status == 'Open').length
            : _live.where(_waitingOn).length;
        final answered = showroom
            ? all.where((t) => t.status == 'Answered').length
            : _live.where(_answeredOn).length;
        final closed = showroom
            ? all.where((t) => t.status == 'Closed').length
            : _live.where(_settled).length;

        return SRScaffold(
          header: const PageHead(
            title: 'Help Desk',
            sub: 'Ask the school something, and see the answer',
            glyph: 'ticket',
          ),
          dock: parentDock,
          children: [
            SRCard(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 13),
              child: Row(
                children: [
                  _figure(c, 'WAITING', '$open', Tone.warning, 'open'),
                  _vr(c),
                  _figure(c, 'ANSWERED', '$answered', Tone.success, 'answered'),
                  _vr(c),
                  _figure(c, 'CLOSED', '$closed', Tone.neutral, 'closed'),
                ],
              ),
            ),
            const SizedBox(height: 14),

            // ── answered before it is asked ──
            // Fixed text written into the app, not the school's own answers,
            // and the web's Help Desk has no such list. See `web_parity.dart`.
            if (appOnlyExtras) ...[
            _sectionLabel(c, 'Asked most often'),
            SRCard(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
              child: Column(
                children: [
                  for (final (i, q) in _hdFaq.indexed) ...[
                    if (i > 0) Container(height: 1, color: c.hairline),
                    GestureDetector(
                      behavior: HitTestBehavior.opaque,
                      onTap: () =>
                          setState(() => _openFaq = _openFaq == i ? null : i),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(vertical: 13),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    q.$1,
                                    style: const TextStyle(
                                      fontSize: 13,
                                      fontWeight: FontWeight.w600,
                                    ),
                                  ),
                                ),
                                AnimatedRotation(
                                  turns: _openFaq == i ? 0.25 : 0,
                                  duration: const Duration(milliseconds: 150),
                                  child: Icon(
                                    Icons.chevron_right,
                                    size: 17,
                                    color: c.faint,
                                  ),
                                ),
                              ],
                            ),
                            if (_openFaq == i) ...[
                              const SizedBox(height: 7),
                              Text(
                                q.$2,
                                style: TextStyle(
                                  fontSize: 12.5,
                                  height: 1.5,
                                  color: c.muted,
                                ),
                              ),
                            ],
                          ],
                        ),
                      ),
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 14),
            ],

            // ── ask ──
            //
            // Suppressed outright where nothing may be raised, with the
            // reason in its place. The web does the same and picks between
            // the two reasons rather than disabling a control: a form a
            // family can fill in and not send is worse than no form, because
            // the refusal arrives after the typing.
            if (_yearRefusal != null || _grantRefusal != null)
              SRCard(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Icon(
                      _yearRefusal != null ? Icons.history : Icons.lock_outline,
                      size: 17,
                      color: c.faint,
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        _yearRefusal ?? _grantRefusal!,
                        style: TextStyle(
                          fontSize: 12.5,
                          height: 1.5,
                          color: c.muted,
                        ),
                      ),
                    ),
                  ],
                ),
              )
            else
              SRCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    GestureDetector(
                      behavior: HitTestBehavior.opaque,
                      onTap: () => setState(() => _asking = !_asking),
                      child: Row(
                        children: [
                          const NavChip(
                            icon: Icons.edit_outlined,
                            tone: Tone.warning,
                            size: 38,
                            radius: 12,
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                const Text(
                                  'Ask the school something',
                                  style: TextStyle(
                                    fontSize: 14.5,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                                Text(
                                  'The office answers in school hours',
                                  style: TextStyle(
                                    fontSize: 11.5,
                                    color: c.faint,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          AnimatedRotation(
                            turns: _asking ? 0.25 : 0,
                            duration: const Duration(milliseconds: 150),
                            child: Icon(
                              Icons.chevron_right,
                              size: 18,
                              color: c.faint,
                            ),
                          ),
                        ],
                      ),
                    ),
                    if (_asking) ...[
                      const SizedBox(height: 14),
                      // Routed at the point of asking, so it reaches the right desk.
                      KLabel('Which desk'),
                      const SizedBox(height: 8),
                      if (!showroom && _queues.isEmpty)
                        Text(
                          _loading
                              ? 'Finding the school’s desks…'
                              : 'The school is not taking questions through the app '
                                    'at the moment. The office can open a desk to '
                                    'families under Settings → Help desk.',
                          style: TextStyle(
                            fontSize: 12.5,
                            height: 1.45,
                            color: c.muted,
                          ),
                        ),
                      Wrap(
                        spacing: 7,
                        runSpacing: 7,
                        children: [
                          for (final d in _desks)
                            GestureDetector(
                              onTap: d.pick,
                              child: AnimatedContainer(
                                duration: const Duration(milliseconds: 130),
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 12,
                                  vertical: 7,
                                ),
                                decoration: BoxDecoration(
                                  gradient: d.on
                                      ? LinearGradient(
                                          colors: [c.brandSolid, c.brandSolid2],
                                        )
                                      : null,
                                  color: d.on ? null : c.canvas,
                                  borderRadius: BorderRadius.circular(999),
                                  border: Border.all(
                                    color: d.on
                                        ? Colors.transparent
                                        : c.hairline,
                                  ),
                                ),
                                child: Text(
                                  d.label,
                                  style: TextStyle(
                                    fontSize: 12,
                                    fontWeight: FontWeight.w600,
                                    color: d.on ? Colors.white : c.muted,
                                  ),
                                ),
                              ),
                            ),
                        ],
                      ),
                      // What it is about, within that desk — only when the school
                      // has named any. An empty row of chips is worse than none.
                      if (!showroom &&
                          (_queue?.categories ?? const []).isNotEmpty) ...[
                        const SizedBox(height: 11),
                        const KLabel('What it is about'),
                        const SizedBox(height: 8),
                        Wrap(
                          spacing: 7,
                          runSpacing: 7,
                          children: [
                            for (final cat in _queue!.categories)
                              GestureDetector(
                                onTap: () => setState(
                                  () => _queueCategoryId =
                                      _queueCategoryId == cat.id
                                      ? null
                                      : cat.id,
                                ),
                                child: AnimatedContainer(
                                  duration: const Duration(milliseconds: 130),
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 12,
                                    vertical: 7,
                                  ),
                                  decoration: BoxDecoration(
                                    color: c.canvas,
                                    borderRadius: BorderRadius.circular(999),
                                    border: Border.all(
                                      color: _queueCategoryId == cat.id
                                          ? c.brandSolid
                                          : c.hairline,
                                      width: 1.5,
                                    ),
                                  ),
                                  child: Text(
                                    cat.name,
                                    style: TextStyle(
                                      fontSize: 12,
                                      fontWeight: FontWeight.w600,
                                      color: _queueCategoryId == cat.id
                                          ? c.brandInk
                                          : c.muted,
                                    ),
                                  ),
                                ),
                              ),
                          ],
                        ),
                      ],
                      const SizedBox(height: 13),
                      _field(c, subject, 'In one line, what is it about?'),
                      const SizedBox(height: 9),
                      // No longer "(optional)" — see the minimum in [_send]. The
                      // web's own label for this field is "What happened".
                      _field(
                        c,
                        detail,
                        'What happened — a line or two is enough',
                        lines: 3,
                      ),
                      // The showroom has no ticket to hang a file on.
                      if (!showroom) ...[
                        const SizedBox(height: 12),
                        DeskAttachmentPicker(
                          files: _files,
                          enabled: !_sending,
                          onAdd: (f) => setState(() => _files.add(f)),
                          onRemove: (i) => setState(() => _files.removeAt(i)),
                        ),
                      ],
                      const SizedBox(height: 12),
                      BrandButton(
                        _sending
                            ? (_files.isEmpty ? 'Sending…' : 'Sending and uploading…')
                            : 'Send to the office',
                        icon: Icons.send,
                        onTap: () {
                          if (!showroom) {
                            if (!_sending) _send();
                            return;
                          }
                          if (subject.text.trim().isEmpty) {
                            _toast('A one-line subject is needed');
                            return;
                          }
                          _app.raiseTicket(
                            subject.text,
                            category: _category,
                            body: detail.text,
                          );
                          subject.clear();
                          detail.clear();
                          setState(() => _asking = false);
                        },
                      ),
                    ],
                  ],
                ),
              ),
            const SizedBox(height: 14),

            _sectionLabel(
              c,
              _lens == 'all' ? 'Your questions' : 'Your questions · $_lens',
            ),
            if (!showroom && _live.length > 3) ...[
              TicketSearchField(
                controller: _search,
                hint: 'Search your questions',
              ),
              const SizedBox(height: 10),
            ],
            if (!showroom && _loading)
              const Center(
                child: Padding(
                  padding: EdgeInsets.all(28),
                  child: CircularProgressIndicator(),
                ),
              )
            else if (showroom ? shown.isEmpty : liveShown.isEmpty)
              SRCard(
                padding: const EdgeInsets.symmetric(
                  horizontal: 18,
                  vertical: 26,
                ),
                child: Column(
                  children: [
                    Icon(Icons.inbox_outlined, size: 30, color: c.faint),
                    const SizedBox(height: 10),
                    Text(
                      _search.text.trim().isNotEmpty
                          ? 'Nothing matches'
                          : _lens == 'all'
                          ? 'You have not asked anything yet'
                          : 'Nothing in this state',
                      style: const TextStyle(
                        fontSize: 14.5,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      'Anything you ask shows here with the answer under it.',
                      textAlign: TextAlign.center,
                      style: TextStyle(fontSize: 12.5, color: c.muted),
                    ),
                    if (_lens != 'all' || _search.text.isNotEmpty) ...[
                      const SizedBox(height: 14),
                      BrandButton(
                        'Show every question',
                        ghost: true,
                        onTap: () {
                          _search.clear();
                          setState(() => _lens = 'all');
                        },
                      ),
                    ],
                  ],
                ),
              )
            else if (showroom)
              for (final t in shown) ...[
                _ticketCard(c, t),
                const SizedBox(height: 12),
              ]
            else
              TicketRowList(
                children: [
                  for (final t in liveShown)
                    TicketRow(
                      ticket: t,
                      statuses: _statuses,
                      onTap: () => _openThread(t),
                    ),
                ],
              ),
          ],
        );
      },
    );
  }

  // ── pieces ──

  Widget _vr(SRColors c) => Container(width: 1, height: 36, color: c.hairline);

  Widget _figure(
    SRColors c,
    String label,
    String value,
    Tone tone,
    String lens,
  ) {
    final on = _lens == lens;
    return Expanded(
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () => setState(() => _lens = on ? 'all' : lens),
        child: Column(
          children: [
            Text(
              label,
              style: TextStyle(
                fontSize: 9.5,
                fontWeight: FontWeight.w600,
                letterSpacing: 0.7,
                color: c.faint,
              ),
            ),
            const SizedBox(height: 3),
            Text(
              value,
              style: TextStyle(
                fontSize: 21,
                fontWeight: FontWeight.w700,
                height: 1.1,
                color: c.tone[tone],
              ),
            ),
            const SizedBox(height: 3),
            AnimatedContainer(
              duration: const Duration(milliseconds: 160),
              height: 2.5,
              width: on ? 22 : 0,
              decoration: BoxDecoration(
                color: c.tone[tone],
                borderRadius: BorderRadius.circular(99),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _sectionLabel(SRColors c, String text) => Padding(
    padding: const EdgeInsets.only(left: 4, bottom: 8),
    child: Row(
      children: [
        KLabel(text),
        const SizedBox(width: 8),
        Expanded(child: Container(height: 1, color: c.hairline)),
      ],
    ),
  );

  Widget _field(
    SRColors c,
    TextEditingController ctl,
    String hint, {
    int lines = 1,
  }) => TextField(
    controller: ctl,
    maxLines: lines,
    style: const TextStyle(fontSize: 13.5),
    decoration: InputDecoration(
      hintText: hint,
      hintStyle: TextStyle(fontSize: 13, color: c.faint),
      filled: true,
      fillColor: c.canvas,
      isDense: true,
      contentPadding: const EdgeInsets.symmetric(horizontal: 13, vertical: 12),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: BorderSide(color: c.hairline),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: BorderSide(color: c.hairline),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: BorderSide(color: c.brandSolid, width: 1.5),
      ),
    ),
  );

  Widget _ticketCard(SRColors c, Ticket t) {
    final tone = _toneOf(t.status);
    return SRCard(
      accent: t.status == 'Open' ? c.tone[Tone.warning] : null,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              // The reference a parent reads out on the phone.
              Text(
                t.ref,
                style: TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w700,
                  letterSpacing: 0.4,
                  color: c.faint,
                ),
              ),
              const SizedBox(width: 7),
              Pill(t.category),
              const Spacer(),
              Pill(t.status, tone: tone, dot: t.status == 'Open'),
            ],
          ),
          const SizedBox(height: 7),
          Text(
            t.subject,
            style: const TextStyle(
              fontSize: 14,
              height: 1.3,
              fontWeight: FontWeight.w600,
            ),
          ),
          if (t.body.isNotEmpty) ...[
            const SizedBox(height: 4),
            Text(
              t.body,
              style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted),
            ),
          ],
          const SizedBox(height: 7),
          Text(
            t.status == 'Open'
                ? 'Opened ${t.opened} · waiting on the office'
                : 'Opened ${t.opened} · answered ${t.answeredOn}',
            style: TextStyle(fontSize: 11.5, color: c.faint),
          ),
          if (t.answer.isNotEmpty) ...[
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: c.canvas,
                borderRadius: BorderRadius.circular(13),
                border: Border(
                  left: BorderSide(color: c.tone[Tone.success]!, width: 3),
                ),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Icon(
                        Icons.support_agent,
                        size: 14,
                        color: c.tone[Tone.success],
                      ),
                      const SizedBox(width: 6),
                      Text(
                        'The office',
                        style: TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.w700,
                          color: c.tone[Tone.success],
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  Text(
                    t.answer,
                    style: TextStyle(fontSize: 12.5, height: 1.5, color: c.ink),
                  ),
                ],
              ),
            ),
          ],
          // The two moves a parent has once an answer lands. Without them a
          // ticket could only ever be closed by the office.
          if (t.status == 'Answered') ...[
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(
                  child: BrandButton(
                    'That helped',
                    ghost: true,
                    icon: Icons.check,
                    onTap: () {
                      _app.closeTicket(t);
                      _toast('Closed — thank you');
                    },
                  ),
                ),
                const SizedBox(width: 9),
                Expanded(
                  child: BrandButton(
                    'Still a problem',
                    ghost: true,
                    onTap: () {
                      _app.reopenTicket(t);
                      _toast('Reopened — the office has it again');
                    },
                  ),
                ),
              ],
            ),
          ],
        ],
      ),
    );
  }
}

// ═════════════════════════ Profile ═════════════════════════

class ProfileScreen extends StatefulWidget {
  const ProfileScreen({super.key});
  @override
  State<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends State<ProfileScreen> {
  /// The installed version, read from the phone.
  String _version = '';

  @override
  void initState() {
    super.initState();
    PackageInfo.fromPlatform()
        .then((info) {
          if (mounted) setState(() => _version = info.version);
        })
        .catchError((Object e) {
          debugPrint('[profile] could not read the package version: $e');
        });
  }

  void _toast(String s) =>
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s)));

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) {
        final kid = _app.child;
        final d = _app.d;
        final admission =
            _app.studentRecord(kid.id)?['admission_no']?.toString() ??
            (d.profile.isEmpty ? null : d.profile.first.$2);
        // A pupil signed in as themselves lands in this same shell — the
        // portal is one door for the family — so the page is about "you",
        // not about "your child": no relation, no child count, no switcher.
        final student = _isStudent;
        final silenced = _app.alertPrefs.entries
            .where((e) => AppState.showsAlertSwitch(e.key))
            .where((e) => !e.value)
            .map((e) => e.key)
            .toList();

        return SRScaffold(
          header: PageHead(
            title: student ? 'My profile' : 'Profile',
            sub: '${kid.name} · ${kid.klass}',
            glyph: 'students',
          ),
          dock: parentDock,
          dockIndex: 3,
          children: [
            ...recordGate(context),

            // ── the child this page is about ──
            SRCard(
              padding: const EdgeInsets.fromLTRB(16, 18, 16, 16),
              child: Row(
                children: [
                  Avatar(kid.initials, size: 60, hueShift: _app.childIndex + 1),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          kid.name,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 18,
                            fontWeight: FontWeight.w700,
                            letterSpacing: -0.2,
                          ),
                        ),
                        const SizedBox(height: 8),
                        // The live admission number when the record has answered,
                        // the fixture's otherwise — never both. `d.profile` is
                        // EMPTY under a real session, so it is checked before
                        // `.first` (which once took the whole screen down).
                        Wrap(
                          spacing: 6,
                          runSpacing: 6,
                          children: [
                            Pill(kid.klass, tone: Tone.brand),
                            if (admission != null)
                              Pill('Adm. $admission', tone: Tone.neutral),
                          ],
                        ),
                      ],
                    ),
                  ),
                  // No year pill here: `YearChip` in the app bar already reads
                  // `activeYear`, and a second copy of one fact is how one of
                  // them comes to be wrong.
                  if (!student && _app.children.length > 1) ...[
                    const SizedBox(width: 8),
                    GestureDetector(
                      onTap: () => showChildPicker(context),
                      child: Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 10,
                          vertical: 7,
                        ),
                        decoration: BoxDecoration(
                          borderRadius: BorderRadius.circular(999),
                          border: Border.all(
                            color: c.brandSolid.withValues(alpha: 0.5),
                          ),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(Icons.swap_horiz, size: 15, color: c.brandInk),
                            const SizedBox(width: 4),
                            Text(
                              'Switch',
                              style: TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w600,
                                color: c.brandInk,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 18),

            // ── account: first, because it is what a profile page is for ──
            _sectionLabel(c, 'Account'),
            // The account itself, named and switchable — the same popup the
            // app bar's avatar opens.
            SRCard(
              padding: const EdgeInsets.fromLTRB(14, 4, 14, 4),
              child: AccountRow(onTap: () => showAccountSheet(context)),
            ),
            const SizedBox(height: 10),

            // Who is signed in, off the account and `my_children().relation`
            // — never a literal (this once named "Priya Sharma · Mother" under
            // every login there has ever been).
            SRCard(
              padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      const Expanded(
                        child: Text(
                          'Your details',
                          style: TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ),
                      const Pill('Kept by the office', tone: Tone.neutral),
                    ],
                  ),
                  const SizedBox(height: 14),
                  _detailGrid(
                    c,
                    student
                        ? [
                            ('Name', kid.name, Icons.person_outline),
                            ('Sign-in', _signIn, Icons.alternate_email),
                            (
                              'Class',
                              kid.klass.isEmpty ? '—' : kid.klass,
                              Icons.class_outlined,
                            ),
                            (
                              'Admission no.',
                              admission ?? '—',
                              Icons.badge_outlined,
                            ),
                            ('School', _app.schoolName, Icons.school_outlined),
                            (
                              'Year',
                              _app.activeYear?.label ?? '—',
                              Icons.calendar_today_outlined,
                            ),
                          ]
                        : [
                            ('Name', _app.account.name, Icons.person_outline),
                            ('Relation', _relation(kid), Icons.family_restroom),
                            ('Sign-in', _signIn, Icons.alternate_email),
                            (
                              'Children',
                              !_app.isShowroom && _app.liveChildren.isEmpty
                                  ? '—'
                                  : '${_app.children.length} on this login',
                              Icons.child_care_outlined,
                            ),
                            ('School', _app.schoolName, Icons.school_outlined),
                            (
                              'Year',
                              _app.activeYear?.label ?? '—',
                              Icons.calendar_today_outlined,
                            ),
                          ],
                  ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Icon(Icons.lock_outline, size: 13, color: c.faint),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(
                          'Something wrong? Ask the school office to correct it.',
                          style: TextStyle(fontSize: 11.5, color: c.faint),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(height: 10),

            // The things a parent may change about their own login.
            SRCard(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
              child: Column(
                children: [
                  // The web profile's `PasswordCard`: the same `updateUser`
                  // call, the same refusals. The showroom has no account.
                  _row(
                    c,
                    Icons.key_outlined,
                    'Change password',
                    'Choose a new one — no code needed while signed in',
                    () => _app.isShowroom
                        ? _toast('Sign in to change a password')
                        : Navigator.of(context).pushNamed('/change-password'),
                    tone: Tone.brand,
                  ),
                  // The web's profile has no Alerts row; the bell is the way
                  // in. See `web_parity.dart`.
                  if (appOnlyExtras && _app.canRoute('/alerts')) ...[
                  _divider(c),
                  _row(
                    c,
                    Icons.notifications_none,
                    'Alerts',
                    '${_app.alerts.length} on this device',
                    () => Navigator.of(context).pushNamed('/alerts'),
                    tone: Tone.warning,
                  ),
                  ],
                  // Same login, more than one school: this is the way across.
                  if (_app.canSwitchDoor) ...[
                    _divider(c),
                    _row(
                      c,
                      Icons.swap_horiz,
                      'Switch school',
                      '${_app.schoolName} · ${_app.doors.length} open to you',
                      () => showAccountSheet(context),
                      tone: Tone.info,
                    ),
                  ],
                  // Only years this family actually has a child in. Not on a
                  // pupil's own login: the web's student portal has no year
                  // switcher.
                  if (_app.canSwitchYear &&
                      (appOnlyExtras || !_app.isStudentLogin)) ...[
                    _divider(c),
                    _row(
                      c,
                      Icons.calendar_month_outlined,
                      'Academic year',
                      _app.activeYear?.label ?? '—',
                      () => showYearPicker(context),
                      tone: Tone.success,
                    ),
                  ],
                  // Drawn as a door and only ever answered with a toast; the
                  // web's family portal has no theme setting. See
                  // `web_parity.dart`.
                  if (appOnlyExtras) ...[
                    _divider(c),
                    _row(
                      c,
                      Icons.brightness_6_outlined,
                      'Appearance',
                      'Follows your phone\'s light or dark setting',
                      () => _toast('Set in your phone settings'),
                      tone: Tone.neutral,
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 18),

            _sectionLabel(c, 'On file'),
            // A parent sees the record in the school's own arrangement
            // (Settings → Form fields → Student record), the same answer the
            // web's profile page renders. A student login, and the demo
            // shell's fixture, keep the plain `students` row.
            if (_app.child.id != null && !student)
              SchoolStudentRecord(studentId: _app.child.id!)
            else if (_app.child.id != null)
              // The Family group is off while the Guardians card below says
              // the same three names; with that card hidden (see
              // `web_parity.dart`) the record carries them itself.
              StudentRecord(studentId: _app.child.id, showFamily: !appOnlyExtras)
            else
              SRCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    for (final (k, v) in d.profile.skip(1)) _kv(c, k, v),
                  ],
                ),
              ),
            const SizedBox(height: 18),

            // Not on the web's profile, and its Call button only raised a
            // toast. The school's own record above already lists the
            // family. See `web_parity.dart`.
            if (appOnlyExtras) ...[
              _sectionLabel(
                c,
                student ? 'Your parents & guardians' : 'Guardians',
              ),
              _guardians(c, kid),
              const SizedBox(height: 18),
            ],

            // ── what the phone may interrupt you for ──
            _sectionLabel(c, 'Notifications'),
            SRCard(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
              child: Column(
                children: [
                  for (final (i, k) in _app.alertPrefs.keys.where(AppState.showsAlertSwitch).indexed) ...[
                    if (i > 0) Container(height: 1, color: c.hairline),
                    _toggleRow(c, k),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 8),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 4),
              // `setAlertPref` persists to the device and writes
              // `notification_preferences` (0525) for every bucket that names
              // a module; the rest are marked "This phone only" on their row.
              child: Text(
                silenced.isEmpty
                    ? 'Everything the school sends reaches this phone. Turning '
                          'one off stops the banner, the tray and the bell, and '
                          '— except on the rows marked "This phone only" — asks '
                          'the school to stop sending that kind of message by '
                          'email too. The pages themselves always keep their '
                          'records.'
                    : 'Silenced: ${silenced.join(', ')}. These stop showing as '
                          'a banner, in the tray and on the bell, and the school '
                          'is asked to stop sending them by email — except on '
                          'the rows marked "This phone only", where the message '
                          'still arrives. The pages themselves still have '
                          'everything.',
                style: TextStyle(fontSize: 11.5, height: 1.5, color: c.faint),
              ),
            ),
            const SizedBox(height: 18),

            _sectionLabel(c, 'About'),
            // The installed build, read from the phone. This was the literal
            // '1.0.0 · Android', on iPhones too.
            SRCard(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
              child: _row(
                c,
                Icons.info_outline,
                'App version',
                _version.isEmpty
                    ? 'Reading…'
                    : '$_version · ${Platform.isIOS ? 'iOS' : 'Android'}',
                null,
                tone: Tone.neutral,
              ),
            ),
            const SizedBox(height: 18),

            // Signs THIS account out and no other. Another login on the
            // phone stays signed in and the app lands in it.
            BrandButton(
              'Sign out',
              ghost: true,
              icon: Icons.logout,
              onTap: () async {
                final name = _app.account.name;
                final next = await _app.signOutAccount();
                if (!context.mounted) return;
                Navigator.of(
                  context,
                ).pushNamedAndRemoveUntil(next, (_) => false);
                if (next != '/login') {
                  ScaffoldMessenger.of(context).showSnackBar(
                    SnackBar(
                      content: Text(
                        '$name signed out · now in '
                        '${_app.account.name}',
                      ),
                    ),
                  );
                }
              },
            ),
            const SizedBox(height: 10),
            Center(
              child: Text(
                'A correction request goes to the office — records change there, not here.',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 12, color: c.faint),
              ),
            ),
          ],
        );
      },
    );
  }

  // ── pieces ──

  Widget _sectionLabel(SRColors c, String text) => Padding(
    padding: const EdgeInsets.only(left: 4, bottom: 8),
    child: Row(
      children: [
        KLabel(text),
        const SizedBox(width: 8),
        Expanded(child: Container(height: 1, color: c.hairline)),
      ],
    ),
  );

  Widget _kv(SRColors c, String k, String v) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 7),
    child: Row(
      children: [
        SizedBox(
          width: 118,
          child: Text(k, style: TextStyle(fontSize: 12.5, color: c.muted)),
        ),
        Expanded(
          child: Text(
            v,
            style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w500),
          ),
        ),
      ],
    ),
  );

  /// A guardian the family can actually reach — the row used to print the
  /// number and stop there.
  /// The adults the school holds against THIS child.
  ///
  /// Two things made the old card a fixture: it named Priya and Rajesh
  /// Sharma with two invented telephone numbers under every login there has
  /// ever been. The names come off the student's own record now
  /// (`father_name`, `mother_name`, `guardian_name`), and which of them is
  /// the person holding the phone comes from `my_children().relation`.
  ///
  /// ── Why there is only ever one number ────────────────────────────────
  /// `guardians_select` lets a login read the row where
  /// `profile_id = auth.uid()` and no other, so the OTHER parent's number is
  /// not the family's to see from here — it is the school's. The one number
  /// on the student's record is `guardian_phone`, and it is shown against
  /// the guardian. A row with no number says so and offers no Call button,
  /// rather than drawing a dead one.
  Widget _guardians(SRColors c, Child kid) {
    // The showroom keeps its family. "Explore with demo data" has no school
    // to read and no record behind the child, so a fixture here is the
    // honest thing — it is a fixture under a REAL login that was the bug.
    if (_app.isShowroom || kid.id == null || kid.id!.isEmpty) {
      return SRCard(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
        child: Column(
          children: [
            _guardian(
              c,
              'PS',
              'Priya Sharma',
              'Mother',
              '+91 98400 22317',
              0,
              isMe: true,
            ),
            Container(height: 1, color: c.hairline),
            _guardian(c, 'RS', 'Rajesh Sharma', 'Father', '+91 98400 22310', 2),
          ],
        ),
      );
    }

    final r = _app.studentRecord(kid.id);
    String? at(String k) {
      final v = (r?[k] ?? '').toString().trim();
      return v.isEmpty ? null : v;
    }

    final phone = at('guardian_phone') ?? at('phone');
    final mine = (kid.relation ?? '').toLowerCase();
    final people = <({String name, String role, String? phone, int hue})>[
      if (at('father_name') != null)
        (name: at('father_name')!, role: 'Father', phone: null, hue: 2),
      if (at('mother_name') != null)
        (name: at('mother_name')!, role: 'Mother', phone: null, hue: 0),
      if (at('guardian_name') != null)
        (name: at('guardian_name')!, role: 'Guardian', phone: phone, hue: 1),
    ];

    if (people.isEmpty) {
      return SRCard(
        padding: const EdgeInsets.fromLTRB(14, 16, 14, 16),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(Icons.people_outline, size: 17, color: c.faint),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                r == null
                    ? 'Reading the record…'
                    : 'The school holds no parent or guardian against '
                          '${kid.first}. The office adds them on the admission '
                          'record.',
                style: TextStyle(fontSize: 12.5, height: 1.5, color: c.muted),
              ),
            ),
          ],
        ),
      );
    }

    return SRCard(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
      child: Column(
        children: [
          for (final (i, g) in people.indexed) ...[
            if (i > 0) Container(height: 1, color: c.hairline),
            _guardian(
              c,
              AppState.initialsOf(g.name),
              g.name,
              g.role,
              g.phone,
              g.hue,
              isMe: g.role.toLowerCase() == mine,
            ),
          ],
        ],
      ),
    );
  }

  Widget _guardian(
    SRColors c,
    String initials,
    String name,
    String role,
    String? phone,
    int hue, {
    bool isMe = false,
  }) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 11),
    child: Row(
      children: [
        Avatar(initials, size: 38, hueShift: hue),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                name,
                style: const TextStyle(
                  fontSize: 13.5,
                  fontWeight: FontWeight.w600,
                ),
              ),
              // "Mother · this login", "Father · no number on file". The
              // missing-number line is only said about somebody ELSE: you
              // are not told the school has no number for you when the
              // number it has is the one you signed in with.
              Text(
                [
                  role,
                  if (isMe) 'this login',
                  if (phone != null) phone else if (!isMe) 'no number on file',
                ].join(' · '),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 11.5, color: c.muted),
              ),
            ],
          ),
        ),
        const SizedBox(width: 8),
        // Drawn spent rather than dropped when there is nothing to ring:
        // a button that vanishes from under a thumb already reaching for
        // it is worse than one that says it cannot help.
        _iconButton(
          c,
          Icons.call_outlined,
          phone == null ? null : () => _toast('Calling $name on $phone…'),
        ),
        const SizedBox(width: 7),
        _iconButton(
          c,
          Icons.chat_bubble_outline,
          () => Navigator.of(context).pushNamed('/chat'),
        ),
      ],
    ),
  );

  /// A null `onTap` draws the button spent — visible, and plainly unable to
  /// do anything — rather than removing it.
  Widget _iconButton(SRColors c, IconData icon, VoidCallback? onTap) =>
      GestureDetector(
        onTap: onTap,
        child: Container(
          width: 32,
          height: 32,
          decoration: BoxDecoration(
            color: c.card,
            borderRadius: BorderRadius.circular(10),
            border: Border.all(
              color: onTap == null
                  ? c.hairline
                  : c.brandSolid.withValues(alpha: 0.5),
            ),
          ),
          child: Icon(
            icon,
            size: 15,
            color: onTap == null ? c.faint : c.brandInk,
          ),
        ),
      );

  Widget _toggleRow(SRColors c, String key) {
    final on = _app.alertPrefs[key] ?? true;
    final sub = switch (key) {
      'Fees' => 'Reminders, receipts and payment results',
      'Attendance' => 'Absence alerts and leave decisions',
      'Exams' => 'Timetables and published results',
      // The help desk has its own switch now, so this row stops claiming it.
      'Notices' => 'Notice board and forms',
      'Help desk' => 'Answers on a question you raised',
      'Chat' => 'Replies from a teacher or the office',
      _ => 'Bus delays and stop changes',
    };
    // `setAlertPref`, not the map — the same correction the staffroom's own
    // switches got.
    //
    // This was `setState(() => _app.alertPrefs[key] = !on)`: a write to an
    // in-memory Dart map and nothing else. The setting died with the process,
    // the office never saw it, and the SMS, the e-mail and the WhatsApp
    // message kept arriving — so a parent who came here to stop the fee texts
    // had not stopped them. The setter persists the switch to the device AND,
    // where the bucket names a module the alert catalogue knows, upserts the
    // declinable channels (push and email) on this person's own
    // `notification_preferences` rows (0525), which the sender honours.
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: () => _app.setAlertPref(key, !on),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 11),
        child: Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Flexible(
                        child: Text(
                          key,
                          style: const TextStyle(
                            fontSize: 13.5,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                      // Which switches stop the text message and which only quiet
                      // this phone. 'Chat' has no module in the catalogue, so its
                      // row would otherwise imply a reach it does not have.
                      if (!_app.alertPrefReachesSchool(key)) ...[
                        const SizedBox(width: 7),
                        const Pill('This phone only', tone: Tone.neutral),
                      ],
                    ],
                  ),
                  Text(sub, style: TextStyle(fontSize: 11.5, color: c.faint)),
                ],
              ),
            ),
            const SizedBox(width: 10),
            AnimatedContainer(
              duration: const Duration(milliseconds: 160),
              curve: Curves.easeOut,
              width: 44,
              height: 26,
              padding: const EdgeInsets.all(3),
              alignment: on ? Alignment.centerRight : Alignment.centerLeft,
              decoration: BoxDecoration(
                gradient: on
                    ? LinearGradient(colors: [c.brandSolid, c.brandSolid2])
                    : null,
                color: on ? null : c.hairline,
                borderRadius: BorderRadius.circular(999),
              ),
              child: Container(
                width: 20,
                height: 20,
                decoration: const BoxDecoration(
                  color: Colors.white,
                  shape: BoxShape.circle,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _row(
    SRColors c,
    IconData icon,
    String label,
    String sub,
    VoidCallback? onTap, {
    Tone tone = Tone.neutral,
  }) => GestureDetector(
    behavior: HitTestBehavior.opaque,
    onTap: onTap,
    child: Padding(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 11),
      child: Row(
        children: [
          NavChip(icon: icon, tone: tone, size: 36, radius: 11),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  label,
                  style: const TextStyle(
                    fontSize: 13.5,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 1),
                Text(
                  sub,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 11.5, color: c.muted),
                ),
              ],
            ),
          ),
          if (onTap != null)
            Icon(Icons.chevron_right, size: 18, color: c.faint),
        ],
      ),
    ),
  );

  Widget _divider(SRColors c) => Padding(
    padding: const EdgeInsets.only(left: 58),
    child: Container(height: 1, color: c.hairline),
  );

  /// Whether the signed-in person is the pupil rather than a guardian.
  ///
  /// `profiles.role` says 'parent' for a student login too (see
  /// `standingDoor`), so the door this session stands in is asked first and
  /// the session's own role second.
  bool get _isStudent =>
      (_app.standingDoor?.isStudent ?? false) || _app.roleKey == 'student';

  /// "Mother of Aarav", off `my_children().relation`, or an em dash.
  ///
  /// Every child on the login when the relation is known for them
  /// ("Mother of Aarav & Diya" — [AppState.familyRelationLine]); the child on
  /// screen otherwise.
  String _relation(Child kid) {
    final all = _app.familyRelationLine;
    if (all != null) return all;
    if (_app.isShowroom) return 'Mother of ${kid.first}';
    final r = (kid.relation ?? '').trim();
    if (r.isEmpty) return '—';
    return '${r[0].toUpperCase()}${r.substring(1)} of ${kid.first}';
  }

  /// The address (or number) this phone signed in with.
  String get _signIn {
    if (_app.isShowroom) return '+91 98400 22317';
    final e = _app.activeSaved?.email ?? '';
    if (e.isNotEmpty) return e;
    return _app.account.sub.isEmpty ? '—' : _app.account.sub;
  }

  /// Two columns of label-over-value, each with a small leading icon.
  Widget _detailGrid(SRColors c, List<(String, String, IconData)> items) {
    Widget cell((String, String, IconData) item) => Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsets.only(top: 1),
          child: Icon(item.$3, size: 15, color: c.faint),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                item.$1,
                style: TextStyle(
                  fontSize: 10.5,
                  fontWeight: FontWeight.w600,
                  letterSpacing: 0.2,
                  color: c.faint,
                ),
              ),
              const SizedBox(height: 2),
              Text(
                item.$2,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w600,
                  height: 1.3,
                ),
              ),
            ],
          ),
        ),
      ],
    );

    final rows = <Widget>[];
    for (var i = 0; i < items.length; i += 2) {
      if (i > 0) rows.add(const SizedBox(height: 14));
      rows.add(
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(child: cell(items[i])),
            const SizedBox(width: 12),
            Expanded(
              child: i + 1 < items.length
                  ? cell(items[i + 1])
                  : const SizedBox.shrink(),
            ),
          ],
        ),
      );
    }
    return Column(children: rows);
  }
}

// ═════════════════════════ Accounts ═════════════════════════

/// Every login signed in on this device, and the way between them.
///
/// "Signed in" here is not a formality: each row's refresh token is kept on
/// the phone, so stepping into any of them costs a tap rather than a
/// password, and a restart finds them all still here. The only two things
/// that take a row off this screen are the sign-out beneath it and the
/// server itself refusing the token — and the second one leaves the row in
/// place, asking.
class AccountsScreen extends StatefulWidget {
  const AccountsScreen({super.key});
  @override
  State<AccountsScreen> createState() => _AccountsScreenState();
}

class _AccountsScreenState extends State<AccountsScreen> {
  /// Which row is mid-exchange, so the tapped one shows the spinner and the
  /// rest of the list cannot be tapped underneath it.
  String? _busy;

  void _toast(String s) => ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(s)));

  Future<void> _go(SwitchTarget t) async {
    if (_busy != null) return;
    if (t.current) return;
    if (t.needsPassword) {
      Navigator.of(context).pushNamed('/login');
      return;
    }
    setState(() => _busy = t.key);
    final err = await _app.goTo(t);
    if (!mounted) return;
    setState(() => _busy = null);
    if (err == 'needs-password') {
      Navigator.of(context).pushNamed('/login');
      return;
    }
    if (err != null) {
      // Not a sign-out. The account is still here; say what happened and
      // leave the person where they were.
      _toast(err);
      return;
    }
    Navigator.of(context).pushNamedAndRemoveUntil(_app.homeRoute, (_) => false);
  }

  Future<void> _signOut(SwitchTarget t) async {
    final a = _app.accounts[t.accountIndex];
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Sign out?'),
        content: Text(
          '${a.name} will need their password again. '
          'Every other account on this phone stays signed in.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('Keep signed in'),
          ),
          TextButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('Sign out'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    final wasActive = _app.account.id == a.id;
    final next = await _app.signOutAccount(id: a.id);
    if (!mounted) return;
    _toast('${a.name} signed out');
    if (wasActive || next == '/login') {
      Navigator.of(context).pushNamedAndRemoveUntil(next, (_) => false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) {
        return SRScaffold(
          header: PageHead(
            title: 'Accounts',
            sub: _app.isShowroom
                ? 'The demo pair'
                : '${_app.savedAccounts.length} of ${AppState.maxAccounts} signed in',
            icon: Icons.switch_account_outlined,
            tone: Tone.brand,
          ),
          children: [
            // Said out loud, because the whole promise of this screen is one
            // nobody can see: a token kept on the phone.
            if (_app.sessionOffline)
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: SRCard(
                  padding: const EdgeInsets.fromLTRB(14, 13, 14, 13),
                  child: Row(
                    children: [
                      Icon(
                        Icons.wifi_off,
                        size: 17,
                        color: c.tone[Tone.warning],
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          'Reconnecting. You are still signed in — nobody has '
                          'been signed out.',
                          style: TextStyle(
                            fontSize: 12,
                            height: 1.45,
                            color: c.muted,
                          ),
                        ),
                      ),
                      if (!_app.sessionBusy)
                        GestureDetector(
                          onTap: () => _app.ensureActiveSession(),
                          child: Text(
                            'Retry',
                            style: TextStyle(
                              fontSize: 12.5,
                              fontWeight: FontWeight.w700,
                              color: c.brandInk,
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
              ),

            // One list: every login on this phone, and every school the live
            // login also opens. Each row is a name, a school and what that
            // school calls you — which is the whole question being asked.
            AccountSwitchList(busyKey: _busy, onTap: _go, onSignOut: _signOut),
            const SizedBox(height: 14),

            SizedBox(
              width: double.infinity,
              child: BrandButton(
                _app.canAddAccount || _app.isShowroom
                    ? 'Add account'
                    : 'This phone is full',
                ghost: true,
                icon: _app.canAddAccount || _app.isShowroom
                    ? Icons.person_add_alt
                    : Icons.block,
                onTap: _app.canAddAccount || _app.isShowroom
                    ? () => Navigator.of(context).pushNamed('/login')
                    : null,
              ),
            ),
            const SizedBox(height: 10),
            Text(
              _app.canAddAccount || _app.isShowroom
                  ? 'All of these stay signed in — through a restart, and '
                        'with no password — until you sign one out here. Up to '
                        '${AppState.maxAccounts} at a time, in any mix of '
                        'roles and schools.'
                  : AppState.accountsFullMessage,
              style: TextStyle(fontSize: 11.5, height: 1.5, color: c.faint),
            ),
          ],
        );
      },
    );
  }
}
