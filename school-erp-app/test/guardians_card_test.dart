import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:schooldemo_mobile/app_state.dart';
import 'package:schooldemo_mobile/parent_screens2.dart';
import 'package:schooldemo_mobile/sessions.dart';
import 'package:schooldemo_mobile/theme.dart';
import 'package:schooldemo_mobile/web_parity.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Who the school holds against a child.
///
/// This card named "Priya Sharma · Mother · this login · +91 98400 22317" and
/// "Rajesh Sharma · Father · +91 98400 22310" under every login there has
/// ever been — two invented people and two invented telephone numbers, drawn
/// as facts in the one place a family goes to check exactly that. It reads
/// the student's own record now.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final app = AppState.I;

  const kidId = 's-1';

  Future<void> pump(WidgetTester tester) async {
    // A viewport tall enough to build the whole page: the profile is a lazy
    // ListView and the Guardians card is well below a phone's fold, so a
    // 600px surface builds nothing to assert on.
    tester.view.physicalSize = const Size(500, 4000);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(
        theme: srTheme(Brightness.light), home: const ProfileScreen()));
    await tester.pump(const Duration(milliseconds: 600));
  }

  setUp(() async {
    // Out of the showroom: the demo shell keeps its demo family on purpose,
    // and it is the REAL login that must never be shown one.
    SharedPreferences.setMockInitialValues({
      'sr.accounts.v1': jsonEncode([
        SavedAccount(
          id: 'u-parent',
          email: 'sneha@example.com',
          refreshToken: 'rt-p',
          name: 'Sneha Kulkarni',
          school: 'Oakridge International',
          sub: 'Parent',
          roleKey: 'parent',
          grants: const {
            'parent_fees': {'view': true}
          },
        ).toJson()
      ]),
      'sr.accounts.active.v1': 'u-parent',
    });
    await app.loadSavedAccounts();
    expect(app.isShowroom, isFalse);

    app.liveChildren = const [
      Child('RK', 'Rhea Kulkarni', 'Class VIII · B', id: kidId, relation: 'mother'),
    ];
    app.pickChild(0);
    app.studentRecords.clear();
  });

  tearDown(() async {
    app.liveChildren = [];
    app.studentRecords.clear();
    app.pickChild(0);
    SharedPreferences.setMockInitialValues({});
    await app.loadSavedAccounts();
    app.liveSchoolName = null;
  });

  testWidgets('it names the adults on the record, not a fixture', (tester) async {
    app.studentRecords[kidId] = {
      'id': kidId,
      'first_name': 'Rhea',
      'last_name': 'Kulkarni',
      'father_name': 'Anil Kulkarni',
      'mother_name': 'Sneha Kulkarni',
      'guardian_name': 'Sneha Kulkarni',
      'guardian_phone': '+91 90000 11111',
    };
    await pump(tester);

    expect(find.text('Anil Kulkarni'), findsWidgets);
    expect(find.text('Sneha Kulkarni'), findsWidgets);
    expect(find.text('Priya Sharma'), findsNothing);
    expect(find.text('Rajesh Sharma'), findsNothing);
    expect(find.textContaining('+91 98400 22317'), findsNothing);
    expect(find.textContaining('+91 98400 22317'), findsNothing);
  });

  // The Guardians card is an app-only extra (see `web_parity.dart`): the web's
  // profile has no such card. The tests that read the card run only in a
  // build that draws it, `--dart-define=APP_ONLY_EXTRAS=true`; the default
  // build is held to the web's profile instead.
  testWidgets('by default there is no Guardians card, as on the web',
      (tester) async {
    app.studentRecords[kidId] = {
      'id': kidId,
      'father_name': 'Anil Kulkarni',
      'mother_name': 'Sneha Kulkarni',
    };
    await pump(tester);

    expect(find.text('Guardians'), findsNothing);
    expect(find.text('Mother · this login'), findsNothing);
    expect(find.textContaining('holds no parent or guardian'), findsNothing);
  }, skip: appOnlyExtras);

  testWidgets('this login is marked by the relation my_children() gave',
      (tester) async {
    app.studentRecords[kidId] = {
      'id': kidId,
      'father_name': 'Anil Kulkarni',
      'mother_name': 'Sneha Kulkarni',
    };
    await pump(tester);

    // The child was loaded with relation 'mother'.
    expect(find.text('Mother · this login'), findsOneWidget);
    expect(find.text('Father · no number on file'), findsOneWidget);
    expect(find.textContaining('Father · this login'), findsNothing);
  }, skip: !appOnlyExtras);

  testWidgets('a record with nobody on it says so, rather than inventing two',
      (tester) async {
    app.studentRecords[kidId] = {'id': kidId, 'first_name': 'Rhea'};
    await pump(tester);

    expect(find.textContaining('holds no parent or guardian against Rhea'),
        findsOneWidget);
    expect(find.text('Anil Kulkarni'), findsNothing);
  }, skip: !appOnlyExtras);

  testWidgets('the number on file is shown against the guardian only',
      (tester) async {
    app.studentRecords[kidId] = {
      'id': kidId,
      'father_name': 'Anil Kulkarni',
      'guardian_name': 'Vikram Rao',
      'guardian_phone': '+91 90000 11111',
    };
    await pump(tester);

    // RLS lets this login read its OWN guardians row and no other, so the
    // record's single number is the only one there is to show.
    expect(find.text('Guardian · +91 90000 11111'), findsOneWidget);
    expect(find.text('Father · no number on file'), findsOneWidget);
  }, skip: !appOnlyExtras);

  testWidgets('the demo shell still has a family to draw', (tester) async {
    SharedPreferences.setMockInitialValues({});
    await app.loadSavedAccounts();
    app.liveChildren = [];
    expect(app.isShowroom, isTrue);

    await pump(tester);

    // A fixture in the fixture shell is the honest thing — it was a fixture
    // under a real login that was the bug.
    expect(find.text('Priya Sharma'), findsWidgets);
    expect(find.text('Rajesh Sharma'), findsOneWidget);
  }, skip: !appOnlyExtras);

  testWidgets('the screen opens before the record has answered', (tester) async {
    // `AppState.d` answers the EMPTY record under a real session, so the
    // admission-number fallback `d.profile.first.$2` threw "Bad state: No
    // element" and took the whole Profile screen down — on every first
    // paint, and for good for a student with no admission number on file.
    app.studentRecords.clear();
    await pump(tester);

    expect(tester.takeException(), isNull);
    expect(find.text('Rhea Kulkarni'), findsWidgets);
    // The class still prints; only the missing number is dropped.
    expect(find.textContaining('Class VIII · B'), findsWidgets);
  });
}
