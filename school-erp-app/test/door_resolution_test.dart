import 'package:flutter_test/flutter_test.dart';
import 'package:schoolradar_mobile/app_state.dart';
import 'package:schoolradar_mobile/doors.dart';

/// Which door the app thinks it is standing in — the one question a
/// teacher whose own child attends her school gets asked, and the one the
/// app used to answer for her.
///
/// `profiles.role` is a single column per LOGIN, and both of her doors write
/// it: `activate_membership` puts 'staff' there, `enter_parent_door` puts
/// 'parent'. So it can say which side of the product her ACCOUNT last
/// opened, anywhere, on any device — and never which of the two doors THIS
/// phone is in. Read as if it could, it placed her in the family portal
/// because she had looked at her daughter's report card in a browser, and
/// said nothing: `mustChooseDoor` was false, so the chooser the web always
/// shows her never opened here.
///
/// The session's own role (`my_session_context().role`, 0343) is the honest
/// answer, and `is_pinned` is how the app knows whether there is one.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final app = AppState.I;

  const school = 's-green';
  const staffDoor = Door(
    schoolId: school,
    schoolName: 'Greenwood High School',
    schoolCode: 'GREEN',
    kind: 'staff',
    roleNames: ['Teacher'],
  );
  const parentDoor = Door(
    schoolId: school,
    schoolName: 'Greenwood High School',
    schoolCode: 'GREEN',
    kind: 'parent',
    childNames: ['Aarthi Sharma'],
  );

  tearDown(() {
    app.doors = const [];
    app.activeDoor = null;
    app.sessionPinned = false;
    app.liveSchoolId = null;
    app.roleKey = '';
  });

  test('two doors at one school and no pin is a question, not a guess', () {
    app.doors = const [parentDoor, staffDoor];
    app.liveSchoolId = school;
    // What the account last did elsewhere. It used to decide this.
    app.roleKey = 'parent';
    app.sessionPinned = false;

    expect(app.standingDoor, isNull,
        reason: 'the role cannot tell two doors at one school apart');
    expect(app.mustChooseDoor, isTrue, reason: 'so the chooser must open');
  });

  test('the pin the server named wins, whatever the account-wide role says',
      () {
    app.doors = const [parentDoor, staffDoor];
    app.liveSchoolId = school;
    app.roleKey = 'staff';
    app.sessionPinned = true;
    app.activeDoor = staffDoor;

    expect(app.standingDoor?.kind, 'staff');
    expect(app.mustChooseDoor, isFalse);
    expect(app.homeRoute, '/staff');
  });

  test('a pinned session still resolves its door with no server to ask', () {
    // Offline, or a build with no portal host: `activeDoor` is unset, but the
    // role on a PINNED session is that session's own, so the fallback holds.
    app.doors = const [parentDoor, staffDoor];
    app.liveSchoolId = school;
    app.roleKey = 'staff';
    app.sessionPinned = true;

    expect(app.standingDoor?.kind, 'staff');
    expect(app.mustChooseDoor, isFalse);
  });

  test('one door is never a question, pinned or not', () {
    app.doors = const [parentDoor];
    app.liveSchoolId = school;
    app.roleKey = 'parent';
    app.sessionPinned = false;

    expect(app.mustChooseDoor, isFalse);
    expect(app.homeRoute, '/home');
  });
}
