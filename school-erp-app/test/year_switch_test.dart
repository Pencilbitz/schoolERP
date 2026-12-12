import 'package:flutter_test/flutter_test.dart';
import 'package:schoolradar_mobile/app_state.dart';
import 'package:schoolradar_mobile/theme.dart';

/// What a change of academic year has to invalidate.
///
/// `selectYear` moved the chip, re-fired three loaders and left everything
/// else exactly as it was — so the year changed and most of the app did not.
/// The screens that went stale all guard their read behind a plain `loaded`
/// bool with no year in it, and they check that bool in `initState`: once
/// mounted they never look again, which is precisely the state somebody is in
/// when they reach for the year chip.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final app = AppState.I;

  setUp(() {
    app.years = [
      const AcademicYear(id: 'y1', name: '2025-2026', isCurrent: false, isClosed: true),
      const AcademicYear(id: 'y2', name: '2026-2027', isCurrent: true),
    ];
    app.activeYearId = 'y2';
  });

  tearDown(() {
    app.years = [];
    app.activeYearId = null;
  });

  /// Put the app in the state it would be in after a year's worth of reading.
  void asIfRead() {
    app.calendarLoaded = true;
    app.liveEvents = [
      const SchoolEvent(11, 3, 'Diwali break', 'School closed', Tone.warning,
          'holiday', scope: 'Whole school'),
    ];
    app.myAttendanceLoaded = true;
    app.myPayslipsLoaded = true;
    app.studentDirectory = [
      {'id': 's-1', 'first_name': 'Rhea'},
    ];
    app.directoryTotal = 1;
    app.attendanceBoard = {'marked': 70, 'roll': 76};
    app.pendingApprovals = 5;
    app.studentRecords['s-1'] = {'id': 's-1', 'first_name': 'Rhea'};
  }

  test('a year change forgets everything that belonged to the old year', () {
    asIfRead();
    expect(app.calendarLoaded, isTrue);

    app.selectYear('y1');

    expect(app.activeYearId, 'y1');
    // The calendar: holidays belong to a session, and `calendarLoaded` had no
    // year in it, so the previous session's holidays were kept and the screen
    // would not read again.
    expect(app.calendarLoaded, isFalse);
    expect(app.liveEvents, isEmpty);
    // A teacher's own attendance and payslips.
    expect(app.myAttendanceLoaded, isFalse);
    expect(app.myPayslipsLoaded, isFalse);
    // The roll: a student enrolled in one session is simply not in another.
    expect(app.studentDirectory, isEmpty);
    expect(app.directoryTotal, 0);
    // The staff dashboards.
    expect(app.attendanceBoard, isNull);
    expect(app.pendingApprovals, 0);
    // And the per-student records, keyed on an id that is itself per-year.
    expect(app.studentRecords, isEmpty);
  });

  test('it leaves alone what is the same in every year', () {
    app.roleNames = ['Administrator'];
    app.roleKey = 'admin';
    app.liveSchoolName = 'Greenwood High School';
    app.grants = {
      'students': {'view': true}
    };
    final doorCount = app.doors.length;

    app.selectYear('y1');

    // The school, the login, its grants and its doors do not change with the
    // year — clearing them would flicker the whole shell for nothing.
    expect(app.liveSchoolName, 'Greenwood High School');
    expect(app.roleNames, ['Administrator']);
    expect(app.roleKey, 'admin');
    expect(app.grants['students']?['view'], isTrue);
    expect(app.doors, hasLength(doorCount));

    app.roleNames = [];
    app.roleKey = '';
    app.liveSchoolName = null;
    app.grants = {};
  });

  test('choosing the year already in use changes nothing', () {
    asIfRead();

    app.selectYear('y2');

    expect(app.calendarLoaded, isTrue, reason: 'no reset, so no re-read');
    expect(app.studentDirectory, hasLength(1));
  });

  test('a year this login does not hold is refused', () {
    asIfRead();

    app.selectYear('y-not-mine');

    expect(app.activeYearId, 'y2');
    expect(app.calendarLoaded, isTrue);
  });

  test('every listener hears about it', () {
    var heard = 0;
    void onChange() => heard++;
    app.addListener(onChange);
    addTearDown(() => app.removeListener(onChange));

    app.selectYear('y1');

    expect(heard, greaterThan(0),
        reason: 'every screen rebuilds off this one notification');
  });

  test('the epoch moves once per real change, so screens can watch it', () {
    final before = app.yearEpoch;

    app.selectYear('y1');
    expect(app.yearEpoch, before + 1);

    // Not on a no-op, and not on a year this login does not hold: a screen
    // that re-read on either would be re-reading on nothing.
    app.selectYear('y1');
    app.selectYear('y-not-mine');
    expect(app.yearEpoch, before + 1);

    app.selectYear('y2');
    expect(app.yearEpoch, before + 2);
  });
}
