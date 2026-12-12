/// The three staff module screens that were scenery.
///
/// `/staff/library`, `/staff/transport` and `/staff/frontdesk` each drew a
/// `const` list written inside the build method: three overdue books against
/// real-looking children's names, four buses with invented registrations and
/// rider counts, three visitors and two literals reading "3 Enquiries · 2 Post
/// in". None of it had ever touched the database, and none of it said so.
///
/// All three are plain RLS reads here. A person holding the module's grant can
/// already see these tables — that is what the grant is for — and a person who
/// does not hold it should see the door shut rather than a convincing
/// invention. Each board reports whether the read was REFUSED as distinct from
/// finding nothing, because "no buses" and "not your module" are different
/// answers and look identical once they are both an empty list.
library;

import 'package:flutter/foundation.dart' show debugPrint;
import 'package:supabase_flutter/supabase_flutter.dart';

import 'app_state.dart';
import 'portal_data.dart' show clockTime, isoDay, reasonOf;

/* -------------------------------------------------------------------------- */

String _s(Object? v) => (v ?? '').toString();
int _i(Object? v) {
  if (v is num) return v.round();
  return int.tryParse(_s(v)) ?? 0;
}

/// A module board: what came back, and whether the question could be asked.
class ModuleBoard<T> {
  const ModuleBoard({this.rows = const [], this.loaded = false, this.error});
  final List<T> rows;
  final bool loaded;
  final String? error;
}

/* ------------------------------- library ---------------------------------- */

class LibraryLoanRow {
  const LibraryLoanRow({
    required this.title,
    required this.member,
    required this.dueOn,
    required this.overdueDays,
  });
  final String title, member;
  final DateTime? dueOn;
  final int overdueDays;
  bool get overdue => overdueDays > 0;
}

class StaffLibraryBoard {
  const StaffLibraryBoard({
    this.titles = 0,
    this.onLoan = 0,
    this.overdueCount = 0,
    this.overdue = const [],
    this.loaded = false,
    this.error,
  });
  final int titles, onLoan;

  /// How many loans are overdue IN THE SCHOOL, counted in Postgres.
  ///
  /// Not `overdue.length`. The list below is a bounded slice — the oldest 200
  /// open loans — and the header used to report its length as the school's
  /// figure, so a school with more than 200 open loans read exactly "200 on
  /// loan" and an Overdue pill counting only the rows that happened to fall
  /// inside the window. The web counts the same thing in SQL
  /// (`currently_overdue` in 0470:111-114), so the two surfaces now quote one
  /// number and the screen can say when the list under it is shorter than the
  /// count above it.
  final int overdueCount;

  /// The overdue loans themselves, longest overdue first, capped at the slice.
  final List<LibraryLoanRow> overdue;
  final bool loaded;
  final String? error;
  static const empty = StaffLibraryBoard();

  /// True when the slice could not carry every overdue loan. The screen says
  /// so rather than letting the list look complete.
  bool get overdueTruncated => overdueCount > overdue.length;
}

/* ------------------------------ transport --------------------------------- */

class FleetRow {
  const FleetRow({
    required this.registration,
    required this.name,
    required this.capacity,
    required this.active,
    required this.routes,
  });
  final String registration, name;
  final int capacity;
  final bool active;

  /// Route names this vehicle is on. A bus on no route is in the depot.
  final List<String> routes;
}

/// One bus run on one day — a route's pick-up or its drop (0663).
class TransportRun {
  const TransportRun({
    required this.routeId,
    required this.routeName,
    required this.routeCode,
    required this.kind,
    required this.vehicleNo,
    required this.driverName,
    required this.driverPhone,
    required this.attendantName,
    required this.attendantPhone,
    required this.riders,
    required this.present,
    required this.absent,
    required this.tripStatus,
    required this.startedAt,
    required this.completedAt,
    required this.myRole,
    required this.canMark,
    this.vehicleChanged = false,
    this.driverChanged = false,
    this.attendantChanged = false,
    this.usualVehicleNo = '',
    this.usualDriverName = '',
    this.usualAttendantName = '',
    this.overrideId = '',
    this.overrideReason = '',
  });
  final String routeId, routeName, routeCode, kind, vehicleNo;
  final String driverName, driverPhone, attendantName, attendantPhone;
  final int riders, present, absent;

  /// `not_started`, `scheduled`, `started` or `completed`.
  final String tripStatus;
  final DateTime? startedAt, completedAt;

  /// `driver`, `attendant`, `manager` or `viewer`.
  final String myRole;
  final bool canMark;

  /// 0664 — what a swap replaced on this day. All false / empty on a
  /// database without 0664, which reads as "the usual crew".
  final bool vehicleChanged, driverChanged, attendantChanged;
  final String usualVehicleNo, usualDriverName, usualAttendantName;

  /// The day's swap row, or '' when the crew is the usual one (or the
  /// change is permanent, which is the usual crew from then on).
  final String overrideId, overrideReason;

  bool get isPickup => kind == 'pickup';
  String get kindLabel => isPickup ? 'Pick-up' : 'Drop';
  bool get mine => myRole == 'driver' || myRole == 'attendant';
  int get unmarked => (riders - present - absent).clamp(0, riders);
  bool get isSwapped => vehicleChanged || driverChanged || attendantChanged;
  bool get hasDaySwap => overrideId.isNotEmpty;

  /// The person signed in is the one swapped in for the day.
  bool get covering =>
      (myRole == 'driver' && driverChanged) ||
      (myRole == 'attendant' && attendantChanged);

  /// "Bus TN-… instead of TN-…", one line per thing that changed.
  List<String> get swapLines => [
        if (vehicleChanged)
          'Bus ${vehicleNo.isEmpty ? 'none' : vehicleNo}'
              '${usualVehicleNo.isEmpty ? '' : ' instead of $usualVehicleNo'}',
        if (driverChanged)
          'Driver ${driverName.isEmpty ? 'none' : driverName}'
              '${usualDriverName.isEmpty ? '' : ' instead of $usualDriverName'}',
        if (attendantChanged)
          'Attendant ${attendantName.isEmpty ? 'none' : attendantName}'
              '${usualAttendantName.isEmpty ? '' : ' instead of $usualAttendantName'}',
      ];
}

/// A bus or a crew member the transport office can swap in (0664).
class SwapChoice {
  const SwapChoice(this.id, this.label);
  final String id, label;
}

class SwapOptions {
  const SwapOptions({
    this.vehicles = const [],
    this.drivers = const [],
    this.attendants = const [],
    this.error,
  });
  final List<SwapChoice> vehicles, drivers, attendants;
  final String? error;
}

/// A child on a run, and what was marked for them.
class RosterRow {
  const RosterRow({
    required this.studentId,
    required this.name,
    required this.admissionNo,
    required this.classLabel,
    required this.guardianPhone,
    required this.stopId,
    required this.stopName,
    required this.stopSeq,
    required this.stopTime,
    required this.status,
    required this.markedAt,
  });
  final String studentId, name, admissionNo, classLabel, guardianPhone;
  final String stopId, stopName;
  final int stopSeq;
  final String? stopTime;

  /// `present`, `absent`, or null when nobody has marked the child.
  final String? status;
  final DateTime? markedAt;
}

/// What a trip-status change came back with.
class TripStatus {
  const TripStatus({required this.status, this.startedAt, this.completedAt});
  final String status;
  final DateTime? startedAt, completedAt;
}

/* ------------------------------ front desk -------------------------------- */

class VisitorRow {
  const VisitorRow({
    required this.name,
    required this.purpose,
    required this.inAt,
    required this.outAt,
    required this.badge,
    this.logId = '',
    this.visitorId = '',
    this.status = '',
  });
  final String name, purpose, badge;
  final DateTime? inAt, outAt;

  /// The visit's own id, and the person's.
  ///
  /// These were not carried at all, and that absence is what made check-out
  /// dangerous: with nothing but a name to go on, `checkOut` re-found a
  /// visitor by name and then closed every open visit that matched. A visit is
  /// a row with an id; this is that id, so one tap closes one visit.
  final String logId, visitorId;

  /// `front_office_visitor_logs.status` — `'on_campus'`, `'checked_out'` or
  /// `'blocked'`, the only three values the column's CHECK allows
  /// (supabase/migrations/0154_front_office.sql:115-116).
  final String status;

  /// Inside means the LOG says so.
  ///
  /// `status` is the field the web's check-out refuses on ("This visitor has
  /// already checked out."), so reading it here keeps the phone's "Check out"
  /// pill and the desk's refusal in step rather than having each surface
  /// decide for itself from the timestamps. A row built before `status` was
  /// selected carries `''` — fall back to the timestamps in that case rather
  /// than declaring that everybody has left.
  bool get inside =>
      status.isEmpty ? (inAt != null && outAt == null) : status == 'on_campus';
}

/* -------------------------------------------------------------------------- */

class StaffModules {
  StaffModules._();

  static SupabaseClient? get _c => AppState.I.client;
  static String? get _school => AppState.I.liveSchoolId;
  static bool get _live =>
      AppState.I.session != null && !AppState.I.isShowroom;

  /// Overdue loans, plus how much the shelf holds.
  static Future<StaffLibraryBoard> library() async {
    final c = _c;
    final school = _school;
    if (c == null || !_live || school == null) return StaffLibraryBoard.empty;
    try {
      // `archived_at is null`, the way the web's "Books in the catalogue"
      // counts it (0470:83-86). A weeded title stayed in this figure, so a
      // school that has written books off read a larger shelf on the phone
      // than in the browser — two stock figures for one school.
      final books = await c
          .from('library_books')
          .select('id')
          .eq('school_id', school)
          .isFilter('archived_at', null)
          .count(CountOption.exact);

      final today = DateTime.now();
      final todayIso = isoDay(DateTime(today.year, today.month, today.day));

      /*
       * Two counts and a slice, rather than one slice counted twice.
       *
       * `onLoan` was `loans.length` over an UNORDERED `.limit(200)`, and the
       * overdue list was derived from that same window: a school with more
       * than 200 open loans read exactly "200 on loan" in the header, and
       * genuinely overdue books were missing from the list with nothing
       * saying so — whichever 200 rows Postgres handed back first. The
       * figures are counted in SQL now, over the whole school, which is where
       * the web counts them (`library_dashboard`, 0470:111-114).
       *
       * And the predicate is `status = 'issued'`, not `returned_at is null`.
       * `library_report_lost` sets `status = 'lost'` and LEAVES `returned_at`
       * null (0214:243), so a book the school has written off — and raised a
       * replacement charge for — sat on the phone's Overdue list for ever
       * with its day count climbing, after the web had resolved it. Overdue
       * is defined on `status` on both the web's screens
       * (0210_library_fines.sql:120-122; `/library/overdue`).
       */
      final onLoanCount = await c
          .from('library_loans')
          .select('id')
          .eq('school_id', school)
          .eq('status', 'issued')
          .count(CountOption.exact);

      final overdueTotal = await c
          .from('library_loans')
          .select('id')
          .eq('school_id', school)
          .eq('status', 'issued')
          .lt('due_date', todayIso)
          .count(CountOption.exact);

      // Ordered by due date, oldest first, so the 200 rows the slice does
      // carry are the ones the screen is for: the most overdue loans in the
      // school. An unordered slice could miss every one of them.
      final loans = await c
          .from('library_loans')
          .select('id, book_id, member_id, due_date, status')
          .eq('school_id', school)
          .eq('status', 'issued')
          .order('due_date', ascending: true)
          .limit(200) as List<dynamic>;
      final overdueRows = <LibraryLoanRow>[];
      final bookIds = <String>{}, memberIds = <String>{};
      for (final r in loans) {
        final m = (r as Map).cast<String, dynamic>();
        bookIds.add(_s(m['book_id']));
        memberIds.add(_s(m['member_id']));
      }

      final titles = <String, String>{};
      if (bookIds.isNotEmpty) {
        final rows = await c
            .from('library_books')
            .select('id, title')
            .inFilter('id', bookIds.where((x) => x.isNotEmpty).toList())
            as List<dynamic>;
        for (final r in rows) {
          final m = (r as Map).cast<String, dynamic>();
          titles[_s(m['id'])] = _s(m['title']);
        }
      }

      // Who has the book — read from `vw_library_members`.
      //
      // This used to select `member_code, student_id, staff_id` from
      // `library_members`, three columns that table has never had: a library
      // member is a discriminated reference (`member_type` + `member_id`) into
      // students or staff, deliberately not a foreign key into two tables
      // (supabase/migrations/0208_library_members.sql:27-28), and `member_code`
      // appears nowhere in the schema. PostgREST answered 42703/400, the catch
      // below swallowed it to a debugPrint, and every overdue row then fell
      // back to the literal "A member" — the one thing a librarian opens this
      // card to find out. The view resolves the person's name and their
      // admission/employee number the same way the web's `/library/overdue`
      // gets them out of `vw_library_loans` (0210_library_fines.sql:114-119),
      // and 0497 made it `security_invoker`, so RLS still answers per school.
      final members = <String, String>{};
      String? memberError;
      if (memberIds.isNotEmpty) {
        try {
          final rows = await c
              .from('vw_library_members')
              .select('id, display_name, identifier')
              .eq('school_id', school)
              .inFilter('id', memberIds.where((x) => x.isNotEmpty).toList())
              as List<dynamic>;
          for (final r in rows) {
            final m = (r as Map).cast<String, dynamic>();
            final who = _s(m['display_name']).trim();
            final code = _s(m['identifier']).trim();
            // A membership can outlive the student or staff row it points at
            // — that is what `person_missing` on the view is for — and the
            // view's `display_name` comes back null when it does. Say that
            // happened instead of naming somebody.
            members[_s(m['id'])] = who.isEmpty
                ? (code.isEmpty
                    ? 'Borrower record is missing'
                    : '$code · record missing')
                : (code.isEmpty ? who : '$who · $code');
          }
        } catch (e) {
          debugPrint('[modules] library members failed: $e');
          memberError = reasonOf(e);
        }
      }

      for (final r in loans) {
        final m = (r as Map).cast<String, dynamic>();
        final due = DateTime.tryParse(_s(m['due_date']));
        if (due == null) continue;
        final days = DateTime(today.year, today.month, today.day)
            .difference(DateTime(due.year, due.month, due.day))
            .inDays;
        if (days <= 0) continue;
        overdueRows.add(LibraryLoanRow(
          title: titles[_s(m['book_id'])] ?? 'A book',
          // Not a name we made up. Either the membership read failed (the
          // sentence is in `memberError`, already in the log) or this login
          // cannot see the membership row behind the loan. Both of those are
          // worth telling the librarian; the old literal "A member" read as
          // "the school does not record who borrowed it".
          member: members[_s(m['member_id'])] ??
              (memberError == null
                  ? 'Borrower not on the membership list'
                  : 'Borrower could not be read'),
          dueOn: due,
          overdueDays: days,
        ));
      }
      overdueRows.sort((a, b) => b.overdueDays.compareTo(a.overdueDays));

      return StaffLibraryBoard(
        titles: books.count,
        onLoan: onLoanCount.count,
        overdueCount: overdueTotal.count,
        overdue: overdueRows,
        loaded: true,
      );
    } catch (e) {
      debugPrint('[modules] library failed: $e');
      return StaffLibraryBoard(loaded: true, error: reasonOf(e));
    }
  }

  /// The fleet, and which route each bus is on.
  static Future<ModuleBoard<FleetRow>> fleet() async {
    final c = _c;
    final school = _school;
    if (c == null || !_live || school == null) return const ModuleBoard();
    try {
      final vehicles = await c
          .from('transport_vehicles')
          .select('id, registration_no, name, capacity, is_active')
          .eq('school_id', school)
          .order('name') as List<dynamic>;

      /*
       * Which bus runs which route THIS YEAR — 0551.
       *
       * This read was `.eq('school_id', school)` and nothing else, so every
       * route the school has ever run counted: a school preparing next year,
       * or one that has copied its routes forward, saw buses marked "On a
       * route" on the phone that are in the depot this year, and the header's
       * "N on a route" was inflated by every prior year's routes. The fleet
       * itself is NOT year-scoped — a bus is a physical asset — but the
       * column that says where it is deployed is.
       *
       * The null branch is deliberate and is the web's own rule
       * (`inTransportYear`, src/features/transport/year-scope.ts:56-73): with
       * no year selected, read the routes that carry no year either. Falling
       * through un-narrowed instead is "the bug the migration exists to end".
       */
      final year = AppState.I.activeYearId;
      final routeSel = c
          .from('transport_routes')
          .select('name, vehicle_id, is_active')
          .eq('school_id', school);
      final routes = await (year != null && year.isNotEmpty
          ? routeSel.eq('academic_session_id', year)
          : routeSel.isFilter('academic_session_id', null)) as List<dynamic>;

      final byVehicle = <String, Set<String>>{};
      for (final r in routes) {
        final m = (r as Map).cast<String, dynamic>();
        if (m['is_active'] == false) continue;
        final v = _s(m['vehicle_id']);
        if (v.isEmpty) continue;
        // A route name can appear twice — DEMO has two rows both called
        // "Palladam" — so this is a set, not a list.
        (byVehicle[v] ??= <String>{}).add(_s(m['name']));
      }

      return ModuleBoard(
        loaded: true,
        rows: [
          for (final v in vehicles)
            () {
              final m = (v as Map).cast<String, dynamic>();
              return FleetRow(
                registration: _s(m['registration_no']),
                name: _s(m['name']),
                capacity: _i(m['capacity']),
                active: m['is_active'] != false,
                routes: (byVehicle[_s(m['id'])] ?? const <String>{}).toList(),
              );
            }(),
        ],
      );
    } catch (e) {
      debugPrint('[modules] fleet failed: $e');
      return ModuleBoard(loaded: true, error: reasonOf(e));
    }
  }

  /* ----------------------------- bus register ----------------------------- */
  //
  // Every call below is a definer from 0663 that decides for itself who may
  // see which bus: the `transport` grant sees every run, a driver or attendant
  // only their own. Nothing here filters — it would only be a second opinion.

  static DateTime? _ts(Object? v) {
    final s = _s(v);
    return s.isEmpty ? null : DateTime.tryParse(s)?.toLocal();
  }

  /// The day's runs this login may see.
  static Future<ModuleBoard<TransportRun>> runs(DateTime day) async {
    final c = _c;
    if (c == null || !_live) return const ModuleBoard();
    try {
      final year = AppState.I.activeYearId;
      final rows = await c.rpc('transport_my_runs', params: {
        'p_date': isoDay(day),
        'p_session': (year == null || year.isEmpty) ? null : year,
      }) as List<dynamic>;
      return ModuleBoard(loaded: true, rows: [
        for (final r in rows)
          () {
            final m = (r as Map).cast<String, dynamic>();
            return TransportRun(
              routeId: _s(m['route_id']),
              routeName: _s(m['route_name']),
              routeCode: _s(m['route_code']),
              kind: _s(m['kind']),
              vehicleNo: _s(m['vehicle_no']),
              driverName: _s(m['driver_name']),
              driverPhone: _s(m['driver_phone']),
              attendantName: _s(m['attendant_name']),
              attendantPhone: _s(m['attendant_phone']),
              riders: _i(m['riders']),
              present: _i(m['present']),
              absent: _i(m['absent']),
              tripStatus: _s(m['trip_status']),
              startedAt: _ts(m['started_at']),
              completedAt: _ts(m['completed_at']),
              myRole: _s(m['my_role']),
              canMark: m['can_mark'] == true,
              // 0664; absent keys read as "no swap".
              vehicleChanged: m['vehicle_changed'] == true,
              driverChanged: m['driver_changed'] == true,
              attendantChanged: m['attendant_changed'] == true,
              usualVehicleNo: _s(m['usual_vehicle_no']),
              usualDriverName: _s(m['usual_driver_name']),
              usualAttendantName: _s(m['usual_attendant_name']),
              overrideId: _s(m['override_id']),
              overrideReason: _s(m['override_reason']),
            );
          }(),
      ]);
    } catch (e) {
      debugPrint('[modules] transport runs failed: $e');
      return ModuleBoard(loaded: true, error: reasonOf(e));
    }
  }

  /// The children on one run, in stop order.
  static Future<ModuleBoard<RosterRow>> roster(
      String routeId, String kind, DateTime day) async {
    final c = _c;
    if (c == null || !_live) return const ModuleBoard();
    try {
      final rows = await c.rpc('transport_run_roster', params: {
        'p_route': routeId,
        'p_kind': kind,
        'p_date': isoDay(day),
      }) as List<dynamic>;
      return ModuleBoard(loaded: true, rows: [
        for (final r in rows)
          () {
            final m = (r as Map).cast<String, dynamic>();
            final st = _s(m['status']);
            return RosterRow(
              studentId: _s(m['student_id']),
              name: _s(m['student_name']),
              admissionNo: _s(m['admission_no']),
              classLabel: _s(m['class_label']),
              guardianPhone: _s(m['guardian_phone']),
              stopId: _s(m['stop_id']),
              stopName: _s(m['stop_name']),
              stopSeq: _i(m['stop_seq']),
              stopTime: clockTime(m['stop_time']),
              status: st.isEmpty ? null : st,
              markedAt: _ts(m['marked_at']),
            );
          }(),
      ]);
    } catch (e) {
      debugPrint('[modules] transport roster failed: $e');
      return ModuleBoard(loaded: true, error: reasonOf(e));
    }
  }

  /// Writes marks; [marks] is student id → `present` / `absent` / null
  /// (clear). Returns null on success, else the reason it was refused.
  static Future<String?> markRun(String routeId, String kind, DateTime day,
      Map<String, String?> marks) async {
    final c = _c;
    if (c == null || !_live) return 'Sign in to mark the bus register.';
    try {
      final res = await c.rpc('transport_mark_run', params: {
        'p_route': routeId,
        'p_kind': kind,
        'p_date': isoDay(day),
        'p_marks': [
          for (final e in marks.entries)
            {'student_id': e.key, 'status': e.value},
        ],
        'p_method': 'app',
      });
      final skipped = _i((res as Map?)?['skipped']);
      return skipped > 0
          ? '$skipped child${skipped == 1 ? ' is' : 'ren are'} no longer on this run and were not marked.'
          : null;
    } catch (e) {
      debugPrint('[modules] transport mark failed: $e');
      return reasonOf(e);
    }
  }

  /// Starts or completes today's run: the new state, or the refusal.
  static Future<({TripStatus? trip, String? error})> setTripStatus(
      String routeId, String kind, String status) async {
    final c = _c;
    if (c == null || !_live) {
      return (trip: null, error: 'Sign in to start a trip.');
    }
    try {
      final rows = await c.rpc('transport_set_trip_status', params: {
        'p_route': routeId,
        'p_kind': kind,
        'p_status': status,
      }) as List<dynamic>;
      final m = rows.isEmpty
          ? const <String, dynamic>{}
          : (rows.first as Map).cast<String, dynamic>();
      return (
        trip: TripStatus(
          status: _s(m['status']).isEmpty ? status : _s(m['status']),
          startedAt: _ts(m['started_at']),
          completedAt: _ts(m['completed_at']),
        ),
        error: null,
      );
    } catch (e) {
      debugPrint('[modules] trip status failed: $e');
      return (trip: null, error: reasonOf(e));
    }
  }

  /* ---------------------------- bus swaps (0664) --------------------------- */

  /// Active buses and crew, for the swap sheet. Plain reads behind the
  /// `transport` grant — only a person who may swap is shown the sheet.
  static Future<SwapOptions> swapOptions() async {
    final c = _c;
    final school = _school;
    if (c == null || !_live || school == null) return const SwapOptions();
    try {
      final results = await Future.wait([
        c
            .from('transport_vehicles')
            .select('id, registration_no, name')
            .eq('school_id', school)
            .eq('is_active', true)
            .order('registration_no'),
        c
            .from('transport_drivers')
            .select('id, is_attendant, staff:staff(first_name, last_name)')
            .eq('school_id', school)
            .eq('is_active', true),
      ]);
      final vehicles = [
        for (final v in results[0] as List<dynamic>)
          () {
            final m = (v as Map).cast<String, dynamic>();
            final reg = _s(m['registration_no']);
            final name = _s(m['name']);
            return SwapChoice(
                _s(m['id']), name.isEmpty || name == reg ? reg : '$reg · $name');
          }(),
      ];
      final drivers = <SwapChoice>[];
      final attendants = <SwapChoice>[];
      for (final d in results[1] as List<dynamic>) {
        final m = (d as Map).cast<String, dynamic>();
        final st = (m['staff'] as Map?)?.cast<String, dynamic>() ?? const {};
        final name = '${_s(st['first_name'])} ${_s(st['last_name'])}'.trim();
        final choice = SwapChoice(_s(m['id']), name.isEmpty ? 'Unnamed' : name);
        (m['is_attendant'] == true ? attendants : drivers).add(choice);
      }
      drivers.sort((a, b) => a.label.compareTo(b.label));
      attendants.sort((a, b) => a.label.compareTo(b.label));
      return SwapOptions(vehicles: vehicles, drivers: drivers, attendants: attendants);
    } catch (e) {
      debugPrint('[modules] swap options failed: $e');
      return SwapOptions(error: reasonOf(e));
    }
  }

  /// A swap for one day ([to] null) or a from–to range. [kind] is `pickup`,
  /// `drop` or `both`; a null bus / driver / attendant keeps the usual one.
  /// Null on success, else why it was refused.
  static Future<String?> setSwap({
    required String routeId,
    required String kind,
    required DateTime from,
    DateTime? to,
    String? vehicleId,
    String? driverId,
    String? attendantId,
    String? reason,
  }) async {
    final c = _c;
    if (c == null || !_live) return 'Sign in to change a bus.';
    try {
      await c.rpc('transport_set_run_override', params: {
        'p_route': routeId,
        'p_kind': kind,
        'p_from': isoDay(from),
        'p_to': to == null ? null : isoDay(to),
        'p_vehicle': vehicleId,
        'p_driver': driverId,
        'p_attendant': attendantId,
        'p_reason': (reason ?? '').trim().isEmpty ? null : reason!.trim(),
      });
      return null;
    } catch (e) {
      debugPrint('[modules] set swap failed: $e');
      return reasonOf(e);
    }
  }

  /// Removes the swap on [kind] (`pickup` / `drop` / `both`) for the day(s).
  static Future<String?> clearSwap(String routeId, String kind, DateTime from,
      [DateTime? to]) async {
    final c = _c;
    if (c == null || !_live) return 'Sign in to change a bus.';
    try {
      await c.rpc('transport_clear_run_override', params: {
        'p_route': routeId,
        'p_kind': kind,
        'p_from': isoDay(from),
        'p_to': to == null ? null : isoDay(to),
      });
      return null;
    } catch (e) {
      debugPrint('[modules] clear swap failed: $e');
      return reasonOf(e);
    }
  }

  /// A permanent change to the route's usual bus / crew from [from] on.
  static Future<String?> setUsualCrew({
    required String routeId,
    required String kind,
    required DateTime from,
    String? vehicleId,
    String? driverId,
    String? attendantId,
  }) async {
    final c = _c;
    if (c == null || !_live) return 'Sign in to change a bus.';
    try {
      await c.rpc('transport_set_usual_crew', params: {
        'p_route': routeId,
        'p_kind': kind,
        'p_from': isoDay(from),
        'p_vehicle': vehicleId,
        'p_driver': driverId,
        'p_attendant': attendantId,
      });
      return null;
    } catch (e) {
      debugPrint('[modules] set usual crew failed: $e');
      return reasonOf(e);
    }
  }

  /// Today's visitor log.
  static Future<ModuleBoard<VisitorRow>> visitors() async {
    final c = _c;
    final school = _school;
    if (c == null || !_live || school == null) return const ModuleBoard();
    try {
      final now = DateTime.now();
      final midnight = DateTime(now.year, now.month, now.day).toUtc();
      final logs = await c
          .from('front_office_visitor_logs')
          // `status` as well as the two timestamps: it is the column
          // check-out keys off, and the log row carries the authoritative
          // answer to "is this person still on campus".
          .select(
              'id, visitor_id, purpose, badge_no, check_in_at, check_out_at, status')
          .eq('school_id', school)
          .gte('check_in_at', midnight.toIso8601String())
          .order('check_in_at', ascending: false)
          .limit(100) as List<dynamic>;

      final ids = <String>{
        for (final r in logs) _s((r as Map)['visitor_id']),
      }..removeWhere((x) => x.isEmpty);
      final names = <String, String>{};
      if (ids.isNotEmpty) {
        final rows = await c
            .from('front_office_visitors')
            .select('id, name')
            .inFilter('id', ids.toList()) as List<dynamic>;
        for (final r in rows) {
          final m = (r as Map).cast<String, dynamic>();
          names[_s(m['id'])] = _s(m['name']);
        }
      }

      return ModuleBoard(
        loaded: true,
        rows: [
          for (final r in logs)
            () {
              final m = (r as Map).cast<String, dynamic>();
              return VisitorRow(
                name: names[_s(m['visitor_id'])] ?? 'A visitor',
                purpose: _s(m['purpose']),
                badge: _s(m['badge_no']),
                inAt: DateTime.tryParse(_s(m['check_in_at']))?.toLocal(),
                outAt: DateTime.tryParse(_s(m['check_out_at']))?.toLocal(),
                logId: _s(m['id']),
                visitorId: _s(m['visitor_id']),
                status: _s(m['status']),
              );
            }(),
        ],
      );
    } catch (e) {
      debugPrint('[modules] visitors failed: $e');
      return ModuleBoard(loaded: true, error: reasonOf(e));
    }
  }

  /// Check a visitor in. Returns null on success, or a sentence.
  ///
  /// Two rows, because the front office keeps the PERSON apart from the VISIT:
  /// somebody who comes every week is one visitor and many logs.
  ///
  /// The person is found by CONTACT NUMBER, not by name. It used to be
  /// `ilike('name', clean).limit(1)` with no `order`, which made two unrelated
  /// "Ramesh Kumar"s one person — whichever master row Postgres happened to
  /// hand back first absorbed the other's visit history — while the same man
  /// giving "R. Kumar" today earned himself a second row. The web keys on
  /// `contact` (src/features/front-office/actions.ts:212-217) and the table is
  /// indexed for exactly that (`idx_fo_visitors_school_contact`, 0154); name
  /// is only an index there, never a matching key. Matching on the same field
  /// is also the only way a visitor the phone creates is ever found again by
  /// the desk, instead of being duplicated on their next visit.
  static Future<String?> checkIn({
    required String name,
    required String purpose,
    // `front_office_visitors.contact` is `text not null`
    // (supabase/migrations/0154_front_office.sql:75) and this insert simply
    // did not send it, so a first-time visitor could never be logged from the
    // phone: the clerk tapped "Issue gate pass" and got a raw Postgres
    // not-null-violation sentence in a snackbar. Only somebody whose name
    // already matched an existing master row got through at all.
    //
    // Named-optional rather than required so the check-in sheet, which has no
    // contact field yet, still compiles; a blank one is refused below with a
    // sentence a clerk can act on rather than left to come back as a 23502.
    String contact = '',
    String idProofType = '',
    String idProofNo = '',
    String vehicleNumber = '',
  }) async {
    final c = _c;
    final school = _school;
    if (c == null || !_live) return 'Not signed in.';
    if (school == null) return 'The school is not known yet.';
    final clean = name.trim();
    if (clean.isEmpty) return 'A visitor needs a name.';
    final phone = contact.trim();
    // The web's form asks for at least 7 characters ("Give a contact number",
    // src/features/front-office/schema.ts:70); the same floor applies here so
    // the two surfaces accept the same thing.
    if (phone.length < 7) {
      return 'A visitor needs a contact number the school can call back on.';
    }
    final why = purpose.trim();
    if (why.isEmpty) return 'A visit needs a purpose.';
    if (!AppState.I.can('front_office', 'edit')) {
      return 'Your login may see the gate log but not add to it.';
    }
    final proof = idProofNo.trim();

    try {
      // Blacklist screening, which the phone did not do at all.
      //
      // The school's block is a page-level rule, not a database one: nothing
      // in 0154 stops this insert, so a person the school has barred walked
      // straight in from the gate while the browser refused them. The web
      // reads `front_office_settings.block_on_blacklist_match` and matches on
      // whichever of `blacklist_match_fields` the school named
      // (src/features/front-office/actions.ts:152-209); same rule here, same
      // migration defaults when the settings row is missing — plenty of
      // tenants were created after 0154's seed block ran.
      //
      // Not the same consequences, and that is deliberate rather than
      // forgotten: the web also writes an audit `reject` and notifies admin
      // and the security role, and the phone has no recordAudit/notifyRole to
      // call. It refuses the registration; it cannot report it.
      var blockOnMatch = true;
      List<String> matchFields = const ['name', 'id_proof_no'];
      try {
        final s = await c
            .from('front_office_settings')
            .select('block_on_blacklist_match, blacklist_match_fields')
            .eq('school_id', school)
            .maybeSingle();
        if (s != null) {
          blockOnMatch = s['block_on_blacklist_match'] != false;
          final f = s['blacklist_match_fields'];
          if (f is List && f.isNotEmpty) matchFields = [for (final x in f) _s(x)];
        }
      } catch (e) {
        // A login that may write the gate log need not be able to read the
        // settings row. Screening then falls back to the migration's own
        // defaults rather than being skipped: the safe side of an unreadable
        // setting is to check, not to wave through.
        debugPrint('[modules] front office settings unreadable: $e');
      }

      if (blockOnMatch) {
        final barred = await c
            .from('front_office_blacklist')
            .select('name, id_proof_no, reason')
            .eq('school_id', school)
            .isFilter('removed_at', null) as List<dynamic>;
        final nameNorm = clean.toLowerCase();
        for (final r in barred) {
          final m = (r as Map).cast<String, dynamic>();
          final barredProof = _s(m['id_proof_no']).trim();
          final hit = (matchFields.contains('name') &&
                  _s(m['name']).trim().toLowerCase() == nameNorm) ||
              (matchFields.contains('id_proof_no') &&
                  proof.isNotEmpty &&
                  barredProof.isNotEmpty &&
                  barredProof == proof);
          if (hit) {
            final reason = _s(m['reason']).trim();
            return reason.isEmpty
                ? 'This visitor matches a blacklist record. Registration '
                    'cannot continue.'
                : 'This visitor matches a blacklist record. Reason: $reason. '
                    'Registration cannot continue.';
          }
        }
      }

      String? visitorId;
      final existing = await c
          .from('front_office_visitors')
          .select('id')
          .eq('school_id', school)
          .eq('contact', phone)
          .order('created_at', ascending: false)
          .limit(1) as List<dynamic>;
      if (existing.isNotEmpty) {
        visitorId = _s((existing.first as Map)['id']);
      } else {
        final made = await c
            .from('front_office_visitors')
            .insert({
              'school_id': school,
              'name': clean,
              'contact': phone,
              if (idProofType.trim().isNotEmpty)
                'id_proof_type': idProofType.trim(),
              if (proof.isNotEmpty) 'id_proof_no': proof,
              if (vehicleNumber.trim().isNotEmpty)
                'vehicle_number': vehicleNumber.trim(),
            })
            .select('id')
            .single();
        visitorId = _s(made['id']);
      }

      // A badge number, which the phone never minted — so every log row it
      // wrote came back `badge: ''` on the very screen that reads it out.
      // `visitor_badge` is one of the three document types the per-school
      // counter knows (0154:33), and since 0487 the function is security
      // definer and checks the caller's school and `front_office:edit`
      // itself, so the phone may call it exactly as the web does.
      String? badge;
      try {
        final n = await c.rpc('next_front_office_number', params: {
          'p_school_id': school,
          'p_doc_type': 'visitor_badge',
        });
        final minted = _s(n).trim();
        if (minted.isNotEmpty) badge = minted;
      } catch (e) {
        // A visit logged without a badge number is still a logged visit;
        // refusing the check-in because the counter would not answer would
        // turn a cosmetic gap into a closed gate.
        debugPrint('[modules] visitor badge number failed: $e');
      }

      await c.from('front_office_visitor_logs').insert({
        'school_id': school,
        'visitor_id': visitorId,
        'purpose': why,
        'badge_no': badge,
        'check_in_at': DateTime.now().toUtc().toIso8601String(),
        // No `status` key at all, which is what the web does too
        // (src/features/front-office/actions.ts:246-256): the column is
        // `not null default 'on_campus' check (status in ('on_campus',
        // 'checked_out','blocked'))` (0154:115-116). This used to send 'in',
        // a value that CHECK has never allowed, so every check-in from the
        // phone was rejected with 23514 whatever else was right about it.
        'created_by': AppState.I.session?.user.id,
      });
      return null;
    } catch (e) {
      debugPrint('[modules] check-in failed: $e');
      return reasonOf(e);
    }
  }

  /// Close one visit — that one, by its own id.
  ///
  /// This used to re-find the visitor by `ilike('name', v.name)` and then
  /// update `front_office_visitor_logs` filtered on nothing but the school,
  /// that visitor and `check_out_at is null`: no log id, no `.limit`, no
  /// `.select()`. Tapping "Check out" beside one row therefore stamped out
  /// EVERY open visit the name resolved to — a different person who happens to
  /// share it, and a second concurrent visit by the same person — and returned
  /// success when it had touched nothing at all. It also wrote
  /// `status: 'out'`, which the column's CHECK forbids, so in practice the
  /// statement aborted with 23514 and no visit ever closed from the phone.
  /// And it skipped the `front_office:edit` check its sibling `checkIn` makes.
  ///
  /// The web takes a single `logId`, refuses a log whose status is not
  /// `on_campus` ("This visitor has already checked out."), and updates that
  /// one row by id (src/features/front-office/actions.ts:371-418). Same rule
  /// here. The audit line and the `visitor.checked_out` alert to the host that
  /// it also fires have no counterpart on the phone.
  static Future<String?> checkOut(VisitorRow v) async {
    final c = _c;
    final school = _school;
    if (c == null || !_live || school == null) return 'Not signed in.';
    if (!AppState.I.can('front_office', 'edit')) {
      return 'Your login may see the gate log but not close a visit on it.';
    }
    // A row read by an older build of `visitors()` carries no log id, and
    // guessing which visit was meant is precisely how the old code closed the
    // wrong person's.
    if (v.logId.isEmpty) {
      return 'Refresh the gate log, then check this visitor out.';
    }
    try {
      final log = await c
          .from('front_office_visitor_logs')
          .select('id, status')
          .eq('school_id', school)
          .eq('id', v.logId)
          .maybeSingle();
      if (log == null) return 'That visit is no longer on the log.';
      if (_s(log['status']) != 'on_campus') {
        return 'This visitor has already checked out.';
      }

      final closed = await c
          .from('front_office_visitor_logs')
          .update({
            'check_out_at': DateTime.now().toUtc().toIso8601String(),
            // 'checked_out' — one of the three values the CHECK names. 'out'
            // was not one of them.
            'status': 'checked_out',
          })
          .eq('school_id', school)
          .eq('id', v.logId)
          .select('id') as List<dynamic>;
      // `.select()` so an update RLS quietly dropped is not reported as a
      // success. The old version returned null however many rows it had
      // touched, including none, and the screen reloaded saying nothing was
      // wrong.
      if (closed.isEmpty) return 'The school did not accept that check-out.';
      return null;
    } catch (e) {
      debugPrint('[modules] check-out failed: $e');
      return reasonOf(e);
    }
  }
}
