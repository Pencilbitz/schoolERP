import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:schoolradar_mobile/app_state.dart';
import 'package:schoolradar_mobile/doors.dart';
import 'package:schoolradar_mobile/splash_login.dart';
import 'package:schoolradar_mobile/theme.dart';

void main() {
  // The 'Explore with demo data' button this used to assert was removed from
  // the login screen before this test was last run, so the check had been
  // failing against a button that no longer exists. `AppState.demoMode` is
  // still the showroom's switch; there is simply no longer a door to it on
  // the sign-in screen.
  testWidgets('login is a single form without tabs or school name', (tester) async {
    await tester.pumpWidget(MaterialApp(
      theme: srTheme(Brightness.light),
      home: const LoginScreen(),
    ));
    await tester.pump();
    expect(find.text('Welcome back'), findsNothing);
    expect(find.text('Sign in'), findsOneWidget);
    expect(find.text('Parent'), findsNothing);
    expect(find.text('Staff'), findsNothing);
    expect(find.text('Greenwood High School'), findsNothing);
  });

  group('the workspace chooser draws real doors', () {
    // What this screen used to be: two `const` records naming Priya Sharma
    // and Sunita Nair at "Greenwood High School", asserted by this very test.
    // Both were invented, and nothing in the app ever navigated here, so the
    // fixtures were never seen and the promise on the sign-in screen was
    // never kept. The doors come from `AppState.doors` now — filled in by the
    // sign-in route, because `memberships_for` is revoked from
    // `authenticated` and a session may not enumerate its own schools.
    const demo = Door(
      schoolId: 'school-a',
      schoolName: 'Demo',
      schoolCode: 'DEMO',
      kind: 'staff',
      roleNames: ['Administrator'],
      isAdmin: true,
    );
    const demo01 = Door(
      schoolId: 'school-b',
      schoolName: 'Demo School 1',
      schoolCode: 'DEMOSCH01',
      kind: 'staff',
      roleNames: ['Administrator'],
      isAdmin: true,
    );

    Future<void> pump(WidgetTester tester) async {
      await tester.pumpWidget(MaterialApp(
        theme: srTheme(Brightness.light),
        home: const WorkspaceChooserScreen(),
      ));
      await tester.pump();
    }

    tearDown(() => AppState.I.doors = const []);

    testWidgets('a door it was given is the door it draws', (tester) async {
      AppState.I.doors = const [demo, demo01];
      await pump(tester);
      expect(find.text('Choose a workspace'), findsOneWidget);
      expect(find.text('This login opens 2 accounts.'), findsOneWidget);
      expect(find.text('Demo'), findsOneWidget);
      expect(find.text('Demo School 1'), findsOneWidget);
      expect(find.text('DEMO'), findsOneWidget);
      expect(find.text('DEMOSCH01'), findsOneWidget);
      // Both are staff doors at different schools, so the roles read the same
      // on both cards — what tells them apart is the school, which is the
      // whole reason the picker exists.
      expect(find.text('Administrator'), findsNWidgets(2));
    });

    testWidgets('nobody invented is on it', (tester) async {
      AppState.I.doors = const [demo, demo01];
      await pump(tester);
      expect(find.text('Priya Sharma'), findsNothing);
      expect(find.text('Sunita Nair'), findsNothing);
      expect(find.text('Greenwood High School'), findsNothing);
    });

    testWidgets('a list that has not arrived says so, rather than "none"',
        (tester) async {
      // The failure this guards: an empty `doors` is "not read yet", not "you
      // belong to no school". Telling somebody who holds two that they hold
      // none is worse than telling them nothing.
      AppState.I.doors = const [];
      await pump(tester);
      expect(find.text('Still reading your accounts'), findsOneWidget);
      expect(find.textContaining('opens 0'), findsNothing);
    });

    testWidgets('a parent door is labelled by its children, a staff door by its roles',
        (tester) async {
      AppState.I.doors = const [
        Door(
          schoolId: 'school-a',
          schoolName: 'Demo',
          schoolCode: 'DEMO',
          kind: 'parent',
          childNames: ['Nitya Agarwal'],
        ),
        demo,
      ];
      await pump(tester);
      expect(find.text('Nitya Agarwal'), findsOneWidget);
      expect(find.text('Administrator'), findsOneWidget);
      // One school, two doors — the pills are what separate them.
      expect(find.text('Parent'), findsOneWidget);
      expect(find.text('Staff'), findsOneWidget);
    });
  });

  group('a door knows where it lands', () {
    test('a parent door opens the family shell, a staff door the staff one', () {
      const parent = Door(
          schoolId: 'a', schoolName: 'A', schoolCode: 'A', kind: 'parent');
      const staff =
          Door(schoolId: 'a', schoolName: 'A', schoolCode: 'A', kind: 'staff');
      expect(parent.home, '/home');
      expect(staff.home, '/staff');
    });

    test('two doors at one school are not the same door', () {
      const parent = Door(
          schoolId: 'a', schoolName: 'A', schoolCode: 'A', kind: 'parent');
      const staff =
          Door(schoolId: 'a', schoolName: 'A', schoolCode: 'A', kind: 'staff');
      // Same school id. A teacher whose own child is enrolled holds both, and
      // entering one is not entering the other.
      expect(parent.sameAs(staff), isFalse);
      expect(parent.sameAs(parent), isTrue);
    });

    test('a refusal to parse is dropped, not guessed at', () {
      expect(Door.fromJson({'schoolId': 'a'}), isNull, reason: 'no kind');
      expect(Door.fromJson({'schoolId': 'a', 'kind': 'teacher'}), isNull,
          reason: 'a kind the shells do not have');
      expect(Door.fromJson({'kind': 'staff'}), isNull, reason: 'no school');
      expect(Door.fromJson('not a map'), isNull);
    });
  });
}
