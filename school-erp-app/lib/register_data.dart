/// The class register, as the database actually keeps it.
///
/// ── What this replaces ───────────────────────────────────────────────────
/// `/staff/register` was a fixture, and a complete one: eight students written
/// into `AppState.reg`, a header hard-wired to "Class V A · Fri 23 Oct", no
/// class picker, no section picker, no date picker, and a Submit button that
/// called `submitRegister()` — which set a bool and raised a banner. Nothing
/// was ever written to `attendance`.
///
/// Worse, the staff HOME reads the real `attendance_dashboard()`. So the tile
/// could honestly say "Marked · 58 of 60 on roll" and the screen behind it
/// showed eight names that are not in the school.
///
/// ── Why there is no definer here ─────────────────────────────────────────
/// Unlike leave and payroll, marking a register is not "reading your own
/// record" — it is the attendance module's own work, and the web does it under
/// the marker's OWN rights: `saveAttendance` calls `requirePage('attendance',
/// 'edit')` and then writes with the user's client. A person who holds that
/// grant can read `classes`, `sections` and `students` and upsert `attendance`
/// already; a person who does not should not be marking anybody's register.
/// Adding a definer would widen exactly the thing the grant is for.
///
/// The upsert is on `(student_id, date)` — the table's own unique key — so
/// re-marking a day CORRECTS the row rather than filing a second one beside
/// it, which is the same key the web upserts on.
///
/// ── The three rules this file exists to hold ─────────────────────────────
/// Everything below was once shorter, and each shortcut wrote something the
/// browser would have refused:
///
///  1. A CLOSED year is read-only. `attendance` is one of the web's
///     `YEAR_LOCKED_PAGES`, and the grant alone used to be the whole of
///     `mayMark` — so a switched year chip put a live Save button over a
///     promoted year's roll. See `whyReadOnly`.
///  2. The status vocabulary is FIVE words and must round-trip exactly.
///     `leave` and `holiday` have no button on this screen, which is a reason
///     to hand them back untouched and not a reason to flatten them. See
///     `_letter`, `_word` and `_statusToWrite`.
///  3. An approved leave is an answer the school already gave. A child with
///     one defaults to `leave`, not to present. See `roll`.
///
/// ── The family is told now ───────────────────────────────────────────────
/// This header used to end by saying the phone could not tell anybody. The
/// browser's `saveAttendance` fires `attendance.student_absent` and
/// `attendance.late_arrival` per child whose mark CHANGED, and the phone
/// could not: `fireAlert` resolves rules, templates, recipients and channels
/// inside the Node process, there is no trigger on `attendance`, and there
/// was no endpoint to ask. So the same absence for the same child on the same
/// morning reached the family on four channels from a browser and reached
/// nobody from here, with no `communication_alert_log` row to explain it.
///
/// Reproducing the dispatcher in Dart would have been a second rulebook, so
/// what closed it is the route `src/app/api/mobile/alerts/route.ts`, reached
/// through [AlertPing]. [Register.save] asks for one firing per child whose
/// mark actually changed — the web's own rule, since Save re-submits the
/// whole class every time and a status the school already announced is not
/// news. The route re-reads the row before it believes any of it.
library;

import 'dart:async' show unawaited;

import 'package:flutter/foundation.dart' show debugPrint;
import 'package:supabase_flutter/supabase_flutter.dart';

import 'alert_ping.dart';
import 'app_state.dart';
import 'portal_data.dart' show isoDay, reasonOf;

/// One class a register may be taken for.
class RegisterClass {
  const RegisterClass({
    required this.id,
    required this.name,
    required this.sections,
  });
  final String id, name;

  /// (id, name). A class with no sections is marked whole.
  final List<(String, String)> sections;
}

/// A leave application covering the day the register is being taken for.
///
/// The register reads this for one reason: an approved leave is the school's
/// OWN answer about where the child is, and a register that defaults them to
/// present quietly cancels it. The web says so in as many words — "Marking
/// them present would quietly cancel the leave the office granted".
class RollLeave {
  const RollLeave({
    required this.status,
    required this.type,
    this.reason = '',
  });

  /// `approved` or `pending` — the only two the register asks for. A rejected
  /// or cancelled application is not a reason to expect a child to be away.
  final String status;
  final String type;
  final String reason;

  bool get approved => status == 'approved';

  /// What the web prints on the row: `LV` for a decision, `LV?` for a request
  /// still waiting on the office.
  String get badge => approved ? 'LV' : 'LV?';
}

/// The school calendar has this class off on the day being marked.
///
/// The web's `CalendarLeaveDay` (`features/calendar/class-leave.ts`). On such a
/// day there is no register: the browser shows the roll read-only and offers no
/// Save, and the 0634 trigger refuses present, late and absent from every
/// client. The phone used to find that out only after a full roll had been
/// tapped, as a refusal on Save.
class RegisterLeaveDay {
  const RegisterLeaveDay({required this.name, required this.wholeSchool});

  /// The leave's name on the calendar — "Diwali", "Class 10 study leave".
  final String name;
  final bool wholeSchool;
}

/// One answer a register row can be given: a built-in status (Present,
/// Absent, Late, Leave) or one of the school's own (0627) — "On Duty",
/// "Half day", "Medical" — as the school set them up on the web.
///
/// A school status COUNTS AS a built-in one, fixed when it was created, and
/// that is what every report, percentage and parent alert reads; [name] is
/// what the teacher picks. The 0627/0630 guard writes `status` and the share
/// of a day (`day_value`) from the id, so the phone only has to send both.
class RegisterStatus {
  const RegisterStatus({
    this.id,
    required this.code,
    required this.name,
    required this.countsAs,
    this.value = 1,
    this.isActive = true,
    this.description = '',
  });

  /// The school's status id, or null for a built-in one.
  final String? id;

  /// What a register cell prints — "P", "OD", "HD".
  final String code;
  final String name;

  /// The built-in word it is filed under: present, absent, late or leave.
  final String countsAs;

  /// How much of a present day it is worth (0630): 1, or 0.5 for a half day.
  final double value;
  final bool isActive;
  final String description;

  bool get isBuiltIn => id == null;
  bool get isHalfDay => value > 0 && value < 1;

  /// The roll's own letter for what it counts as — the colour it wears.
  String get letter => Register.letterOf(countsAs);

  /// "Counts as present · half a day", for the picker.
  String get meaning {
    final base = switch (countsAs) {
      'present' => 'Counts as present',
      'absent' => 'Counts as absent',
      'late' => 'Counts as late',
      'leave' => 'Counts as leave',
      _ => 'Counts as $countsAs',
    };
    return [
      if (description.trim().isNotEmpty) description.trim(),
      isHalfDay ? '$base · half a day' : base,
    ].join(' · ');
  }

  /// The four every register offers, in the web's order (`STATUSES` in
  /// `attendance-register.tsx`). Holiday is the school's word, never one
  /// child's, so it is not offered — only shown where the day already says it.
  static const builtIns = [
    RegisterStatus(code: 'P', name: 'Present', countsAs: 'present'),
    RegisterStatus(code: 'A', name: 'Absent', countsAs: 'absent', value: 0),
    RegisterStatus(code: 'L', name: 'Late', countsAs: 'late'),
    RegisterStatus(code: 'LV', name: 'Leave', countsAs: 'leave', value: 0),
  ];
}

/// One child on the roll, and what the register says about them today.
class RollRow {
  RollRow({
    required this.id,
    required this.name,
    required this.rollNo,
    required String status,
    required this.wasMarked,
    this.stored,
    this.leave,
    this.remark = '',
    this.typeName,
    this.typeId,
  })  : _opened = status,
        _status = status;

  final String id, name, rollNo;

  /// `P` present · `L` late · `A` absent · `LV` leave · `H` holiday.
  ///
  /// The screen cycles the first three; the other two exist because the TABLE
  /// has five states and a register that cannot express one of them must still
  /// be able to hand it back untouched.
  ///
  /// Setting it directly — a tap — answers with a BUILT-IN status: a child on
  /// "On Duty" taps to absent like any other present child (the web's rule).
  /// A school status is chosen through [pick].
  String get status => _status;
  set status(String code) {
    _status = code;
    _picked = false;
    _pickedType = null;
  }

  String _status;

  /// A status chosen from the full list ([pick]) — null with [_picked] true
  /// is an explicit built-in answer, which drops a school name the row had.
  bool _picked = false;
  RegisterStatus? _pickedType;

  /// Answer this row with one status from the full list — built-in or the
  /// school's own.
  void pick(RegisterStatus choice) {
    _status = choice.letter;
    _picked = true;
    _pickedType = choice.isBuiltIn ? null : choice;
  }

  /// The code the register OPENED on, kept so a save can tell a mark the
  /// teacher actually made from one she merely looked at. See [changed].
  final String _opened;

  /// Whether this row has been moved away from what the register opened on.
  ///
  /// This is the phone's equivalent of the web's `overrides[id] ?? row.status`:
  /// a row nobody touched is re-submitted exactly as it was read, which is the
  /// only way a status the screen has no button for survives a save.
  bool get changed => status != _opened || typeIdToWrite != typeId;

  /// The exact word `attendance` already holds for this child on this day, or
  /// null when the day was never marked for them.
  ///
  /// Kept as the stored WORD rather than as a code, because the code is a
  /// lossy view of it and the round trip has to be exact — see [Register.save].
  final String? stored;

  /// An application covering this day, when one exists and this login may see
  /// it. Null is "no leave, or no business knowing", and the two are the same
  /// thing as far as the register is concerned.
  final RollLeave? leave;

  /// Whether the register already held a mark for this child on this day —
  /// so the screen can say "this is a correction" rather than "this is new".
  final bool wasMarked;
  String remark;

  /// The school's own name for the stored mark — "On Duty", "Medical" (0627)
  /// — when the web marked the day with one. `status` is already what it
  /// counts as.
  ///
  /// Read so the phone says what the browser says about the same child. The
  /// save sends it back as [typeIdToWrite]: an untouched row keeps its name, a
  /// row the teacher tapped to another mark loses it, and a row she gave one
  /// of the school's statuses ([pick]) is saved with that one.
  final String? typeName;

  /// The school's status the day was stored with, or null (0627).
  final String? typeId;

  /// The school's status this row will be saved with: the one picked, else —
  /// while the row still says what was stored — the stored one, else none.
  String? get typeIdToWrite =>
      _picked ? _pickedType?.id : (status == _opened ? typeId : null);

  /// The school's status picked on this screen, if any.
  RegisterStatus? get pickedType => _picked ? _pickedType : null;

  /// The name to show — only while the row still says what was stored, or
  /// the name just picked. Once the teacher moves the mark by a tap, the old
  /// name no longer describes it.
  String? get shownType =>
      _picked ? _pickedType?.name : (status == _opened ? typeName : null);

  String get initials => AppState.initialsOf(name);
}

class RollBoard {
  const RollBoard({
    this.rows = const [],
    this.loaded = false,
    this.error,
    this.alreadyTaken = false,
    this.leaveDay,
    this.statuses = const [],
  });
  final List<RollRow> rows;

  /// The school's own statuses this register offers — the active ones, in
  /// the school's order — plus any retired one a child on this roll is
  /// already marked with, so that row can still say what it is.
  final List<RegisterStatus> statuses;

  /// Everything a row can be answered with: the four built-ins, then the
  /// school's own that are still offered.
  List<RegisterStatus> get choices =>
      [...RegisterStatus.builtIns, ...statuses.where((t) => t.isActive)];
  final bool loaded;
  final String? error;

  /// The register for this class and day has been taken before. Not a
  /// refusal — a correction is allowed — but the screen says so, because
  /// silently overwriting somebody else's marking is how a dispute starts.
  final bool alreadyTaken;

  /// The school calendar's leave covering this class on this day, or null
  /// when the register is open. See [RegisterLeaveDay].
  final RegisterLeaveDay? leaveDay;

  static const empty = RollBoard();
}

class Register {
  Register._();

  static SupabaseClient? get _c => AppState.I.client;

  /// Whether this login may actually write a register, HERE AND NOW.
  ///
  /// Checked before the Save button is drawn rather than after it is pressed:
  /// a read-only holder gets the roll without the button, instead of a button
  /// that fails.
  static bool get mayMark => whyReadOnly == null;

  /// Why the register cannot be written, or null when it can.
  ///
  /// ── The grant used to be the whole answer, and it is not ────────────────
  /// This was `AppState.I.can('attendance', 'edit')` alone, and the year chip
  /// in the staff header is fully switchable. So a teacher could pick a closed
  /// session, watch the pickers rebuild, get that year's roll — promoted
  /// history rows and all — and save marks into it with the button still live.
  /// Nothing downstream refused her: the RLS policy on `attendance` is
  /// `school_id = current_school_id() AND can_access('attendance', true)`,
  /// which has no year term in it at all.
  ///
  /// The browser refuses every one of those writes, in one place:
  /// `attendance` is in `YEAR_LOCKED_PAGES`, so `requirePage('attendance',
  /// 'edit')` throws `readOnlyMessage(year)` whenever the selected year is
  /// historical (`lib/academic-year.ts`, `lib/auth/session.ts`), and the page
  /// renders itself read-only to match through `canEditNow` — "Its registers
  /// can be read and printed, but not changed". This is that rule, on the
  /// phone, in the one place the phone has.
  ///
  /// ── Why `isCurrent` rather than a date comparison ───────────────────────
  /// The web separates a PAST year (read-only) from a FUTURE one (still
  /// writable) by ordering start dates. `my_page_session().years` returns no
  /// start date, so the phone cannot draw that line and treats "not the active
  /// session" as read-only — the same simplification the web's own parent
  /// portal makes (`isReadOnlyYear` is `Boolean(activeYear) && !isCurrent` in
  /// `lib/auth/parent-session.ts`), and the one this app already mirrors on
  /// the parent leave screen. Erring towards refusing a write in a year
  /// nobody is teaching is the safe direction for this particular table.
  ///
  /// A school with NO year marked active is deliberately not locked: there is
  /// nothing for the selection to be historical against, and refusing every
  /// register in the school over a missing flag would be a worse fault than
  /// the drift the lock prevents. Same carve-out, and same reasoning, as
  /// `getAcademicYear`'s own `isHistorical`.
  static String? get whyReadOnly {
    final app = AppState.I;
    if (!app.can('attendance', 'edit')) {
      return 'Your login may see the register but not change it.';
    }

    final selected = app.activeYear;
    if (selected == null || selected.isCurrent) return null;

    AcademicYear? active;
    for (final y in app.years) {
      if (y.isCurrent) {
        active = y;
        break;
      }
    }
    if (active == null) return null;

    return '${selected.label} is not the current academic year, so its '
        'register is read-only. Switch to ${active.label} to mark attendance.';
  }

  /// The school's calendar day — not the phone's.
  ///
  /// The future-date guard in [save] read `DateTime.now()`, which is the
  /// DEVICE's wall clock. A phone left on another timezone (or an emulator,
  /// which boots on UTC) answers with yesterday or tomorrow, so a register
  /// taken this morning was either refused as "that day has not happened yet"
  /// or filed under the wrong date — while `attendance_not_future`, the CHECK
  /// that has the last word, is measured against the DATABASE's `current_date`.
  /// Two clocks, one of them the user's, deciding what day it is.
  ///
  /// Same arithmetic as the web's `schoolToday()` (`lib/school-time.ts`): the
  /// UTC instant moved onto the school's wall clock. The offset is a constant
  /// there for exactly the reason it is one here — there is no timezone column
  /// on `schools`, and inventing one sideways in the mobile client would be a
  /// schema decision made in the wrong place.
  static const _schoolOffset = Duration(hours: 5, minutes: 30);

  static DateTime get schoolToday {
    final d = DateTime.now().toUtc().add(_schoolOffset);
    return DateTime(d.year, d.month, d.day);
  }

  /// The classes and sections this login may take a register for.
  ///
  /// A plain read, scoped by the same policies the web relies on — a teacher
  /// whose grant is scoped to their own sections gets their own sections back,
  /// and one scoped to the school gets the school.
  static Future<(List<RegisterClass>, String?)> classes() async {
    final c = _c;
    final app = AppState.I;
    final school = app.liveSchoolId;
    if (c == null || app.session == null || school == null) {
      return (const <RegisterClass>[], null);
    }
    try {
      var q = c
          .from('classes')
          .select('id, name, academic_session_id')
          .eq('school_id', school);
      final year = app.activeYearId;
      if (year != null) q = q.eq('academic_session_id', year);
      final classRows = await q.order('name') as List<dynamic>;

      final ids = <String>[
        for (final r in classRows) (r as Map)['id'].toString(),
      ];
      final sectionsByClass = <String, List<(String, String)>>{};
      if (ids.isNotEmpty) {
        final secRows = await c
            .from('sections')
            .select('id, name, class_id')
            .inFilter('class_id', ids)
            .order('name') as List<dynamic>;
        for (final r in secRows) {
          final m = (r as Map).cast<String, dynamic>();
          (sectionsByClass[m['class_id'].toString()] ??= [])
              .add((m['id'].toString(), (m['name'] ?? '').toString()));
        }
      }

      return (
        [
          for (final r in classRows)
            RegisterClass(
              id: (r as Map)['id'].toString(),
              name: (r['name'] ?? '').toString(),
              sections: sectionsByClass[r['id'].toString()] ?? const [],
            ),
        ],
        null,
      );
    } catch (e) {
      debugPrint('[register] classes failed: $e');
      return (const <RegisterClass>[], reasonOf(e));
    }
  }

  /// The roll for one class, section and day, with any marks already on it.
  ///
  /// Everyone defaults to present — EXCEPT a child the school has already
  /// approved a leave for. That is the move a teacher makes every morning —
  /// everyone is here, then correct the two who are not — and it is only a
  /// DEFAULT: nothing is written until Save.
  ///
  /// The leave exception is the web's, word for word: "Students with no row
  /// default to present … except where the school has already approved a
  /// leave for the date, which is a decision the register should not silently
  /// reverse" (`loadRegister`). Without it a one-tap morning save turned an
  /// approved absence into a present day, and the family that applied and the
  /// office that granted it were overruled by a teacher who was never told.
  static Future<RollBoard> roll({
    required String classId,
    required String className,
    String? sectionId,
    String? sectionName,
    required DateTime day,
  }) async {
    final c = _c;
    final app = AppState.I;
    final school = app.liveSchoolId;
    if (c == null || app.session == null || school == null) {
      return RollBoard.empty;
    }
    try {
      var q = c
          .from('students')
          .select('id, first_name, last_name, roll_no, status')
          .eq('school_id', school)
          .eq('class_id', classId);
      if (sectionId != null) q = q.eq('section_id', sectionId);
      final year = app.activeYearId;
      if (year != null) q = q.eq('academic_session_id', year);
      // A promoted row is that year's frozen history: `promote_students` copies
      // the child forward into a new, editable row and marks this one promoted
      // precisely so nothing writes against it again. The web excludes them
      // from both the roll and the marked-days strip (`.eq('promoted', false)`);
      // this read had no such term, so a closed year's register listed every
      // promoted pupil and offered to mark them.
      q = q.eq('promoted', false);

      final students = await q.order('roll_no', nullsFirst: false) as List<dynamic>;

      // A child who has left the school is not on the roll. The column is a
      // word rather than a flag, so anything that is not plainly active is
      // left out rather than guessed at.
      final live = [
        for (final r in students)
          if (((r as Map)['status'] ?? 'active').toString().toLowerCase() ==
              'active')
            r,
      ];

      final ids = <String>[
        for (final r in live) (r as Map<String, dynamic>)['id'].toString(),
      ];
      // (stored word, remark). The WORD, deliberately: the code this screen
      // cycles is a lossy view of it — there is no button for `holiday` and no
      // button for `leave` — and the save has to be able to hand back exactly
      // what it was given. See [RollRow.stored].
      final existing = <String, (String, String)>{};
      // student → the school's own status id the day was marked with (0627).
      final typeIdOf = <String, String>{};
      if (ids.isNotEmpty) {
        final marks = await c
            .from('attendance')
            .select('student_id, status, status_type_id, remark')
            .eq('date', isoDay(day))
            .inFilter('student_id', ids) as List<dynamic>;
        for (final r in marks) {
          final m = (r as Map).cast<String, dynamic>();
          final sid = m['student_id'].toString();
          existing[sid] = (
            (m['status'] ?? '').toString().trim().toLowerCase(),
            (m['remark'] ?? '').toString(),
          );
          final type = m['status_type_id'];
          if (type != null) typeIdOf[sid] = type.toString();
        }
      }

      // The school's own statuses — everything it set up on the web, so the
      // phone offers the same answers the browser does (On Duty, Half day…).
      // Archived ones are read too: a day already marked "On Duty" still says
      // so after the status is retired, which is the web's rule — but only the
      // active ones are OFFERED. A list that cannot be read costs the school's
      // names and nothing else: the four built-ins still mark the register.
      final typeNames = <String, String>{};
      final statuses = <RegisterStatus>[];
      try {
        final types = await c
            .from('student_attendance_status_types')
            .select('id, name, code, counts_as, attendance_value, is_active, description, sort_order')
            .eq('school_id', school)
            .order('sort_order')
            .order('name') as List<dynamic>;
        final used = typeIdOf.values.toSet();
        for (final r in types) {
          final m = (r as Map).cast<String, dynamic>();
          final id = m['id'].toString();
          final active = m['is_active'] != false;
          typeNames[id] = (m['name'] ?? '').toString();
          if (!active && !used.contains(id)) continue;
          final value = m['attendance_value'];
          statuses.add(RegisterStatus(
            id: id,
            code: (m['code'] ?? '').toString(),
            name: (m['name'] ?? '').toString(),
            countsAs: (m['counts_as'] ?? 'present').toString(),
            value: value is num ? value.toDouble() : double.tryParse('$value') ?? 1,
            isActive: active,
            description: (m['description'] ?? '').toString(),
          ));
        }
      } catch (e) {
        debugPrint('[register] school statuses not read: $e');
      }

      final leaveDay = await _calendarLeave(c, school, classId, day);

      // ── What the office has already decided about today ──────────────────
      //
      // Read on its own policy, not attendance's. `student_leave_requests`
      // admits a class teacher, a `student_leave` holder or a `students`
      // holder and nobody else, so a login holding only `attendance` gets an
      // empty list rather than an error — which is the intended degradation:
      // leave context is an aid to the person marking, never a precondition
      // for marking. Hence the try/catch that swallows rather than failing the
      // whole roll.
      //
      // Bounded by `student_id` as well as by the date, unlike the web's
      // equivalent: PostgREST answers with at most 1,000 rows and says nothing
      // about the rest, and a school-wide read on a popular date could push
      // this class's children outside the answer — which reads as "no leave"
      // and is the exact mistake this query exists to prevent.
      final leaves = <String, RollLeave>{};
      if (ids.isNotEmpty) {
        try {
          final rows = await c
              .from('student_leave_requests')
              .select('student_id, leave_type, status, reason')
              .lte('start_date', isoDay(day))
              .gte('end_date', isoDay(day))
              .inFilter('status', const ['approved', 'pending'])
              .inFilter('student_id', ids) as List<dynamic>;
          for (final r in rows) {
            final m = (r as Map).cast<String, dynamic>();
            final sid = m['student_id'].toString();
            // An approved request beats a pending one where a child has both:
            // the approved one is the school's own answer and the pending one
            // is still a question.
            if (leaves[sid]?.approved == true) continue;
            leaves[sid] = RollLeave(
              status: (m['status'] ?? '').toString(),
              type: (m['leave_type'] ?? '').toString(),
              reason: (m['reason'] ?? '').toString(),
            );
          }
        } catch (e) {
          debugPrint('[register] leave read refused (marking on): $e');
        }
      }

      final rows = <RollRow>[];
      for (final r in live) {
        final m = r as Map<String, dynamic>;
        final id = m['id'].toString();
        final was = existing[id];
        final leave = leaves[id];
        final name =
            '${m['first_name'] ?? ''} ${m['last_name'] ?? ''}'.trim();
        rows.add(RollRow(
          id: id,
          name: name.isEmpty ? 'A student' : name,
          rollNo: (m['roll_no'] ?? '').toString(),
          // `existing?.status ?? (leave?.status === 'approved' ? 'leave' :
          // 'present')` — the web's own line, in this app's codes. On a
          // calendar leave day an unanswered child is off, as the day is, and
          // not "present" (the web's register does the same); nothing can be
          // saved that day, so this is display only.
          status: was != null
              ? _letter(was.$1)
              : leaveDay != null
                  ? 'H'
                  : (leave?.approved == true ? 'LV' : 'P'),
          wasMarked: was != null,
          stored: was?.$1,
          leave: leave,
          remark: was?.$2 ?? '',
          typeName: typeNames[typeIdOf[id]],
          typeId: typeIdOf[id],
        ));
      }

      return RollBoard(
        rows: rows,
        loaded: true,
        alreadyTaken: existing.isNotEmpty,
        leaveDay: leaveDay,
        statuses: statuses,
      );
    } catch (e) {
      debugPrint('[register] roll failed: $e');
      return RollBoard(loaded: true, error: reasonOf(e));
    }
  }

  /// The school calendar's leave over this class on this day, or null.
  ///
  /// The web's `registerLeaveOn`, read with the marker's own client exactly as
  /// the browser reads it. A refusal to read is not a reason to stop marking:
  /// it answers null, and the 0634 trigger still has the last word on Save.
  static Future<RegisterLeaveDay?> _calendarLeave(
    SupabaseClient c,
    String school,
    String classId,
    DateTime day,
  ) async {
    try {
      final rows = await c
          .from('holidays')
          .select('name, start_date, is_school_wide, holiday_classes(class_id)')
          .eq('school_id', school)
          .eq('closes_school', true)
          .lte('start_date', isoDay(day))
          .gte('end_date', isoDay(day)) as List<dynamic>;
      return leaveDayFrom(rows, classId);
    } catch (e) {
      debugPrint('[register] calendar leave not read (marking on): $e');
      return null;
    }
  }

  /// Which of the closures covering the day speaks for this class.
  ///
  /// Whole-school leave first, then the earliest-starting leave that names the
  /// class — the order the 0634 trigger picks its refusal in, so the banner
  /// and the refusal name the same leave. Matched by class id: the calendar
  /// stores ids, and the trigger's name match within the register's year
  /// lands on the same class.
  static RegisterLeaveDay? leaveDayFrom(List<dynamic> rows, String classId) {
    final covering = [
      for (final r in rows) (r as Map).cast<String, dynamic>(),
    ]..sort((a, b) {
        final whole = (b['is_school_wide'] == true ? 1 : 0) -
            (a['is_school_wide'] == true ? 1 : 0);
        if (whole != 0) return whole;
        final start = (a['start_date'] ?? '')
            .toString()
            .compareTo((b['start_date'] ?? '').toString());
        if (start != 0) return start;
        return (a['name'] ?? '').toString().compareTo((b['name'] ?? '').toString());
      });
    for (final m in covering) {
      final whole = m['is_school_wide'] == true;
      final names = whole ||
          ((m['holiday_classes'] as List<dynamic>?) ?? const [])
              .any((j) => (j as Map)['class_id']?.toString() == classId);
      if (names) {
        return RegisterLeaveDay(
            name: (m['name'] ?? '').toString(), wholeSchool: whole);
      }
    }
    return null;
  }

  /// One tap in QUICK mode: present ⇄ absent, nothing in between.
  ///
  /// Quick mode is the web's default (`attendance-register.tsx`): everyone
  /// starts present and the teacher names only the children who are away. So
  /// a tap is a yes/no — late, leave and remarks are Detailed mode's work —
  /// and anything that is not present (late, holiday) taps back to present.
  ///
  /// A child the school approved leave for is the one exception, the web's
  /// own: leave → absent → present → leave, so it takes three taps to throw
  /// the office's decision away and one to get it back.
  static String quickNext(String status, {bool approvedLeave = false}) {
    if (approvedLeave) {
      return switch (status) {
        'LV' => 'A',
        'A' => 'P',
        _ => 'LV',
      };
    }
    return status == 'P' ? 'A' : 'P';
  }

  /// One tap in DETAILED mode, where late is one of the answers.
  ///
  /// An approved leave runs LV → A → P → LV, as in Quick mode; a holiday row
  /// has H in its own list so it is never silently turned into present; every
  /// other row runs P → L → A.
  static String detailedNext(String status, {bool approvedLeave = false}) {
    final order = approvedLeave
        ? const ['LV', 'A', 'P']
        : status == 'H'
            ? const ['H', 'P', 'A', 'L']
            : const ['P', 'L', 'A'];
    // A code none of these lists names advances to the first real mark
    // rather than crashing.
    final at = order.indexOf(status);
    return order[(at < 0 ? 0 : at + 1) % order.length];
  }

  /// The stored word → the code this screen shows.
  ///
  /// ── This used to read the first letter, and lost two states doing it ────
  /// It was `startsWith('a') → A`, `startsWith('l') || startsWith('t') → L`,
  /// everything else → `P`. The column holds five words, not three: 'leave'
  /// also starts with an l, so it came back as LATE, and 'holiday' matched
  /// nothing and fell through to PRESENT. Since the save wrote the whole roll
  /// back every time, opening a day and tapping Save — the one-tap morning act
  /// this screen is built around — rewrote every `leave` row as `late` and
  /// every `holiday` row as `present`. The child's granted leave was gone from
  /// the record, and because the reports count `leave` in the denominator only
  /// while `present` and `late` count in both, the class's percentage rose by
  /// exactly the amount of the corruption.
  ///
  /// So: whole words, matched exactly, one code each. The five are the check
  /// constraint's five (`0008_operations.sql`), which is also
  /// `features/attendance/schema.ts`'s `AttendanceStatus`.
  /// The stored word → the roll's code, for anything outside this file.
  static String letterOf(String status) => _letter(status);

  static String _letter(String status) => switch (status.trim().toLowerCase()) {
        'absent' => 'A',
        'late' => 'L',
        'leave' => 'LV',
        'holiday' => 'H',
        'present' => 'P',
        // Not reachable through the constraint, so this is a word a future
        // migration added and this build has not met. Showing it as present is
        // only a DISPLAY fallback — [RollRow.stored] keeps the real word and
        // [_statusToWrite] hands it straight back, so an unknown state is
        // shown loosely and saved exactly.
        _ => 'P',
      };

  /// The code → what the column actually stores.
  ///
  /// The web writes these words, so a register marked on the phone and one
  /// marked in the browser read the same on every report that counts them.
  static String _word(String letter) => switch (letter) {
        'A' => 'absent',
        'L' => 'late',
        'LV' => 'leave',
        'H' => 'holiday',
        _ => 'present',
      };

  /// What one row should actually be written as.
  ///
  /// The phone's form of the web's `overrides[id] ?? row.status`: a row the
  /// teacher moved is written as the code she left it on, and a row she never
  /// touched goes back as the exact word it was read as. That second half is
  /// the whole point — it is what lets a state this screen has no button for
  /// (`holiday`, written by the bulk upload's H, and a `leave` the office
  /// granted) survive a save instead of being flattened into one of three.
  static String _statusToWrite(RollRow r) {
    if (!r.changed && r.stored != null) return r.stored!;
    return _word(r.status);
  }

  /// Save the register. Returns null on success, or a sentence.
  static Future<String?> save({
    required List<RollRow> rows,
    required String className,
    String? sectionName,
    required DateTime day,
  }) async {
    final c = _c;
    final app = AppState.I;
    final school = app.liveSchoolId;
    if (c == null || app.session == null) return 'Not signed in.';
    if (school == null) return 'The school is not known yet.';
    if (rows.isEmpty) return 'There is nobody on this roll to mark.';

    // The grant AND the year. `whyReadOnly` is checked here as well as before
    // the Save button is drawn for the same reason the web checks it inside
    // `requirePage` rather than only in the page: a greyed-out button is not
    // read-only, the call is still there to be made, and the year can change
    // under a screen that is already open.
    final refusal = whyReadOnly;
    if (refusal != null) return refusal;

    // A mark belongs to a year.
    //
    // The payload used to OMIT the column when the session had not landed yet
    // — a cold start, or a `my_page_session()` that failed — and the column is
    // nullable, so the write succeeded and filed a register belonging to no
    // session at all. Every report scopes on `academic_session_id`, so those
    // rows are invisible to all of them while still holding the day's unique
    // `(student_id, date)` slot: the register reads as taken and counts
    // nowhere, and re-marking it properly later is an upsert onto rows nobody
    // can find. Refuse instead — the web has no equivalent path, because the
    // page cannot render without a session id to pass down.
    final yearId = app.activeYearId;
    if (yearId == null) {
      return 'The academic year has not loaded yet, so there is nothing to '
          'file this register under. Try again in a moment.';
    }

    // A register cannot be taken for a day that has not happened — measured on
    // the SCHOOL's calendar, not the device's. See [schoolToday].
    if (DateTime(day.year, day.month, day.day).isAfter(schoolToday)) {
      return 'That day has not happened yet.';
    }

    final stamp = DateTime.now().toUtc().toIso8601String();
    final payload = [
      for (final r in rows)
        {
          'school_id': school,
          'academic_session_id': yearId,
          'student_id': r.id,
          'class_name': className,
          'section': (sectionName ?? '').isEmpty ? null : sectionName,
          'date': isoDay(day),
          'status': _statusToWrite(r),
          // Always sent, null included — the web's rule (0627): an upsert
          // leaves out what it is not given, so a child moved from "On Duty"
          // back to plain present must be told to lose the name. The guard
          // then writes `status` and the half-day share from this id.
          'status_type_id': r.typeIdToWrite,
          'remark': r.remark.trim().isEmpty ? null : r.remark.trim(),
          'marked_by': app.session?.user.id,
          'updated_at': stamp,
        },
    ];

    try {
      // `(student_id, date)` is the table's own unique key, so re-marking a
      // day corrects the rows in place instead of filing a second register
      // beside the first. Same key the web upserts on.
      await c.from('attendance').upsert(payload, onConflict: 'student_id,date');

      /*
       * Tell the families, if the school has asked us to.
       *
       * ── Only a mark that CHANGED is announced ────────────────────────────
       * Save submits the whole class every time. A teacher who reopens the
       * register at 15:08 to add one child's remark re-submits the twelve
       * absences marked at 15:06, and announcing those again would be a
       * second "was marked absent" to the same twelve families, on the bell
       * and on the SMS bill. [RollRow.changed] is this side's form of the
       * web's `previous.get(id) === status` test: a row the teacher never
       * moved is a row the school already answered for. A child moved to
       * present and back to absent is correctly NOT re-announced — the stored
       * word never changed.
       *
       * ── Only absent and late ─────────────────────────────────────────────
       * The other three states have no alert in the catalogue. `leave` in
       * particular must not fire an absence: it is the office's own decision
       * and the family already knows.
       *
       * ── Why one request per child ────────────────────────────────────────
       * Because the message names the child. One firing for twelve absentees
       * would tell every one of those families about somebody else's child,
       * and twelve firings is also twelve rows in `communication_alert_log`,
       * which is what makes "was THIS parent told" answerable at all. Same
       * shape as the web's loop.
       *
       * Unawaited, and its failures never reach [save]'s return value: the
       * register is saved, and a queue having a bad afternoon may not be
       * reported to a teacher as a failed save. See [AlertPing]'s three rules.
       */
      final firings = <(String, Map<String, dynamic>)>[];
      for (final r in rows) {
        if (!r.changed) continue;
        final word = _statusToWrite(r);
        if (word != 'absent' && word != 'late') continue;
        firings.add((
          word == 'absent' ? 'attendance.student_absent' : 'attendance.late_arrival',
          // The row, not the message. Every word the family reads — the
          // child's name, the date, the class — is re-read server-side from
          // the mark this upsert just wrote, which is also what proves the
          // caller is the person who marked it.
          {'student_id': r.id, 'date': isoDay(day)},
        ));
      }
      if (firings.isNotEmpty) unawaited(AlertPing.fireAll(firings));

      return null;
    } catch (e) {
      debugPrint('[register] save failed: $e');
      return reasonOf(e);
    }
  }
}
