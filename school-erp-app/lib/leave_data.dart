/// Leave, as the database actually grants and spends it.
///
/// ── Why this file exists ──────────────────────────────────────────────────
/// Both leave screens on the phone were fixtures, and they were fixtures in the
/// one way that matters: they invented the ENTITLEMENT. The staff screen held
/// `{'Casual': (4, 12), 'Sick': (2, 8), 'Earned': (0, 15)}` in Dart, offered
/// those three to every teacher in every school, let her pick 1, 2 or 3 days
/// against a hard-coded `'27 Oct'`, and answered "Send the application" by
/// appending to a list in memory. The parent screen had real date pickers and
/// wrote to a list in memory too — and sent no leave TYPE at all, which
/// `student_leave_requests.leave_type` requires.
///
/// What a leave screen is FOR is the number in the corner: how many days of
/// this kind do I have left, and will this application fit. A made-up number
/// answers the question wrongly, confidently, and identically for everybody.
///
/// ── Who decides what ──────────────────────────────────────────────────────
/// Nothing here enforces anything. Since 0515 the grant is the authority:
/// `submit_leave_request` resolves `effective_leave_grant` for the caller and
/// refuses a type nobody has assigned them, refuses a half day where the school
/// has switched them off, refuses a range that overlaps one they already have,
/// refuses it past the notice period, and refuses it past the balance. Every
/// one of those refusals arrives as a sentence written for the person reading
/// it — "Not enough Casual Leave balance: 2 available, 4 requested" — so the
/// screens show `error.message` rather than a generic failure. See
/// `rpc-messages-are-swallowed`: a `raise exception` that is not read reaches
/// nobody.
///
/// So this file decides what is OFFERED, and makes the offer match: a type the
/// server would refuse is not drawn, and the day count beside the dates comes
/// from `count_leave_days` — the same function that will decide the stored
/// figure — rather than from arithmetic on this side that would put the Sunday
/// rule, the holiday list and the sandwich setting into Dart and let all three
/// drift.
///
/// ── Who is told, and why that needed a server ─────────────────────────────
/// The two RPCs write the row; they tell nobody. `tellAboutLeave` in
/// `features/leave/actions.ts` is the only thing that does, and this file
/// called the RPCs and nothing else — so leave applied or decided on a phone
/// reached no bell, no SMS, no e-mail and no push, and "always copy these
/// people" on /communication/alerts was skipped for every phone decision. The
/// request existed only for somebody who happened to open the queue.
///
/// It is dispatched now, through `src/app/api/mobile/alerts/route.ts` and
/// [AlertPing]. The web's two rules travel with it, and the route enforces
/// both again server-side rather than trusting this side:
///
///  * The recipient is ONE NAMED PERSON — the row's stamped
///    `reporting_head_id` on an application, its `staff_id` on a decision.
///    Letting the rule's own `staff` audience resolve instead would announce
///    one teacher's sick leave to two hundred colleagues.
///  * A decision is announced only once the STORED status reads
///    `approved`/`rejected`. A three-level chain is still `pending` after the
///    first signature, and announcing there tells a teacher her leave is
///    approved when it is not — which is how somebody ends up absent on a day
///    nobody agreed to. [LeaveDesk.decide] reads the status back off the
///    RPC's own returned row for exactly this reason.
///
/// A CHILD's application has no alert to fire: the catalogue carries
/// `student.leave_approved` and `student.leave_rejected` and no applied
/// event, because the class teacher who decides it is told through the
/// approvals queue rather than through a rule a school can switch off.
///
/// ── The two sides are not the same table ──────────────────────────────────
/// A teacher's leave is `leave_requests`: typed, balanced, half-day-capable,
/// decided by an approval chain. A child's is `student_leave_requests`: one of
/// five fixed types, whole days only (`days integer`, checked `> 0`), decided
/// by the class teacher. They are different modules that happen to share a
/// word, and this file keeps them apart rather than pretending otherwise.
library;

import 'dart:async' show unawaited;
import 'dart:typed_data' show Uint8List;

import 'package:flutter/foundation.dart' show debugPrint;
import 'package:supabase_flutter/supabase_flutter.dart';

import 'alert_ping.dart';
import 'app_state.dart';
import 'register_data.dart' show Register;

/* -------------------------------------------------------------------------- */
/* Small readers, because PostgREST numerics arrive in three shapes           */
/* -------------------------------------------------------------------------- */

double _num(Object? v, [double fallback = 0]) {
  if (v == null) return fallback;
  if (v is num) return v.toDouble();
  return double.tryParse(v.toString()) ?? fallback;
}

String _str(Object? v) => (v ?? '').toString();

String? _strOrNull(Object? v) {
  final s = (v ?? '').toString().trim();
  return s.isEmpty ? null : s;
}

/// What a level of an approval chain IS, for when nobody is named on it —
/// the web's `APPROVER_ROLE_LABELS`.
String leaveApproverRoleLabel(String role) => switch (role) {
      'reporting_head' => 'Reporting head',
      'department_head' || 'named_department_head' => 'Department head',
      'role' => 'Role',
      'staff' => 'Named approver',
      'hr' => 'HR',
      _ => 'Approver',
    };

/// "3", "3.5" — the half-day engine means a day count is not always whole.
String days1(double v) {
  final r = (v * 2).round() / 2;
  return r == r.roundToDouble() ? r.toInt().toString() : r.toStringAsFixed(1);
}

/// "3 days", "½ day", "1 day" — what a count reads as in a sentence.
String daysLabel(double v) {
  if (v == 0.5) return '½ day';
  return '${days1(v)} day${v == 1 ? '' : 's'}';
}

const _months = [
  '', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/// `2026-11-20`. Built from the local fields, never `toISOString()` — IST makes
/// local midnight serialise to the day before, which is how a leave applied for
/// today lands on yesterday. See `toisostring-shifts-the-date`.
String isoDate(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-'
    '${d.day.toString().padLeft(2, '0')}';

DateTime? parseDate(Object? v) {
  final s = _str(v);
  if (s.length < 10) return null;
  return DateTime.tryParse(s.substring(0, 10));
}

/// "15 Oct", and "15–16 Oct" / "28 Oct – 2 Nov" for a range.
String dateRange(DateTime? from, DateTime? to) {
  if (from == null) return '—';
  final a = '${from.day} ${_months[from.month]}';
  if (to == null || to == from) return a;
  if (to.month == from.month && to.year == from.year) {
    return '${from.day}–${to.day} ${_months[to.month]}';
  }
  return '$a – ${to.day} ${_months[to.month]}';
}

/* -------------------------------------------------------------------------- */
/* What a staff member may ask for                                            */
/* -------------------------------------------------------------------------- */

/// One kind of leave this person has actually been granted, with what is left.
///
/// Mirrors `MyLeaveOption` in `features/leave/queries.ts` field for field, so
/// the phone and the browser offer the same list to the same person. The two
/// numbers are not interchangeable: [entitled] is what the grant says for the
/// year, [available] is what is left after everything already spent — and a
/// type with [countsTowardBalance] false has neither, because there is no
/// balance to run down.
class LeaveKind {
  const LeaveKind({
    required this.id,
    required this.code,
    required this.name,
    required this.color,
    required this.countsTowardBalance,
    required this.entitled,
    required this.available,
  });

  final String id, code, name, color;
  final bool countsTowardBalance;
  final double entitled, available;

  /// What the chip prints under the name. "no limit" rather than "0 left": a
  /// Loss of Pay chip reading "0 left" says the opposite of the truth.
  String get leftLabel => countsTowardBalance ? '${days1(available)} left' : 'no limit';

  /// How full the meter is. A type with no balance has no meter.
  double get spentFraction =>
      !countsTowardBalance || entitled <= 0 ? 0 : ((entitled - available) / entitled).clamp(0, 1);
}

/// One application this person has made, as the row holds it.
class LeaveApplication {
  LeaveApplication({
    required this.id,
    required this.kindName,
    required this.from,
    required this.to,
    required this.totalDays,
    required this.isHalfDay,
    required this.halfSession,
    required this.reason,
    required this.status,
    required this.decisionNote,
    required this.appliedAt,
  });

  final String id, kindName, reason, status, decisionNote;
  final DateTime? from, to, appliedAt;
  final double totalDays;
  final bool isHalfDay;
  final String? halfSession;

  /// Still waiting on a decision — withdrawable at any time.
  bool get isWaiting => status == 'pending';

  /// Approved, and not started yet on the SCHOOL's clock — cancellable up to
  /// and including its first day (0645). `cancel_leave_request` checks the
  /// same rule server-side and gives the days back to the balance.
  bool get canCancelApproved =>
      status == 'approved' && from != null && !from!.isBefore(Register.schoolToday);

  String get dates => dateRange(from, to);

  String get spanLabel => isHalfDay
      ? (halfSession == 'first_half' ? '½ day · 1st half' : '½ day · 2nd half')
      : daysLabel(totalDays);

  /// The four words a status pill can say, in the product's own vocabulary
  /// rather than the column's. Mirrors `leaveStatusLabel` on the web.
  String get statusLabel => switch (status) {
        'approved' => 'Approved',
        'rejected' => 'Not approved',
        'cancelled' => 'Cancelled',
        _ => 'Waiting',
      };
}

/// Everything the staff leave screen needs, in one object.
///
/// [loaded] false with [error] set is a read that failed; [loaded] true with an
/// empty [kinds] is the honest answer "HR has assigned you nothing". The screen
/// has to tell those apart, which is why the two are separate fields and not a
/// nullable list.
/// One level of the route an application takes, as `my_leave_chain()` (0594)
/// resolves it.
///
/// A level, not a person: an `hr` or `role` level is a SET of people who all
/// have to agree, and listing them as separate steps would read as several
/// sequential approvals rather than one that several people share. `name` is
/// null for exactly those, and [label] says what to print instead.
class LeaveChainStep {
  const LeaveChainStep({
    required this.level,
    required this.strategy,
    this.name,
    this.detail,
  });

  final int level;
  final String strategy;
  final String? name;
  final String? detail;

  /// Who this level is, in one line a person can read.
  String get label {
    final n = name?.trim();
    if (n != null && n.isNotEmpty) return n;
    if (strategy == 'hr') return 'HR';
    if (strategy == 'role') return 'A role';
    return detail?.trim().isNotEmpty == true ? detail!.trim() : 'Not yet named';
  }
}

class StaffLeaveBoard {
  const StaffLeaveBoard({
    this.staffId,
    this.kinds = const [],
    this.applications = const [],
    this.chain,
    this.allowHalfDay = true,
    this.minNoticeDays = 0,
    this.leaveYear,
    this.loaded = false,
    this.error,
    this.configured = true,
  });

  final String? staffId;
  final List<LeaveKind> kinds;
  final List<LeaveApplication> applications;

  /// The route this person's own application would take, in order.
  ///
  /// Null means the question could not be answered — NOT that nobody has to
  /// approve. The screen prints those differently on purpose: it used to carry
  /// the hardcoded sentence "Goes to your reporting head, then HR", which was
  /// a guess that happened to be wrong for anybody whose school configures the
  /// chain any other way.
  final List<LeaveChainStep>? chain;

  /// School-wide since 0514, not per person. False hides the half-day chips
  /// rather than offering a choice `submit_leave_request` would refuse.
  final bool allowHalfDay;

  /// The earliest start date the server will accept, as a number of days from
  /// today. A type can ask for more than the school's floor; this is the floor.
  final int minNoticeDays;

  final int? leaveYear;
  final bool loaded;
  final String? error;

  /// False when the school has no `leave_settings` row at all — the module has
  /// never been opened here. Different from "you have no grants", and worth
  /// saying differently: one is answered by HR, the other by the office.
  final bool configured;

  static const empty = StaffLeaveBoard();

  int get waiting => applications.where((a) => a.isWaiting).length;

  LeaveKind? kindById(String? id) =>
      id == null ? null : kinds.where((k) => k.id == id).firstOrNull;
}

/* -------------------------------------------------------------------------- */
/* What a parent may ask for                                                  */
/* -------------------------------------------------------------------------- */

/// The five a `student_leave_requests` row may carry.
///
/// A CHECK constraint, not a lookup table — so this list is the whole of it,
/// and a sixth value is refused by the database rather than stored. Kept in the
/// same order as `STUDENT_LEAVE_TYPES` in `features/student-leave/schema.ts`.
const studentLeaveTypes = [
  'Sick Leave',
  'Personal Leave',
  'Family Function',
  'Vacation',
  'Other',
];

/// One application a family has made for a child.
class StudentLeaveApplication {
  StudentLeaveApplication({
    required this.id,
    required this.type,
    required this.from,
    required this.to,
    required this.days,
    required this.reason,
    required this.status,
    required this.decisionNote,
    required this.appliedAt,
  });

  final String id, type, reason, status, decisionNote;
  final DateTime? from, to;
  final int days;
  final DateTime? appliedAt;

  bool get isWaiting => status == 'pending';

  /// Approved and not started yet, on the school's clock (0645).
  bool get canCancelApproved =>
      status == 'approved' && from != null && !from!.isBefore(Register.schoolToday);

  String get dates => dateRange(from, to);
  String get daysText => '$days day${days == 1 ? '' : 's'}';

  String get statusLabel => switch (status) {
        'approved' => 'Approved',
        'rejected' => 'Not approved',
        'cancelled' => 'Cancelled',
        _ => 'Waiting',
      };
}

/// Everything the parent leave screen needs for ONE child.
class ChildLeaveBoard {
  const ChildLeaveBoard({
    this.studentId,
    this.applications = const [],
    this.classTeacher,
    this.loaded = false,
    this.error,
  });

  final String? studentId;
  final List<StudentLeaveApplication> applications;

  /// Who decides, by name. Null means the section has no class teacher set —
  /// and the insert is refused without one, so the screen says so BEFORE the
  /// form is filled in rather than after it is sent.
  final String? classTeacher;

  final bool loaded;
  final String? error;

  static const empty = ChildLeaveBoard();

  int get waiting => applications.where((a) => a.isWaiting).length;
  int daysWith(String status) => applications
      .where((a) => a.status == status)
      .fold(0, (sum, a) => sum + a.days);
}

/* -------------------------------------------------------------------------- */
/* The reads and the writes                                                   */
/* -------------------------------------------------------------------------- */

class LeaveData {
  LeaveData._();

  static SupabaseClient? get _c => AppState.I.client;

  /// A PostgREST failure's own sentence, or a short one if it has none.
  ///
  /// The leave RPCs are written to be read: every `raise exception` in 0263 and
  /// 0515 is a sentence addressed to the applicant, and `PostgrestException`
  /// carries it on `.message`. Throwing that away is what turned "Casual Leave
  /// needs 7 day(s) notice" into "Something went wrong".
  static String reason(Object e) {
    if (e is PostgrestException) {
      final m = e.message.trim();
      if (m.isNotEmpty) return m;
      final d = (e.details ?? '').toString().trim();
      if (d.isNotEmpty) return d;
    }
    final s = e.toString();
    return s.length > 200 ? '${s.substring(0, 200)}…' : s;
  }

  /* ---------------------- staff: her own leave --------------------------- */

  /// What this login may apply for, and everything she already has in flight.
  ///
  /// Three questions in one wave, and two of them are 0584's definers rather
  /// than table reads. That is not an optimisation, it is the only way a class
  /// teacher can be answered at all: `leave_types` and `leave_settings` both
  /// select behind `can_access('leave_management')`, the key HR holds to
  /// ADMINISTER the module, and the product's starting role template does not
  /// give it to a Teacher. Reading the tables directly resolved five grants
  /// into five blank chips and reported a configured school as unconfigured.
  ///
  /// `my_leave_kinds()` answers the whole offer — name, colour, whether there
  /// is a balance, and what is left of it — scoped to the caller, with the
  /// gender restriction applied the way `submit_leave_request` applies it. So a
  /// kind that is drawn can be submitted, and one that would be refused is
  /// never drawn.
  ///
  /// Her own requests are a plain read, because `leave_requests_select` already
  /// lets a person see their own rows (`staff_id = iam.current_staff_id()`)
  /// without any page key. Nothing here widens that: seeing somebody ELSE's
  /// leave is still the module's key, and this asks no question that could
  /// return it.
  ///
  /// `staff_leave_balances` is deliberately NOT read directly either, and
  /// `vw_staff_leave_balances` deliberately not at all: that view is owned by
  /// `postgres` without `security_invoker`, so it answers every school's rows
  /// to anybody who asks. The definer does the arithmetic instead.
  static Future<StaffLeaveBoard> loadStaff() async {
    final c = _c;
    final app = AppState.I;
    if (c == null || app.session == null) return StaffLeaveBoard.empty;

    final school = app.liveSchoolId;
    if (school == null) {
      return const StaffLeaveBoard(loaded: false, error: 'The school is not known yet.');
    }

    try {
      // Who am I, as an employee. 0583's definer, because `staff_select` wants
      // the `staff` page grant and a class teacher does not hold it — a plain
      // select of her OWN row comes back empty.
      final staffId = _strOrNull(await c.rpc('my_staff_id'));
      if (staffId == null) {
        return const StaffLeaveBoard(
          loaded: true,
          error: 'This login is not linked to a staff record. '
              'Ask the office to link it before applying.',
        );
      }

      final results = await Future.wait<dynamic>([
        c.rpc('my_leave_kinds'),
        c.rpc('my_leave_rules'),
        c
            .from('leave_requests')
            .select('id, leave_type, start_date, end_date, total_days, days, is_half_day, '
                'half_day_session, reason, status, decision_note, created_at')
            .eq('school_id', school)
            .eq('staff_id', staffId)
            .order('created_at', ascending: false)
            .limit(40),
        // Who will sign it, in order. 0594's definer rather than
        // `preview_leave_chain_for`, which raises without the leave module key
        // — the whole staffroom is without it, and the web read that raise as
        // "nobody has to approve this".
        c.rpc('my_leave_chain'),
      ]);

      final kinds = [
        for (final row in (results[0] as List? ?? const []))
          _kind((row as Map).cast<String, dynamic>()),
      ];

      // A table-returning function hands one row back as a one-element list.
      final rulesRows = results[1];
      final rules = rulesRows is List && rulesRows.isNotEmpty
          ? (rulesRows.first as Map).cast<String, dynamic>()
          : (rulesRows as Map?)?.cast<String, dynamic>();

      final applications = [
        for (final row in (results[2] as List? ?? const []))
          _application((row as Map).cast<String, dynamic>()),
      ];

      final chainRows = results[3];
      final chain = chainRows is List
          ? [
              for (final row in chainRows)
                LeaveChainStep(
                  level: _num((row as Map)['level'], 0).round(),
                  strategy: _str(row['strategy']),
                  name: _strOrNull(row['approver_name']),
                  detail: _strOrNull(row['detail']),
                ),
            ]
          : null;

      return StaffLeaveBoard(
        staffId: staffId,
        kinds: kinds,
        applications: applications,
        chain: chain,
        allowHalfDay: rules?['allow_half_day'] != false,
        minNoticeDays: _num(rules?['min_notice_days']).round(),
        leaveYear: int.tryParse(_str(rules?['leave_year'])),
        loaded: true,
        // No settings row means the module has never been opened here, which is
        // a different sentence from "HR has assigned you nothing". The screen
        // says each of them to the person who can act on it.
        configured: rules?['configured'] == true,
      );
    } catch (e) {
      debugPrint('[leave] staff board load failed: $e');
      return StaffLeaveBoard(loaded: false, error: reason(e));
    }
  }

  static LeaveKind _kind(Map<String, dynamic> m) => LeaveKind(
        id: _str(m['leave_type_id']),
        code: _str(m['code']),
        name: _str(m['name']),
        color: _str(m['color']),
        countsTowardBalance: m['counts_toward_balance'] != false,
        entitled: _num(m['entitled']),
        available: _num(m['available']),
      );

  static LeaveApplication _application(Map<String, dynamic> m) => LeaveApplication(
        id: _str(m['id']),
        kindName: _str(m['leave_type']),
        from: parseDate(m['start_date']),
        to: parseDate(m['end_date']),
        // `total_days` is the half-day-aware figure; `days` is it rounded up to
        // a whole number for the registers. Showing `days` is how a half day
        // reads as "1 day" on a screen whose whole point is the half.
        totalDays: _num(m['total_days'], _num(m['days'], 1)),
        isHalfDay: m['is_half_day'] == true,
        halfSession: _strOrNull(m['half_day_session']),
        reason: _str(m['reason']),
        status: _str(m['status']).isEmpty ? 'pending' : _str(m['status']),
        decisionNote: _str(m['decision_note']),
        appliedAt: DateTime.tryParse(_str(m['created_at'])),
      );

  /// What a range would actually cost, for the figure beside the dates.
  ///
  /// `count_leave_days` is the same function that will decide the stored
  /// number, so the count on the screen and the count in the row cannot differ.
  /// Counting in Dart instead would put the Sunday rule, the holiday list and
  /// the sandwich setting on this side and let all three drift.
  ///
  /// Returns null when the question could not be asked — the screen then shows
  /// nothing rather than a guess.
  static Future<double?> countDays(DateTime from, DateTime to, {bool halfDay = false}) async {
    final c = _c;
    final school = AppState.I.liveSchoolId;
    if (c == null || school == null) return null;
    try {
      final v = await c.rpc('count_leave_days', params: {
        'p_school': school,
        'p_start': isoDate(from),
        'p_end': isoDate(to),
        'p_half_day': halfDay,
      });
      return _num(v, 0);
    } catch (e) {
      debugPrint('[leave] count_leave_days failed: $e');
      return null;
    }
  }

  /// Apply. Returns null on success, or the server's own sentence.
  ///
  /// Nothing is validated here beyond what the form can see, because
  /// `submit_leave_request` validates all of it and says why in words the
  /// applicant can act on: the grant, the balance, the notice period, the
  /// gender restriction, the probation window, a clash with a request already
  /// on file, a type that may not run alongside another, a half day at a school
  /// that does not allow them. Re-checking any of that here would mean two
  /// rulebooks and one of them wrong.
  /// `(error, id)` — exactly one is non-null.
  ///
  /// The ID is here because documents need it. `submit_leave_request` returns
  /// the whole `leave_requests` row and this used to throw it away, which was
  /// fine while an application was only ever text: there was nothing to hang
  /// off the new row. A certificate has to be uploaded UNDER the request it
  /// belongs to, so the caller needs the id the moment the row exists.
  static Future<({String? error, String? id})> apply({
    required String leaveTypeId,
    required DateTime from,
    required DateTime to,
    bool isHalfDay = false,
    String? halfSession,
    String reason_ = '',
  }) async {
    final c = _c;
    if (c == null) return (error: 'Not signed in.', id: null);
    try {
      final row = await c.rpc('submit_leave_request', params: {
        'p_leave_type': leaveTypeId,
        'p_start_date': isoDate(from),
        'p_end_date': isoDate(isHalfDay ? from : to),
        'p_is_half_day': isHalfDay,
        'p_half_day_session': isHalfDay ? halfSession : null,
        'p_reason': reason_.trim().isEmpty ? null : reason_.trim(),
      });
      // A function returning a composite type arrives as a map; defensive
      // about a list in case PostgREST ever wraps it.
      final m = row is List
          ? (row.isEmpty ? null : (row.first as Map).cast<String, dynamic>())
          : (row as Map?)?.cast<String, dynamic>();
      final id = _strOrNull(m?['id']);

      /*
       * The approver is told, and only the approver.
       *
       * `submit_leave_request` stamps the applicant's reporting head on the
       * row; the route reads that stamp and names that one person, which is
       * the first of the two rules in this file's header. Nothing but the id
       * is sent — who to tell, what the leave type is called and which dates
       * were actually stored are all re-read server-side, so a request edited
       * between this call and the dispatch cannot announce dates nobody
       * agreed to.
       *
       * Unawaited: the application is filed. An alert that could not be
       * queued must not turn a successful submission into a failed one, and
       * the caller is handed the id either way.
       */
      if (id != null) {
        unawaited(AlertPing.fire('staff.leave_applied', {'request_id': id}));
      }

      return (error: null, id: id);
    } catch (e) {
      debugPrint('[leave] submit failed: $e');
      return (error: reason(e), id: null);
    }
  }

  /// Take one back. Returns null on success, or the server's own sentence.
  ///
  /// `cancel_leave_request` is what gives the days back: it reverses the
  /// balance where the request had already been approved, which a plain status
  /// update would not. The withdraw button must never be an update.
  static Future<String?> cancel(String id, {String note = 'Withdrawn from the app'}) async {
    final c = _c;
    if (c == null) return 'Not signed in.';
    try {
      final row = await c.rpc('cancel_leave_request', params: {'p_request': id, 'p_reason': note});
      // Approved leave that is called off is news to whoever arranged cover
      // for it (0645); a pending request withdrawn is not. The route checks
      // the stored row again before anybody is told.
      if (wasApprovedBeforeCancel(row)) {
        unawaited(AlertPing.fire('staff.leave_cancelled', {'request_id': id}));
      }
      return null;
    } catch (e) {
      debugPrint('[leave] cancel failed: $e');
      return reason(e);
    }
  }

  /// Did the row a cancel function returned hold APPROVED leave? `decided_at`
  /// is stamped only by a final decision, and a refused request cannot be
  /// cancelled, so a cancelled row with one was approved. Mirrors
  /// `wasApprovedBeforeCancel` in the web app's `features/leave/cancel-alert.ts`.
  static bool wasApprovedBeforeCancel(dynamic row) {
    final r = row is List && row.isNotEmpty ? row.first : row;
    return r is Map && r['status'] == 'cancelled' && r['decided_at'] != null;
  }

  /* ---------------------- parent: a child's leave ------------------------ */

  /// This child's applications, and who decides them.
  ///
  /// The class teacher comes through `class_teacher_for_student` (0095) rather
  /// than a read of `sections`: a guardian login holds no grant on that table,
  /// so a direct read is empty every time and the screen would say "no class
  /// teacher" for every section that has one.
  static Future<ChildLeaveBoard> loadChild(String? studentId) async {
    final c = _c;
    final app = AppState.I;
    if (c == null || app.session == null || studentId == null || studentId.isEmpty) {
      return ChildLeaveBoard.empty;
    }

    try {
      final results = await Future.wait<dynamic>([
        c
            .from('student_leave_requests')
            .select('id, leave_type, start_date, end_date, days, reason, status, '
                'decision_note, created_at')
            .eq('student_id', studentId)
            .order('created_at', ascending: false)
            .limit(40),
        c.rpc('class_teacher_for_student', params: {'p_student_id': studentId}),
      ]);

      final applications = [
        for (final row in (results[0] as List? ?? const []))
          _studentApplication((row as Map).cast<String, dynamic>()),
      ];

      // The RPC returns a table, so one row arrives as a one-element list.
      final teacherRows = results[1];
      final teacher = teacherRows is List && teacherRows.isNotEmpty
          ? (teacherRows.first as Map).cast<String, dynamic>()
          : (teacherRows as Map?)?.cast<String, dynamic>();

      return ChildLeaveBoard(
        studentId: studentId,
        applications: applications,
        classTeacher: _teacherName(teacher),
        loaded: true,
      );
    } catch (e) {
      debugPrint('[leave] child board load failed: $e');
      return ChildLeaveBoard(studentId: studentId, loaded: false, error: reason(e));
    }
  }

  static String? _teacherName(Map<String, dynamic>? m) {
    if (m == null) return null;
    final full = _strOrNull(m['full_name']);
    if (full != null) return full;
    final name = [_str(m['first_name']), _str(m['last_name'])].where((s) => s.isNotEmpty).join(' ');
    return name.isEmpty ? null : name;
  }

  static StudentLeaveApplication _studentApplication(Map<String, dynamic> m) =>
      StudentLeaveApplication(
        id: _str(m['id']),
        type: _str(m['leave_type']),
        from: parseDate(m['start_date']),
        to: parseDate(m['end_date']),
        days: _num(m['days'], 1).round(),
        reason: _str(m['reason']),
        status: _str(m['status']).isEmpty ? 'pending' : _str(m['status']),
        decisionNote: _str(m['decision_note']),
        appliedAt: DateTime.tryParse(_str(m['created_at'])),
      );

  /// Apply for a child. Returns null on success, or a sentence.
  ///
  /// There is no RPC for this one — the web inserts too, and the row's own
  /// policy is the gate: `student_leave_requests_insert` accepts a guardian of
  /// this child holding `parent_leave`, and nobody else. What the insert needs
  /// that the form cannot know is the class teacher, which is resolved first
  /// because `class_teacher_id` null means nobody is asked and the request sits
  /// for ever.
  ///
  /// `days` is the inclusive calendar span, which is what `calcLeaveDays` means
  /// on the web — NOT the working-day count the staff side uses. The column is
  /// an integer checked `> 0`, so there is nowhere to put a half day; the
  /// chosen session rides in the reason instead, where the class teacher can
  /// at least read it.
  /// `(error, id)` — exactly one is non-null. The id is here because a
  /// certificate has to be uploaded UNDER the request it belongs to, so the
  /// caller needs it the moment the row exists (0593).
  static Future<({String? error, String? id})> applyForChild({
    required String studentId,
    required String type,
    required DateTime from,
    required DateTime to,
    String reason_ = '',
  }) async {
    final c = _c;
    final school = AppState.I.liveSchoolId;
    if (c == null) return (error: 'Not signed in.', id: null);
    if (school == null) return (error: 'The school is not known yet.', id: null);

    try {
      final rows = await c.rpc('class_teacher_for_student', params: {'p_student_id': studentId});
      final teacher = rows is List && rows.isNotEmpty
          ? (rows.first as Map).cast<String, dynamic>()
          : (rows as Map?)?.cast<String, dynamic>();
      final teacherId = _strOrNull(teacher?['id']);
      if (teacherId == null) {
        return (
          error: 'This class has no class teacher yet, so there is nobody to '
              'send it to. Please call the office.',
          id: null,
        );
      }

      final span = to.difference(from).inDays + 1;
      if (span < 1) return (error: 'The last day is before the first.', id: null);
      if (span > 365) {
        return (error: 'That range is longer than a year — check the dates.', id: null);
      }

      /*
       * One day, one request.
       *
       * The web refuses an overlap TWICE: `child-leave-panel` disables Send on
       * a clash it finds in the board it has already read, and
       * `applyForChildLeave` repeats the query server-side before inserting.
       * This side had neither, and nothing in the database catches it either —
       * `student_leave_requests` carries only `days > 0`, the status CHECK and
       * `end_date >= start_date`, with no unique index and no exclusion
       * constraint. So the phone filed what the browser refuses.
       *
       * The web's own comment names the case: the decision takes a day, the
       * parent is not sure the first one went through, and they send it again.
       * The class teacher then has two cards to decide for one absence, and if
       * both are approved the portal's Leave page sums `days` across approved
       * rows and quotes the family double — "6 days approved" for one
       * three-day absence.
       *
       * This is the second layer, not a duplicate of the screen's. The screen
       * can only see the board it last read; this one still answers when that
       * board is stale, when the two parents on a child race each other, and
       * whatever any future caller does or forgets to do. Only `pending` and
       * `approved` hold their days — a withdrawn or refused request releases
       * them, so re-applying over one of those is legitimate.
       *
       * There is no `.eq('school_id')`: 0093's SELECT policy already narrows
       * the table to this family's children and `.eq('student_id')` narrows it
       * to the one being applied for.
       */
      final clash = await c
          .from('student_leave_requests')
          .select('status')
          .eq('student_id', studentId)
          .inFilter('status', const ['pending', 'approved'])
          .lte('start_date', isoDate(to))
          .gte('end_date', isoDate(from))
          .limit(1)
          .maybeSingle();
      if (clash != null) {
        return (
          error: _str(clash['status']) == 'approved'
              ? 'Those dates are already approved. Check the list below '
                  'before applying again.'
              : 'A request for those dates is already with the class teacher. '
                  'Withdraw it first if the dates have changed.',
          id: null,
        );
      }

      final row = await c
          .from('student_leave_requests')
          .insert({
            'school_id': school,
            'student_id': studentId,
            'class_teacher_id': teacherId,
            'leave_type': type,
            'start_date': isoDate(from),
            'end_date': isoDate(to),
            'days': span,
            'reason': reason_.trim().isEmpty ? null : reason_.trim(),
          })
          .select('id')
          .single();
      return (error: null, id: _strOrNull(row['id']));
    } catch (e) {
      debugPrint('[leave] child apply failed: $e');
      return (error: reason(e), id: null);
    }
  }

  /// A family takes a request back, before the class teacher has decided it.
  ///
  /// Moved here out of a `parent_leave_data.dart` of its own, which existed
  /// only because this file could not be touched while it was written and
  /// which asked in its own header to be folded in. Its place is beside
  /// [loadChild] and [applyForChild]: the three acts a family can perform on a
  /// child's leave, in the file that holds them.
  ///
  /// A withdraw is not a small convenience. [applyForChild] refuses a second
  /// application over dates the school is already holding — the rule the web
  /// enforces twice — so without this a parent who keyed the wrong dates at
  /// 7am had no route to the right ones at all.
  ///
  /// [cancel] is NOT this. It calls `cancel_leave_request`, which 0170 defines
  /// over the STAFF `leave_requests` table behind an `iam.current_staff_id()`
  /// actor check; it could never match a `student_leave_requests` row, and its
  /// one caller is a member of staff withdrawing their own leave.
  ///
  /// A plain UPDATE, which is what 0133 opened: `student_leave_requests_update`
  /// admits a guardian holding `parent_leave` on a `pending` row, and its
  /// `with check` arm lets that guardian move it to exactly one state —
  /// `cancelled`. The policy IS the authorisation, so this needs no definer.
  ///
  /// Returns null on success, or the sentence to show.
  static Future<String?> withdrawChild({
    required String requestId,
    required String studentId,
  }) async {
    final c = _c;
    if (c == null) return 'Not signed in.';

    // The portal is readable in another academic year and writable in none of
    // them. The web refuses the same act naming the year.
    final year = AppState.I.activeYear;
    if (year != null && !year.isCurrent) {
      return 'You are viewing ${year.label}. Switch back to the current year '
          'to change a request.';
    }

    try {
      final rows = await c
          .from('student_leave_requests')
          .update({'status': 'cancelled'})
          .eq('id', requestId)
          // Not redundant with RLS. This is what stops a mistyped id
          // cancelling a pending request belonging to the parent's OTHER
          // child, which RLS would happily allow because both are theirs —
          // the web's `cancelChildLeaveRequest` carries the same line with
          // the same comment.
          .eq('student_id', studentId)
          // The race: a teacher approving while the parent taps Withdraw must
          // not be undone.
          .eq('status', 'pending')
          .select('id') as List<dynamic>;

      // PostgREST reports an update that matched nothing as a success, so the
      // empty list is the real answer: somebody decided it first, or it was
      // never this family's to withdraw.
      if (rows.isEmpty) return 'That request can no longer be withdrawn.';
      return null;
    } catch (e) {
      debugPrint('[leave] child withdraw failed: $e');
      return reason(e);
    }
  }

  /// A family cancels a child's leave that has already been APPROVED, up to
  /// and including its first day (0645).
  ///
  /// Not [withdrawChild]'s plain update: approval pre-filled the register with
  /// `leave` rows, and `cancel_student_leave` takes those back too. It also
  /// checks the date on the school's clock and that the caller is this child's
  /// family. Returns null on success, or the sentence to show.
  static Future<String?> cancelChildApproved({
    required String requestId,
    required String studentId,
  }) async {
    final c = _c;
    if (c == null) return 'Not signed in.';

    final year = AppState.I.activeYear;
    if (year != null && !year.isCurrent) {
      return 'You are viewing ${year.label}. Switch back to the current year '
          'to change a request.';
    }

    try {
      // The other-child guard [withdrawChild] gets from `.eq('student_id')`.
      final row = await c
          .from('student_leave_requests')
          .select('id')
          .eq('id', requestId)
          .eq('student_id', studentId)
          .maybeSingle();
      if (row == null) return 'That request can no longer be cancelled.';

      final cancelled = await c.rpc('cancel_student_leave', params: {
        'p_id': requestId,
        'p_reason': 'Cancelled by the family from the app',
      });
      // The class teacher stopped expecting the child when they approved it.
      if (wasApprovedBeforeCancel(cancelled)) {
        unawaited(AlertPing.fire('student.leave_cancelled', {'request_id': requestId}));
      }
      return null;
    } catch (e) {
      debugPrint('[leave] child cancel failed: $e');
      return reason(e);
    }
  }
}

/// What an applicant has of the kind they asked for — for the approver (0645).
class LeaveBalance {
  const LeaveBalance({
    required this.countsTowardBalance,
    required this.entitled,
    required this.available,
    required this.pendingElsewhere,
  });

  final bool countsTowardBalance;
  final double entitled, available;

  /// Days on the applicant's OTHER pending requests of the same kind.
  final double pendingElsewhere;

  /// "5 of 12 left · 3 after this", or "no balance limit".
  String lineFor(double requested) {
    if (!countsTowardBalance) return 'No balance limit';
    final after = available - requested;
    return '${days1(available)} of ${days1(entitled)} left · ${days1(after)} after this'
        '${pendingElsewhere > 0 ? ' · ${days1(pendingElsewhere)} more waiting' : ''}';
  }

  /// Approving would take the balance below zero.
  bool overdrawnBy(double requested) => countsTowardBalance && available - requested < 0;
}

/* -------------------------------------------------------------------------- */
/* The other side of the desk: what is waiting for THIS login to decide        */
/* -------------------------------------------------------------------------- */

/// One thing waiting on an approver, from either leave table.
///
/// The two tables are kept apart everywhere else in this file on purpose, and
/// they still are — this is a VIEW over both for one screen, not a merge. The
/// [kind] says which table a row came from, because the decision goes back to
/// a different function for each and getting that wrong refuses silently.
class PendingDecision {
  PendingDecision({
    required this.id,
    required this.kind,
    required this.who,
    required this.whoSub,
    required this.type,
    required this.from,
    required this.to,
    required this.days,
    required this.reason,
    required this.decisionNote,
    required this.appliedAt,
    this.isMine = true,
    this.actionable = true,
    this.level,
    this.levelOf,
    this.status = 'pending',
  });

  /// The request's own status — `pending`, `approved`, `rejected` or
  /// `cancelled`. A decided card says which, rather than the bare word
  /// "Answered" it used to wear over an approval and a refusal alike.
  final String status;

  /// Who gave the final answer, and when — read after the queue by
  /// [LeaveDesk.load] for the decided rows. Null while pending, or when the
  /// name could not be read (the card then says the outcome without a name).
  String? decidedBy;
  DateTime? decidedAt;

  /// The words a status pill says — the web's `LEAVE_STATUS_LABEL`.
  String get statusLabel => switch (status) {
        'approved' => 'Approved',
        'rejected' => 'Not approved',
        'cancelled' => 'Withdrawn',
        _ => 'Waiting',
      };

  /// `student` → `decide_student_leave`; `staff` → `decide_leave_approval`.
  final String kind;

  /// Whether THIS login can answer it right now — 0591's `actionable`.
  ///
  /// It is not the same question as "has it been answered", and conflating the
  /// two was the bug: a pending request standing at a level this person is not
  /// at yet, and a person's own pending application, both arrive with
  /// `actionable` false and were filed under ANSWERED. The status says whether
  /// a thing is decided; this says whether the buttons belong on the card.
  final bool actionable;

  /// Whether this row is the caller's OWN to decide — she is the class teacher
  /// named on it, or her name is in its approval chain — as against one she
  /// reaches because she administers the module (0594's `is_mine`).
  ///
  /// Both are decidable; they are not the same act. Merging them invites an
  /// administrator to answer a request the class teacher is halfway through,
  /// so the screen heads the two apart rather than printing one long list.
  final bool isMine;
  final String id, who, whoSub, type, reason, decisionNote;
  final DateTime? from, to, appliedAt;
  final double days;

  /// Where in the chain this person stands, for staff leave. Null for a child's
  /// — a class teacher is the whole chain.
  final int? level, levelOf;

  /// The applicant's balance for this kind, for a PENDING staff request — set
  /// after the queue is read, by [LeaveDesk.load]. Null for a child's leave,
  /// for a decided one (its days are already spent), or if the read failed.
  LeaveBalance? balance;

  bool get isStudent => kind == 'student';
  String get dates => dateRange(from, to);
  String get daysText => daysLabel(days);

  /// "Level 1 of 2" — said per row rather than once at the top, because a
  /// queue holds rows at different levels at the same time.
  ///
  /// Said about the REQUEST, which is whose level it is. This read "You are
  /// level $level of $levelOf", and the figures behind it are `current_level`
  /// and the chain's height — the request's position, never the reader's own
  /// step. So an administrator deciding as an override was told she was level
  /// 1 of a chain she is not in, and a level-2 approver looking at a request
  /// still at level 1 read "You are level 1 of 2": the figure right, the
  /// sentence attributing it to the wrong party. The web says it as a property
  /// of the request too (`level 1 of 2`, leave-approvals.tsx:124).
  ///
  /// The approvals screen builds a longer line of its own ("Standing at level
  /// 1 of 2 — not yours to answer yet"), because it also knows whether the row
  /// is pending; this stays as the short form for any other reader of a
  /// [PendingDecision], and it must not go back to the second person.
  String? get levelLine => level == null
      ? null
      : 'Level $level${levelOf == null ? '' : ' of $levelOf'}';
}

/// What a queue read answered, kept apart from an empty queue.
///
/// `loaded` false with `error` set is a read that failed; `loaded` true with no
/// rows is the honest "nothing is waiting". A screen that cannot tell those
/// apart reports a broken network as an empty inbox.
class ApprovalQueue {
  const ApprovalQueue({
    this.waiting = const [],
    this.decided = const [],
    this.notYetMine = const [],
    this.loaded = false,
    this.error,
    this.mayDecideStaff = false,
    this.mayDecideStudents = false,
  });

  final List<PendingDecision> waiting;

  /// What this login has already answered, newest first — so a decision taken
  /// a moment ago does not vanish off the screen that took it.
  ///
  /// ANSWERED means answered. Nothing `pending` belongs here, which it used to:
  /// the staff half filed every row it could not act on under this list, so a
  /// level-2 approver read a colleague's request as decided while level 1 was
  /// still open, and never chased level 1.
  final List<PendingDecision> decided;

  /// Pending, named on this login's chain, and NOT hers to answer yet.
  ///
  /// Two shapes land here, and both are honest facts rather than decisions:
  /// a request standing at a level below the one her name is on, and her own
  /// application, which 0591 excludes from her own queue by
  /// `r.staff_id is distinct from me.staff_id`.
  ///
  /// The web shows neither — `getRequestsAwaitingMe` filters to the levels
  /// actually open, so such a row simply does not appear in "Your people". It
  /// is kept rather than dropped because a screen that can say "waiting on an
  /// earlier level" is better than one that says nothing; what it must never
  /// do is call it answered or draw Approve on it.
  final List<PendingDecision> notYetMine;

  final bool loaded;
  final String? error;

  /// Whether each queue ANSWERED — not whether this login has any authority
  /// over it, which is what these names suggest and what the screen once read
  /// them as.
  ///
  /// They are set by nothing more than "the RPC did not throw" (`sawStudents`
  /// / `sawStaff` below), and 0591 granted both `leave_queue_students()` and
  /// `leave_queue_staff()` to `authenticated`: a caller with no staff row and
  /// no chain gets zero rows back, not a raise. So under any live session both
  /// are true, and an empty queue beside a true flag says nothing about why it
  /// is empty. The approvals screen used to branch on exactly that and told
  /// the teacher who is nobody's class teacher "every application that reached
  /// you has an answer against it"; it now prints one sentence saying what
  /// PUTS rows here (staff_screens.dart `_emptyWhy`).
  ///
  /// What they are still good for is the pair of FAILURES: one half that threw
  /// beside one that did not is a usable screen rather than a broken one,
  /// which is the distinction `error` below is built on. Nothing may read them
  /// as a grant.
  final bool mayDecideStaff, mayDecideStudents;

  static const empty = ApprovalQueue();

  int get waitingCount => waiting.length;

  /// Waiting BECAUSE of who she is: the class teacher named on a child's
  /// application, or a name in a colleague's chain.
  List<PendingDecision> get waitingMine =>
      waiting.where((d) => d.isMine).toList();

  /// Waiting on somebody else, and reachable only because she administers the
  /// module — 0594's override. Empty for everybody who is not the office.
  List<PendingDecision> get waitingOthers =>
      waiting.where((d) => !d.isMine).toList();
}

/// The approvals desk.
///
/// Split out of [LeaveData] only for reading; it uses the same client and the
/// same `reason()` translation, because the refusals here are written to be
/// shown too ("Only the class teacher may decide this", "This level has
/// already been decided").
class LeaveDesk {
  LeaveDesk._();

  static SupabaseClient? get _c => AppState.I.client;

  /// Both queues in one wave, each through its own definer (0585).
  ///
  /// The tables themselves would answer the REQUESTS — a class teacher already
  /// sees rows that name her, and an approver already sees her own chain steps
  /// — but not the NAMES on them: `students` and `staff` both select behind a
  /// page grant the Teacher role does not hold, so every card read "A student"
  /// or "A colleague". Deciding the leave of the class you are class teacher OF
  /// is not reading the school roll, so 0585 answers the queue with the names
  /// already attached rather than widening either table.
  ///
  /// `leave_queue_staff` also decides ACTIONABLE server-side. A request whose
  /// chain names this person at level 2 is not hers while level 1 is open, and
  /// a queue that lists it is a queue of buttons that fail.
  ///
  /// The two halves fail independently: a login that is a class teacher but
  /// stands in no chain gets its children and an empty staff half, and neither
  /// failure empties the other.
  ///
  /// Since 0594 both halves also answer the OFFICE. The two functions that
  /// take the decision — `decide_student_leave` and `decide_leave_approval` —
  /// have accepted an administrator all along, so a queue that showed her
  /// nothing hid a module she administers: the staff home counted four
  /// applications she could not open. The reads were widened to exactly the
  /// grant each matching write accepts, and `is_mine` says which door a row
  /// came through so the screen can head them apart.
  static Future<ApprovalQueue> load() async {
    final c = _c;
    final app = AppState.I;
    if (c == null || app.session == null) return ApprovalQueue.empty;

    final waiting = <PendingDecision>[];
    final decided = <PendingDecision>[];
    final notYetMine = <PendingDecision>[];
    var sawStudents = false, sawStaff = false;
    String? firstError;

    // The three reads that do not depend on each other are all put on the
    // wire now, instead of each waiting for the one before it: the two
    // queues, and the school-wide decided list (which only uses the queues
    // afterwards, to drop rows it has already seen). Each is still awaited
    // inside its own try below, so a failure lands exactly where it did;
    // `ignore()` only stops an early failure being reported as a crash
    // before that await reaches it.
    final studentRead = c
        .rpc('leave_queue_students')
        .then((r) => r as List<dynamic>)
      ..ignore();
    final staffRead =
        c.rpc('leave_queue_staff').then((r) => r as List<dynamic>)
          ..ignore();
    Future<List<dynamic>>? schoolDecidedRead;
    if (app.can('leave_management')) {
      final school = app.liveSchoolId;
      var q = c
          .from('leave_requests')
          .select('id, staff_id, leave_type, start_date, end_date, total_days, days, '
              'reason, status, decision_note, created_at')
          .neq('status', 'pending');
      if (school != null) q = q.eq('school_id', school);
      schoolDecidedRead = q
          .order('updated_at', ascending: false)
          .limit(40)
          .then((r) => r as List<dynamic>)
        ..ignore();
    }

    /* ── a child's leave, decided by the class teacher ──────────────────── */
    try {
      final rows = await studentRead;
      sawStudents = true;
      for (final r in rows) {
        final m = (r as Map).cast<String, dynamic>();
        final d = PendingDecision(
          id: _str(m['id']),
          kind: 'student',
          who: _strOrNull(m['student_name']) ?? 'A student',
          whoSub: _str(m['student_class']),
          type: _str(m['leave_type']),
          from: parseDate(m['start_date']),
          to: parseDate(m['end_date']),
          days: _num(m['days']),
          reason: _str(m['reason']),
          decisionNote: _str(m['decision_note']),
          appliedAt: parseDate(m['created_at']),
          isMine: m['is_mine'] == true,
          // A child's leave has no chain: every pending row this function
          // returns is one the caller may answer, as the named class teacher
          // or through the office override. So the status IS the actionable
          // test here, which is why the bucketing below reads the same.
          actionable: _str(m['status']) == 'pending',
          status: _strOrNull(m['status']) ?? 'pending',
        );
        (_str(m['status']) == 'pending' ? waiting : decided).add(d);
      }
    } catch (e) {
      debugPrint('[approvals] student queue failed: $e');
      firstError ??= LeaveData.reason(e);
    }

    /* ── a colleague's leave, decided down a chain ──────────────────────── */
    try {
      final rows = await staffRead;
      sawStaff = true;
      for (final r in rows) {
        final m = (r as Map).cast<String, dynamic>();
        final d = PendingDecision(
          id: _str(m['id']),
          kind: 'staff',
          who: _strOrNull(m['staff_name']) ?? 'A colleague',
          whoSub: _str(m['staff_sub']),
          type: _str(m['leave_type']),
          from: parseDate(m['start_date']),
          to: parseDate(m['end_date']),
          days: _num(m['days']),
          reason: _str(m['reason']),
          decisionNote: '',
          appliedAt: parseDate(m['created_at']),
          isMine: m['is_mine'] == true,
          actionable: m['actionable'] == true,
          level: m['current_level'] == null
              ? null
              : (_num(m['current_level'])).round(),
          levelOf: m['levels'] == null ? null : (_num(m['levels'])).round(),
          status: _strOrNull(m['status']) ?? 'pending',
        );

        /*
         * Which list it goes in — and why this is not `actionable` alone.
         *
         * This line was `(m['actionable'] == true ? waiting : decided)`, which
         * called every row this login may not act on ANSWERED. But 0591
         * computes `actionable` false for three different things and only one
         * of them has been answered: false for a chain member standing at a
         * level the request has not reached yet, false for the reader's OWN
         * application (`r.staff_id is distinct from me.staff_id`), and false
         * for a request that really is settled. The first two are `pending`.
         *
         * So a Principal at level 2 opened Approvals while level 1 was still
         * open, found her colleague's request under the figure headed ANSWERED
         * with the pill "Answered" and no buttons on it, read it as decided,
         * and never chased level 1. An administrator's own pending application
         * did the same on her own screen the moment she held
         * `leave_management:approve`. Both were pending rows positively
         * asserted to be answered, and they were missing from the WAITING
         * count that 0591 exists to make honest.
         *
         * The status is what says whether a thing has been answered — exactly
         * as the student half one block up has always done it. `actionable`
         * says whether it is answerable by this login, which is a different
         * question, and it now rides on the row rather than deciding it.
         */
        if (_str(m['status']) != 'pending') {
          decided.add(d);
        } else if (d.actionable) {
          waiting.add(d);
        } else {
          notYetMine.add(d);
        }
      }
    } catch (e) {
      debugPrint('[approvals] staff queue failed: $e');
      firstError ??= LeaveData.reason(e);
    }

    /* ── what each applicant has left, for the open ones (0645) ─────────── */
    //
    // One call for the whole queue. A failure (or a database without 0645)
    // costs the balance line and nothing else.
    final open = [...waiting, ...notYetMine].where((d) => !d.isStudent).toList();
    if (open.isNotEmpty) {
      try {
        final rows = await c.rpc('leave_request_balances', params: {
          'p_ids': [for (final d in open) d.id],
        }) as List<dynamic>;
        final byId = <String, LeaveBalance>{
          for (final r in rows)
            _str((r as Map)['request_id']): LeaveBalance(
              countsTowardBalance: r['counts_toward_balance'] != false,
              entitled: _num(r['entitled']),
              available: _num(r['available']),
              pendingElsewhere: _num(r['pending_elsewhere']),
            ),
        };
        for (final d in open) {
          d.balance = byId[d.id];
        }
      } catch (e) {
        debugPrint('[approvals] balances failed: $e');
      }
    }

    /* ── an administrator sees what OTHERS decided too ───────────────────── */
    //
    // `leave_queue_staff` answers a chain member with her own chain, and the
    // office with what is still pending — so leave another administrator or a
    // head had already approved never reached this screen, and "who approved
    // Ravi's leave?" had no answer on the phone. Somebody holding
    // `leave_management:view` may read every request (0170's policy), so the
    // school's latest decided ones are read directly and merged in.
    if (schoolDecidedRead != null) {
      try {
        final seen = {for (final d in decided) d.id};
        // Started with the queues at the top; `seen` is only a filter on it.
        final rows = await schoolDecidedRead;
        final fresh = [
          for (final r in rows)
            if (!seen.contains(_str((r as Map)['id']))) r.cast<String, dynamic>(),
        ];
        final names = await staffNames(c, {for (final m in fresh) _str(m['staff_id'])});
        for (final m in fresh) {
          decided.add(PendingDecision(
            id: _str(m['id']),
            kind: 'staff',
            who: names[_str(m['staff_id'])] ?? 'A colleague',
            whoSub: '',
            type: _str(m['leave_type']),
            from: parseDate(m['start_date']),
            to: parseDate(m['end_date']),
            days: _num(m['total_days'] ?? m['days']),
            reason: _str(m['reason']),
            decisionNote: _str(m['decision_note']),
            appliedAt: parseDate(m['created_at']),
            isMine: false,
            actionable: false,
            status: _strOrNull(m['status']) ?? 'approved',
          ));
        }
      } catch (e) {
        // The reader's own queue is still whole without this.
        debugPrint('[approvals] school-wide decided read failed: $e');
      }
    }

    /* ── who answered each decided one ─────────────────────────────────── */
    await _attachDeciders(c, decided);

    waiting.sort((a, b) =>
        (b.appliedAt ?? DateTime(1970)).compareTo(a.appliedAt ?? DateTime(1970)));
    // Newest DECISION first — a request applied last month and approved this
    // morning belongs at the top of what was just answered.
    decided.sort((a, b) => (b.decidedAt ?? b.appliedAt ?? DateTime(1970))
        .compareTo(a.decidedAt ?? a.appliedAt ?? DateTime(1970)));
    notYetMine.sort((a, b) =>
        (b.appliedAt ?? DateTime(1970)).compareTo(a.appliedAt ?? DateTime(1970)));

    return ApprovalQueue(
      waiting: waiting,
      decided: decided.take(40).toList(),
      notYetMine: notYetMine,
      loaded: true,
      // Only an error when BOTH halves gave nothing — one empty queue beside
      // one failed read is still a usable screen, and reporting it as broken
      // would hide the half that worked. `notYetMine` counts as rows: a queue
      // holding nothing but somebody else's open level was read successfully.
      error: waiting.isEmpty && decided.isEmpty && notYetMine.isEmpty
          ? firstError
          : null,
      mayDecideStudents: sawStudents,
      mayDecideStaff: sawStaff,
    );
  }

  /// Display names for staff ids, from the `staff` table. Empty for a reader
  /// without the `staff` key — RLS answers with no rows, not an error — and
  /// the caller then says "A colleague" or the level's role instead.
  static Future<Map<String, String>> staffNames(
      SupabaseClient c, Set<String> ids) async {
    ids.removeWhere((id) => id.isEmpty);
    if (ids.isEmpty) return const {};
    try {
      final rows = await c
          .from('staff')
          .select('id, first_name, last_name')
          .inFilter('id', ids.toList()) as List<dynamic>;
      return {
        for (final r in rows)
          _str((r as Map)['id']):
              [_str(r['first_name']), _str(r['last_name'])].where((p) => p.isNotEmpty).join(' '),
      };
    } catch (e) {
      debugPrint('[approvals] staff names failed: $e');
      return const {};
    }
  }

  /// Fills [PendingDecision.decidedBy] and [PendingDecision.decidedAt] for the
  /// decided rows — two reads per side for the whole list, not one per card.
  ///
  /// The final decider is the request's own `decided_by`; for staff leave
  /// whose row does not carry one, the highest level that answered stands in
  /// for it, by name or by its role ("HR", "Reporting head").
  static Future<void> _attachDeciders(
      SupabaseClient c, List<PendingDecision> decided) async {
    final staffIds = [for (final d in decided) if (!d.isStudent) d.id];
    final studentIds = [for (final d in decided) if (d.isStudent) d.id];
    if (staffIds.isEmpty && studentIds.isEmpty) return;

    final deciderOf = <String, String>{}; // request id → staff id
    final roleOf = <String, String>{}; // request id → level role, as fallback
    final when = <String, DateTime?>{};
    try {
      if (staffIds.isNotEmpty) {
        final rows = await c
            .from('leave_requests')
            .select('id, decided_by, decided_at, cancelled_at')
            .inFilter('id', staffIds) as List<dynamic>;
        for (final r in rows) {
          final m = (r as Map).cast<String, dynamic>();
          final id = _str(m['id']);
          if (_strOrNull(m['decided_by']) != null) deciderOf[id] = _str(m['decided_by']);
          when[id] = DateTime.tryParse(_str(m['decided_at'] ?? m['cancelled_at']))?.toLocal();
        }
        final steps = await c
            .from('leave_request_approvals')
            .select('leave_request_id, level, approver_role, approver_id, status, decided_by, decided_at')
            .inFilter('leave_request_id', staffIds)
            .inFilter('status', ['approved', 'rejected'])
            .order('level', ascending: false) as List<dynamic>;
        for (final r in steps) {
          final m = (r as Map).cast<String, dynamic>();
          final id = _str(m['leave_request_id']);
          if (roleOf.containsKey(id)) continue; // highest level only
          roleOf[id] = leaveApproverRoleLabel(_str(m['approver_role']));
          final who = _strOrNull(m['decided_by']) ?? _strOrNull(m['approver_id']);
          if (who != null) deciderOf.putIfAbsent(id, () => who);
          when[id] ??= DateTime.tryParse(_str(m['decided_at']))?.toLocal();
        }
      }
      if (studentIds.isNotEmpty) {
        final rows = await c
            .from('student_leave_requests')
            .select('id, decided_by, decided_at, cancelled_at')
            .inFilter('id', studentIds) as List<dynamic>;
        for (final r in rows) {
          final m = (r as Map).cast<String, dynamic>();
          final id = _str(m['id']);
          if (_strOrNull(m['decided_by']) != null) deciderOf[id] = _str(m['decided_by']);
          when[id] = DateTime.tryParse(_str(m['decided_at'] ?? m['cancelled_at']))?.toLocal();
        }
      }
    } catch (e) {
      debugPrint('[approvals] deciders failed: $e');
    }

    final names = await staffNames(c, deciderOf.values.toSet());
    for (final d in decided) {
      d.decidedAt = when[d.id];
      final staff = deciderOf[d.id];
      d.decidedBy = (staff == null ? null : names[staff]) ??
          roleOf[d.id] ??
          (d.isStudent && staff != null ? 'the class teacher' : null);
    }
  }

  /// Answer one. Returns null on success, or the server's own sentence.
  ///
  /// Routed by [PendingDecision.kind] because the two sides are different
  /// modules: `decide_student_leave` takes the word, `decide_leave_approval`
  /// takes a boolean and walks the chain on to the next level. Both re-check
  /// the caller, so a row that should not have been drawn is refused here
  /// rather than written.
  static Future<String?> decide(
    PendingDecision d,
    bool approve, {
    String note = '',
  }) async {
    final c = _c;
    if (c == null) return 'Not signed in.';
    final trimmed = note.trim();

    /*
     * A refusal with no reason reaches the family as the bare word
     * "Rejected" — nothing to answer and nothing to fix.
     *
     * Applied to BOTH kinds, which is deliberately stricter than the browser
     * on one of them: the staff side requires a note on both surfaces
     * (`features/leave/schema.ts`, and `decide_leave_approval` refuses an
     * empty one), but `decideStudentLeaveSchema` leaves it optional and
     * /students/leave/approvals labels the box "Note for the family
     * (optional)". So a class teacher at a browser can still send a bare
     * "Not approved"; one on the phone cannot.
     *
     * Kept rather than relaxed. The divergence is in the direction of the
     * family being told why, the two surfaces differ over a courtesy and not
     * over what the row MAY contain, and `decide_student_leave` stores
     * `nullif(btrim(...),'')` either way — so nothing downstream depends on
     * the note being absent. Converging would mean removing a protection to
     * match the weaker side, and the better fix is the web's dialog, which is
     * recorded as a handover.
     */
    if (!approve && trimmed.isEmpty) {
      return 'A reason is needed — the applicant sees this.';
    }

    try {
      if (d.isStudent) {
        await c.rpc('decide_student_leave', params: {
          'p_id': d.id,
          'p_decision': approve ? 'approved' : 'rejected',
          'p_note': trimmed.isEmpty ? null : trimmed,
        });

        /*
         * The family hears it. A class teacher is the whole chain on a
         * child's leave — `decide_student_leave` writes the final status in
         * one move — so the decision is news the moment the RPC returns.
         * The route still re-reads the stored status and checks that this
         * caller is the `decided_by` stamped on the row; the id is all it is
         * given.
         */
        unawaited(AlertPing.fire(
          approve ? 'student.leave_approved' : 'student.leave_rejected',
          {'request_id': d.id},
        ));
      } else {
        final row = await c.rpc('decide_leave_approval', params: {
          'p_request': d.id,
          'p_approve': approve,
          'p_note': trimmed.isEmpty ? null : trimmed,
        });

        /*
         * A decision is announced only once the chain has FINISHED.
         *
         * `decide_leave_approval` returns the `leave_requests` row it left
         * behind, and this used to throw it away. It is the only thing that
         * knows: a two- or three-level chain is still `pending` after the
         * first signature, and firing `staff.leave_approved` there tells a
         * teacher her leave is approved while a level is still open — which
         * is how somebody ends up absent on a day nobody agreed to. The
         * second of the two rules in this file's header, read off the row
         * rather than off the button that was pressed.
         *
         * A composite return arrives as a map; defensive about a list in case
         * PostgREST ever wraps it, exactly as [LeaveData.apply] is.
         */
        final m = row is List
            ? (row.isEmpty ? null : (row.first as Map).cast<String, dynamic>())
            : (row as Map?)?.cast<String, dynamic>();
        final stored = _str(m?['status']);
        if (stored == 'approved' || stored == 'rejected') {
          unawaited(AlertPing.fire(
            stored == 'approved' ? 'staff.leave_approved' : 'staff.leave_rejected',
            {'request_id': d.id},
          ));
        }
      }
      return null;
    } catch (e) {
      debugPrint('[approvals] decide failed: $e');
      return LeaveData.reason(e);
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Documents on an application (0593)                                         */
/* -------------------------------------------------------------------------- */

/// The bucket, the ceiling and the kinds of file it takes.
///
/// Mirrors `src/features/leave/storage.ts` and migration 0593's own
/// `allowed_mime_types`. Stated here as well because the picker has to narrow
/// what it offers before the upload is attempted — the bucket is the RULE, this
/// is the courtesy that stops somebody waiting on a 40 MB video to be refused.
const leaveBucket = 'leave-docs';
const leaveMaxBytes = 10 * 1024 * 1024;
const leaveMaxDocs = 10;

const leaveDocExtensions = <String>['pdf', 'png', 'jpg', 'jpeg', 'webp', 'heic', 'doc', 'docx'];

const _leaveMimeByExt = <String, String>{
  'pdf': 'application/pdf',
  'png': 'image/png',
  'jpg': 'image/jpeg',
  'jpeg': 'image/jpeg',
  'webp': 'image/webp',
  // A certificate photographed on an iPhone is a HEIC, and refusing it produces
  // a phone call to the office rather than a JPEG.
  'heic': 'image/heic',
  'doc': 'application/msword',
  'docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

/// "184 KB", "2.3 MB" — for the row under a document's name.
String leaveBytesLabel(int? bytes) {
  if (bytes == null) return '';
  if (bytes < 1024) return '$bytes B';
  if (bytes < 1024 * 1024) return '${(bytes / 1024).round()} KB';
  return '${(bytes / (1024 * 1024)).toStringAsFixed(1)} MB';
}

/// A document already on an application.
class LeaveDoc {
  const LeaveDoc({
    required this.id,
    required this.label,
    required this.path,
    this.mimeType,
    this.sizeBytes,
  });

  final String id;
  final String label;
  final String path;
  final String? mimeType;
  final int? sizeBytes;

  String get _ext {
    final dot = label.lastIndexOf('.');
    return dot < 0 ? '' : label.substring(dot + 1).toLowerCase();
  }

  /// A PDF — drawn in the app's own viewer.
  bool get isPdf => mimeType == 'application/pdf' || _ext == 'pdf';

  /// A photograph or scan — drawn in the app's own viewer, zoomable.
  bool get isImage =>
      (mimeType ?? '').startsWith('image/') ||
      const ['png', 'jpg', 'jpeg', 'webp', 'heic'].contains(_ext);
}

/// A file chosen but not yet sent.
///
/// Needed because an application has no id until `submit_leave_request` mints
/// the row, and a document has nowhere to go without one. Held as bytes and
/// uploaded on the far side of a successful submit, which is also what stops a
/// refused application from stranding objects in the bucket.
class PendingDoc {
  PendingDoc(this.name, this.bytes, this.mimeType);

  final String name;
  final List<int> bytes;
  final String mimeType;

  int get size => bytes.length;
  bool get tooBig => size > leaveMaxBytes;
}

/// Which half of the module a document belongs to — and the path segment.
///
/// Segment 2 of the storage path is what 0593's policy reads to decide which
/// predicate answers for the bytes, so a staff request id can never be judged
/// by the student rule. Changing these strings breaks the policy match, which
/// fails closed.
enum LeaveSide {
  staff('staff'),
  student('student');

  const LeaveSide(this.folder);
  final String folder;
}

/// Reading, attaching and removing an application's documents.
class LeaveDocs {
  LeaveDocs._();

  static SupabaseClient? get _c => AppState.I.client;

  /// The mime type for a chosen file, or null when the bucket would refuse it.
  static String? mimeFor(String name) {
    final dot = name.lastIndexOf('.');
    if (dot < 0 || dot == name.length - 1) return null;
    return _leaveMimeByExt[name.substring(dot + 1).toLowerCase()];
  }

  /// A filename storage accepts and a person can still read.
  ///
  /// Supabase refuses a key with a control character or a leading dot, and a
  /// path separator inside the name would silently create a folder.
  static String safeName(String name) {
    final cleaned = name
        .replaceAll(RegExp(r'[^\w.\- ]+'), '_')
        .replaceAll(RegExp(r'\s+'), ' ')
        .replaceAll(RegExp(r'^[.\s_]+'), '')
        .trim();
    final out = cleaned.isEmpty ? 'file' : cleaned;
    return out.length <= 120 ? out : out.substring(out.length - 120);
  }

  static const _cols = 'id, label, storage_path, mime_type, size_bytes';

  static LeaveDoc _doc(Map<String, dynamic> m) => LeaveDoc(
        id: _str(m['id']),
        label: _str(m['label']),
        path: _str(m['storage_path']),
        mimeType: _strOrNull(m['mime_type']),
        sizeBytes: m['size_bytes'] == null ? null : _num(m['size_bytes']).round(),
      );

  /// Documents for MANY applications at once, keyed by request id.
  ///
  /// What a queue needs: thirty rows must not become thirty round trips, and a
  /// queue that only shows a paper-clip after opening each row is a queue whose
  /// reader opens all thirty.
  ///
  /// Nothing here checks a permission, on purpose: 0593's
  /// `leave_attachments_select` already answers "may this person see this
  /// document" — the applicant, or somebody in the chain — and it answers it
  /// for a class teacher holding no `leave_management`. A reader who may not
  /// see a row simply gets no row.
  static Future<Map<String, List<LeaveDoc>>> forRequests(
    List<String> requestIds,
    LeaveSide side,
  ) async {
    final c = _c;
    if (c == null || requestIds.isEmpty) return const {};
    final column =
        side == LeaveSide.staff ? 'leave_request_id' : 'student_leave_request_id';
    try {
      final rows = await c
          .from('leave_attachments')
          .select('$_cols, $column')
          .inFilter(column, requestIds)
          .order('created_at') as List<dynamic>;

      final out = <String, List<LeaveDoc>>{};
      for (final row in rows) {
        final m = (row as Map).cast<String, dynamic>();
        final parent = _strOrNull(m[column]);
        if (parent == null) continue;
        out.putIfAbsent(parent, () => []).add(_doc(m));
      }
      return out;
    } catch (e) {
      debugPrint('[leave] attachments read failed: $e');
      return const {};
    }
  }

  /// Put one document on an application. Null on success, else a sentence.
  ///
  /// Object first, row second. The reverse leaves a row pointing at nothing,
  /// which renders as a download that fails; this way a failure leaves an
  /// orphan object, and the row insert's own failure path removes it.
  static Future<String?> attach({
    required LeaveSide side,
    required String requestId,
    required PendingDoc doc,
  }) async {
    final c = _c;
    final app = AppState.I;
    final school = app.liveSchoolId;
    final uid = app.session?.user.id;
    if (c == null || school == null || uid == null) return 'Not signed in.';

    if (doc.tooBig) {
      return '${doc.name} is ${leaveBytesLabel(doc.size)} — the limit is 10 MB.';
    }

    // A token, not security: it stops two documents called `scan.pdf` on one
    // application from overwriting each other, which `upsert: false` would
    // otherwise turn into a failed upload with a confusing message.
    final token = DateTime.now().microsecondsSinceEpoch.toRadixString(36);
    final path = '$school/${side.folder}/$requestId/$token-${safeName(doc.name)}';

    try {
      await c.storage.from(leaveBucket).uploadBinary(
            path,
            Uint8List.fromList(doc.bytes),
            fileOptions: FileOptions(contentType: doc.mimeType),
          );
    } catch (e) {
      debugPrint('[leave] upload failed: $e');
      final s = LeaveData.reason(e);
      // The policy's own words are unreadable, so it is said in terms of what
      // the reader can do about it.
      return RegExp('row-level security|not authorized|Unauthorized', caseSensitive: false)
              .hasMatch(s)
          ? 'Documents can only be added to an application that is still waiting.'
          : '${doc.name} could not be uploaded. $s';
    }

    try {
      await c.from('leave_attachments').insert({
        'school_id': school,
        'leave_request_id': side == LeaveSide.staff ? requestId : null,
        'student_leave_request_id': side == LeaveSide.student ? requestId : null,
        'label': doc.name.length <= 240 ? doc.name : doc.name.substring(0, 240),
        'storage_path': path,
        'mime_type': doc.mimeType,
        'size_bytes': doc.size,
        'uploaded_by': uid,
      });
      return null;
    } catch (e) {
      debugPrint('[leave] attach row failed: $e');
      // The bytes are already up there. Leaving them would be a file nobody can
      // reach and the school still pays to store.
      try {
        await c.storage.from(leaveBucket).remove([path]);
      } catch (_) {}
      return 'The document was uploaded but could not be attached, so it was removed. '
          'Documents can only be added to an application that is still waiting.';
    }
  }

  /// Take one back off: the row, then the object. Null on success.
  static Future<String?> remove(LeaveDoc doc) async {
    final c = _c;
    if (c == null) return 'Not signed in.';
    try {
      final gone = await c
          .from('leave_attachments')
          .delete()
          .eq('id', doc.id)
          .select('id') as List<dynamic>;
      // No error and no row is RLS declining: the application has been decided,
      // or it was never this person's to change.
      if (gone.isEmpty) {
        return 'That document cannot be removed — an application that has been '
            'decided keeps its papers.';
      }
    } catch (e) {
      debugPrint('[leave] detach failed: $e');
      return LeaveData.reason(e);
    }
    // Only once the row is definitely gone: the reverse leaves a row pointing
    // at nothing.
    try {
      await c.storage.from(leaveBucket).remove([doc.path]);
    } catch (e) {
      debugPrint('[leave] object not removed: $e');
    }
    return null;
  }

  /// The file itself, for the in-app viewer. Read through the same storage
  /// policy as [signedUrl] (0593): the applicant and the chain, nobody else.
  static Future<Uint8List?> bytes(LeaveDoc doc) async {
    final c = _c;
    if (c == null) return null;
    try {
      return await c.storage.from(leaveBucket).download(doc.path);
    } catch (e) {
      debugPrint('[leave] download failed: $e');
      return null;
    }
  }

  /// A short-lived link that downloads under the name the applicant gave it.
  ///
  /// Signed on demand rather than with the list: the URL lives five minutes,
  /// and an approver reading a queue of thirty takes longer than that.
  static Future<String?> signedUrl(LeaveDoc doc) async {
    final c = _c;
    if (c == null) return null;
    try {
      return await c.storage.from(leaveBucket).createSignedUrl(doc.path, 300);
    } catch (e) {
      debugPrint('[leave] sign failed: $e');
      return null;
    }
  }
}
