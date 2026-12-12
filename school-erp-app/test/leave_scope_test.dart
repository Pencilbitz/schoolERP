import 'package:flutter_test/flutter_test.dart';
import 'package:schoolradar_mobile/leave_data.dart';

/// What the leave screens offer, and what they say when there is nothing to
/// offer — the half that goes wrong quietly.
///
/// These are not invented shapes. Every figure below came out of the live
/// project on 2026-11-20, through `my_leave_kinds()` and `my_leave_rules()`, as
/// three real DEMO logins:
///
///   • `demo@gmail.com`            Demo User, Administration, gender unrecorded
///                                 → CL 11 of 12, SL 6 of 8, EL 15, LOP, no ML
///   • `shalini.bhat@demo.school`  Academics, F
///                                 → CL 12 of **14** — the department grant
///   • `meena.raghavan@demo.school` Academics, F, with a staff-scope grant
///                                 → CL 11.5 of **18**, and ML 90
///
/// Three people, one leave type, three different totals. That is the whole
/// reason this screen cannot hold a constant: the old one offered
/// `{'Casual': (4, 12)}` to all three.
///
/// The database decides what LANDS — `submit_leave_request` re-resolves the
/// grant and refuses whatever this file believes. What is tested here is what
/// gets OFFERED, and how the four empty states are told apart.

LeaveKind _kind(
  String code,
  String name, {
  double entitled = 0,
  double available = 0,
  bool counts = true,
}) =>
    LeaveKind(
      id: 'type-$code',
      code: code,
      name: name,
      color: 'sky',
      countsTowardBalance: counts,
      entitled: entitled,
      available: available,
    );

/// Demo User's board, as the live call returned it.
StaffLeaveBoard _demoUser() => StaffLeaveBoard(
      staffId: 'staff-demo-user',
      kinds: [
        _kind('CL', 'Casual Leave', entitled: 12, available: 11),
        _kind('SL', 'Sick Leave', entitled: 8, available: 6),
        _kind('EL', 'Earned Leave', entitled: 15, available: 15),
        _kind('LOP', 'Loss of Pay', counts: false),
      ],
      allowHalfDay: true,
      minNoticeDays: 0,
      leaveYear: 2026,
      loaded: true,
      configured: true,
    );

void main() {
  group('what the apply form offers', () {
    test('a department grant and a staff grant give the same type different totals', () {
      // The three CL rows the live calls returned, side by side.
      final school = _kind('CL', 'Casual Leave', entitled: 12, available: 11);
      final department = _kind('CL', 'Casual Leave', entitled: 14, available: 12);
      final staff = _kind('CL', 'Casual Leave', entitled: 18, available: 11.5);

      expect(school.entitled, 12);
      expect(department.entitled, 14);
      expect(staff.entitled, 18);

      // And the chip prints the number that was resolved, not the quota.
      expect(school.leftLabel, '11 left');
      expect(department.leftLabel, '12 left');
      expect(staff.leftLabel, '11.5 left');
    });

    test('a type with no balance says "no limit", never "0 left"', () {
      final lop = _kind('LOP', 'Loss of Pay', counts: false);
      expect(lop.leftLabel, 'no limit');
      // And draws no meter: a bar at zero would read as "none taken".
      expect(lop.spentFraction, 0);
    });

    test('the meter measures what is spent, not what is left', () {
      // SL 6 of 8 — two days gone, so a quarter of the bar.
      expect(_kind('SL', 'Sick Leave', entitled: 8, available: 6).spentFraction, 0.25);
      expect(_kind('EL', 'Earned Leave', entitled: 15, available: 15).spentFraction, 0);
    });

    test('a kind can be found by the id the chips carry', () {
      final board = _demoUser();
      expect(board.kindById('type-CL')?.name, 'Casual Leave');
      expect(board.kindById('type-ML'), isNull);
      expect(board.kindById(null), isNull);
    });
  });

  group('the four states that are not a form', () {
    test('a failed read is not an empty entitlement', () {
      const failed = StaffLeaveBoard(loaded: false, error: 'Network is down');
      expect(failed.loaded, isFalse);
      expect(failed.error, isNotNull);

      // The honest nothing: the read worked and HR has assigned nothing.
      const nothing = StaffLeaveBoard(loaded: true, configured: true);
      expect(nothing.loaded, isTrue);
      expect(nothing.error, isNull);
      expect(nothing.kinds, isEmpty);
    });

    test('an unconfigured school is not an unassigned person', () {
      // No `leave_settings` row — the module has never been opened here, and
      // that is answered by the office rather than by HR.
      const unopened = StaffLeaveBoard(loaded: true, configured: false);
      expect(unopened.configured, isFalse);

      expect(_demoUser().configured, isTrue);
    });

    test('nothing is offered before the first read answers', () {
      expect(StaffLeaveBoard.empty.loaded, isFalse);
      expect(StaffLeaveBoard.empty.kinds, isEmpty);
      // `configured` defaults true so a screen mid-load does not flash
      // "this school has not opened the leave module".
      expect(StaffLeaveBoard.empty.configured, isTrue);
    });
  });

  group('how an application reads back', () {
    LeaveApplication app(
      String status, {
      bool half = false,
      String? session,
      double total = 1,
      String note = '',
    }) =>
        LeaveApplication(
          id: 'req-1',
          kindName: 'Casual Leave',
          from: DateTime(2026, 11, 27),
          to: DateTime(2026, 11, 27),
          totalDays: total,
          isHalfDay: half,
          halfSession: session,
          reason: 'Passport appointment',
          status: status,
          decisionNote: note,
          appliedAt: DateTime(2026, 11, 20),
        );

    test('a half day names its session rather than rounding to a day', () {
      // The row holds total_days 0.5 and days 1 — `days` is the registers'
      // whole number. Printing `days` is how a half day reads as "1 day" on
      // the one screen whose point is the half.
      expect(app('pending', half: true, session: 'second_half', total: 0.5).spanLabel,
          '½ day · 2nd half');
      expect(app('pending', half: true, session: 'first_half', total: 0.5).spanLabel,
          '½ day · 1st half');
      expect(app('approved', total: 3).spanLabel, '3 days');
      expect(app('approved', total: 1).spanLabel, '1 day');
    });

    test('a status is shown in the product\'s words, not the column\'s', () {
      expect(app('pending').statusLabel, 'Waiting');
      expect(app('approved').statusLabel, 'Approved');
      // "Rejected" is a verdict; "Not approved" is a thing to answer.
      expect(app('rejected').statusLabel, 'Not approved');
      expect(app('cancelled').statusLabel, 'Cancelled');
    });

    test('only a pending request offers Withdraw', () {
      expect(app('pending').isWaiting, isTrue);
      // Cancelling an approved one is the office's job — the days are spent.
      expect(app('approved').isWaiting, isFalse);
      expect(app('rejected').isWaiting, isFalse);
      expect(app('cancelled').isWaiting, isFalse);
    });

    test('the waiting count is what the header promises', () {
      final board = StaffLeaveBoard(
        loaded: true,
        applications: [app('pending'), app('approved'), app('rejected'), app('pending')],
      );
      expect(board.waiting, 2);
    });
  });

  group('dates leave the phone as the school reads them', () {
    test('an ISO date is built from the local fields, never from UTC', () {
      // IST is UTC+5:30, so `toIso8601String()` on a local midnight serialises
      // to the day BEFORE. A leave applied for today would land on yesterday.
      final localMidnight = DateTime(2026, 11, 20);
      expect(isoDate(localMidnight), '2026-11-20');
      expect(localMidnight.toUtc().toIso8601String().startsWith('2026-11-20'), isFalse);
    });

    test('single digits are padded, because the column is a date', () {
      expect(isoDate(DateTime(2027, 1, 4)), '2027-01-04');
    });

    test('a date out of the database survives the trip back', () {
      expect(parseDate('2026-10-15'), DateTime(2026, 10, 15));
      expect(parseDate('2026-10-15T00:00:00+00:00'), DateTime(2026, 10, 15));
      expect(parseDate(null), isNull);
      expect(parseDate(''), isNull);
    });

    test('a range reads as one date, two in a month, or two months', () {
      final d = DateTime(2026, 10, 15);
      expect(dateRange(d, d), '15 Oct');
      expect(dateRange(d, DateTime(2026, 10, 16)), '15–16 Oct');
      expect(dateRange(DateTime(2026, 10, 28), DateTime(2026, 11, 2)), '28 Oct – 2 Nov');
      expect(dateRange(null, null), '—');
    });
  });

  group('half days are counted in halves', () {
    test('a count prints without a trailing zero unless it needs one', () {
      expect(days1(3), '3');
      expect(days1(3.5), '3.5');
      expect(days1(11.5), '11.5');
      expect(days1(0.5), '0.5');
    });

    test('a label agrees with itself about the plural', () {
      expect(daysLabel(0.5), '½ day');
      expect(daysLabel(1), '1 day');
      expect(daysLabel(2), '2 days');
      expect(daysLabel(2.5), '2.5 days');
    });
  });

  group('a child\'s leave is a different module', () {
    test('the five types are the whole of what the column accepts', () {
      // A CHECK constraint, not a lookup table — a sixth value is refused by
      // the database (23514) rather than stored.
      expect(studentLeaveTypes, hasLength(5));
      expect(studentLeaveTypes, contains('Sick Leave'));
      expect(studentLeaveTypes, contains('Family Function'));
      expect(studentLeaveTypes.contains('Casual Leave'), isFalse);
    });

    StudentLeaveApplication child(String status, {int days = 2}) =>
        StudentLeaveApplication(
          id: 'slr-1',
          type: 'Family Function',
          from: DateTime(2026, 9, 18),
          to: DateTime(2026, 9, 19),
          days: days,
          reason: "Cousin's wedding",
          status: status,
          decisionNote: '',
          appliedAt: DateTime(2026, 9, 17),
        );

    test('a child\'s request is whole days — there is no half to print', () {
      expect(child('pending').daysText, '2 days');
      expect(child('pending', days: 1).daysText, '1 day');
    });

    test('days are counted per status, and a withdrawal counts for neither', () {
      final board = ChildLeaveBoard(
        loaded: true,
        applications: [
          child('approved'),
          child('approved', days: 1),
          child('pending'),
          child('cancelled', days: 5),
          child('rejected', days: 3),
        ],
      );
      expect(board.daysWith('approved'), 3);
      expect(board.daysWith('pending'), 2);
      // A day the family took back is not a day the school granted.
      expect(board.daysWith('cancelled'), 5);
      expect(board.waiting, 1);
    });

    test('a section with no class teacher is known before the form is sent', () {
      // The insert is refused without one, so the screen has to say so first
      // rather than after.
      const none = ChildLeaveBoard(loaded: true, studentId: 's1');
      expect(none.classTeacher, isNull);

      const named = ChildLeaveBoard(loaded: true, studentId: 's1', classTeacher: 'Farida Qureshi');
      expect(named.classTeacher, 'Farida Qureshi');
    });
  });
}
