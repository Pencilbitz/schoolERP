import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:schooldemo_mobile/app_state.dart';
import 'package:schooldemo_mobile/doors.dart';
import 'package:schooldemo_mobile/parent_screens.dart';
import 'package:schooldemo_mobile/sessions.dart';
import 'package:schooldemo_mobile/splash_login.dart';
import 'package:schooldemo_mobile/theme.dart';
import 'package:schooldemo_mobile/widgets.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// The app bar is the one piece of chrome on every signed-in screen, and
/// everything below it is read in its terms: a figure means one thing in
/// this school and another in the next, one thing for this child and another
/// for their sibling. These are the facts it must never stop stating.
void main() {
  final app = AppState.I;

  setUp(() {
    app.years = [
      const AcademicYear(id: 'y1', name: '2025-2026', isCurrent: false, isClosed: true),
      const AcademicYear(id: 'y2', name: '2026-2027', isCurrent: true),
    ];
    app.activeYearId = 'y2';
    app.roleNames = ['Class teacher V A'];
    app.doors = const [
      Door(
          schoolId: 'a',
          schoolName: 'Greenwood High School',
          schoolCode: 'GREEN',
          kind: 'staff',
          roleNames: ['Class teacher V A']),
      Door(
          schoolId: 'b',
          schoolName: 'Oakridge International',
          schoolCode: 'OAK',
          kind: 'parent',
          childNames: ['Aarav Sharma']),
    ];
  });

  tearDown(() {
    app.years = [];
    app.activeYearId = null;
    app.roleNames = [];
    app.doors = const [];
    app.activeDoor = null;
    app.pickChild(0);
  });

  /// Everything the bar actually prints, as one string.
  ///
  /// Finders that match a single Text are no good here: the bar holds the
  /// person's name AND the child's, and a surname appears in both.
  String barText(WidgetTester tester) {
    final out = StringBuffer();
    for (final t in tester.widgetList<Text>(
        find.descendant(of: find.byType(SRAppBar), matching: find.byType(Text)))) {
      out.write(t.data ?? t.textSpan?.toPlainText() ?? '');
      out.write(' | ');
    }
    return out.toString();
  }

  Future<void> pump(WidgetTester tester, Widget home) async {
    await tester.pumpWidget(MaterialApp(theme: srTheme(Brightness.light), home: home));
    await tester.pump(const Duration(milliseconds: 600));
  }

  group('the bar states where you are', () {
    testWidgets('the school, the login and the role, on an ordinary page',
        (tester) async {
      await app.switchAccount(1); // the showroom's teacher
      addTearDown(() => app.switchAccount(0));
      await pump(tester, const HomeScreen());

      expect(find.byType(SRAppBar), findsOneWidget);
      expect(find.text('Greenwood High School'), findsWidgets);
      // Who is being looked at, beside what the school calls them. The
      // greeting below says only a first name, and a first name does not
      // tell two accounts on one phone apart.
      expect(
          find.descendant(
              of: find.byType(SRAppBar),
              matching: find.text('Sunita Nair · Class teacher V A')),
          findsOneWidget);
    });

    // A family's bar carries their name alone (see `SRAppBar`): who they are
    // to the child is on Profile and in the account sheet, and the children
    // have the circle and the home strip.
    testWidgets('a family login is named, with no role beside it',
        (tester) async {
      await pump(tester, const HomeScreen());

      expect(find.text('Greenwood High School'), findsWidgets);
      expect(
          find.descendant(
              of: find.byType(SRAppBar), matching: find.text('Priya Sharma')),
          findsOneWidget);
      expect(barText(tester), isNot(contains('Class teacher V A')));
      expect(barText(tester), isNot(contains('Parent')));
    });

    testWidgets('the academic year rides in the bar, not in the page head',
        (tester) async {
      await pump(tester, const HomeScreen());

      expect(
          find.descendant(of: find.byType(SRAppBar), matching: find.byType(YearChip)),
          findsOneWidget);
      // One chip, not two: it used to be drawn again by every PageHead that
      // had no trailing control of its own.
      expect(find.text('26–27'), findsOneWidget);
    });

    testWidgets('it does not scroll away with the page', (tester) async {
      await pump(tester, const HomeScreen());
      await tester.drag(find.byType(ListView).first, const Offset(0, -400));
      await tester.pump(const Duration(milliseconds: 300));

      expect(find.byType(SRAppBar), findsOneWidget);
      expect(
          find.descendant(
              of: find.byType(SRAppBar), matching: find.byType(AccountSwitcher)),
          findsOneWidget);
    });

    testWidgets('sign-in and the chooser carry no bar — there is no school yet',
        (tester) async {
      await pump(tester, const LoginScreen());
      expect(find.byType(SRAppBar), findsNothing);

      await pump(tester, const WorkspaceChooserScreen());
      expect(find.byType(SRAppBar), findsNothing);
    });
  });

  group('a family is told which child', () {
    /// The bar's circle, found by what it says on long-press.
    Finder circle(String name, String klass) => find.descendant(
        of: find.byType(SRAppBar), matching: find.byTooltip('$name · $klass'));

    /// Everything the home strip prints, as one string.
    String stripText(WidgetTester tester) => [
          for (final t in tester.widgetList<Text>(find.descendant(
              of: find.byType(ChildStrip), matching: find.byType(Text))))
            t.data ?? '',
        ].join(' | ');

    testWidgets('the bar circle and the home strip name the child and class',
        (tester) async {
      await pump(tester, const HomeScreen());

      // `klass` carries both halves — "Class V · A" is the room, and a
      // sibling in the same class but another section is a different child.
      expect(circle('Aarav Sharma', 'Class V · A'), findsOneWidget);
      expect(stripText(tester), contains('Aarav Sharma'));
      expect(stripText(tester), contains('Class V · A'));
      // Two children: both are on the strip, so the other is one tap away.
      expect(stripText(tester), contains('Myra Sharma'));
      // The full-width band is gone from the bar.
      expect(barText(tester), isNot(contains('Aarav')));
    });

    testWidgets('tapping the circle opens the picker, and picking swaps the child',
        (tester) async {
      await pump(tester, const HomeScreen());
      expect(app.child.name, 'Aarav Sharma');

      await tester.tap(circle('Aarav Sharma', 'Class V · A'));
      await tester.pumpAndSettle();

      expect(find.text('Your children'), findsOneWidget);
      await tester.tap(find.text('Myra Sharma').last);
      await tester.pumpAndSettle();

      expect(app.child.name, 'Myra Sharma');
      // Asserted on what is DRAWN: a const child of SRAppBar's builder is
      // never rebuilt by it, so the circle needs its own listener.
      expect(circle('Myra Sharma', 'LKG · A'), findsOneWidget);
      expect(circle('Aarav Sharma', 'Class V · A'), findsNothing);
    });

    testWidgets('tapping a sibling on the home strip switches the child',
        (tester) async {
      await pump(tester, const HomeScreen());

      await tester.tap(find.descendant(
          of: find.byType(ChildStrip), matching: find.text('Myra Sharma')));
      await tester.pumpAndSettle();

      expect(app.child.name, 'Myra Sharma');
      expect(circle('Myra Sharma', 'LKG · A'), findsOneWidget);
    });

    testWidgets('the circle and strip follow children that arrive after the first paint',
        (tester) async {
      await pump(tester, const HomeScreen());
      expect(circle('Aarav Sharma', 'Class V · A'), findsOneWidget);

      app.liveChildren = const [
        Child('RK', 'Rhea Kulkarni', 'Class VIII · B'),
        Child('VK', 'Vihaan Kulkarni', 'Class III · C'),
      ];
      addTearDown(() => app.liveChildren = []);
      app.pickChild(0);
      await tester.pump(const Duration(milliseconds: 300));

      expect(circle('Rhea Kulkarni', 'Class VIII · B'), findsOneWidget);
      expect(stripText(tester), contains('Rhea Kulkarni'));
      expect(stripText(tester), isNot(contains('Aarav')));
    });

    testWidgets('a family with one child gets no circle and no strip',
        (tester) async {
      app.liveChildren = const [Child('RK', 'Rhea Kulkarni', 'Class VIII · B')];
      addTearDown(() => app.liveChildren = []);
      app.pickChild(0);
      await pump(tester, const HomeScreen());

      expect(circle('Rhea Kulkarni', 'Class VIII · B'), findsNothing);
      expect(find.descendant(
              of: find.byType(ChildStrip), matching: find.byType(Text)),
          findsNothing);
    });

    testWidgets('the live children are named, not the fixture', (tester) async {
      app.liveChildren = const [
        Child('RK', 'Rhea Kulkarni', 'Class VIII · B'),
        Child('VK', 'Vihaan Kulkarni', 'Class III · C'),
      ];
      addTearDown(() => app.liveChildren = []);
      await pump(tester, const HomeScreen());

      expect(circle('Rhea Kulkarni', 'Class VIII · B'), findsOneWidget);
      expect(stripText(tester), contains('Vihaan Kulkarni'));
      expect(stripText(tester), isNot(contains('Aarav')));
    });

    testWidgets('a staff login gets no child circle', (tester) async {
      await app.switchAccount(1); // the showroom's teacher
      addTearDown(() => app.switchAccount(0));
      await pump(tester, const HomeScreen());

      expect(circle('Aarav Sharma', 'Class V · A'), findsNothing);
    });
  });

  // Its own group, because leaving the showroom means filling the vault —
  // the AppState singleton is shared by every test in this file, so this one
  // puts it back when it is done.
  group('a real login never sees the showroom family', () {
    final saved = SavedAccount(
      id: 'u-1',
      email: 'ravi@oakridge.edu',
      refreshToken: 'rt-1',
      name: 'Ravi Kulkarni',
      school: 'Oakridge International',
      sub: 'Parent',
      roleKey: 'parent',
    );

    setUp(() async {
      SharedPreferences.setMockInitialValues({
        'sr.accounts.v1': jsonEncode([saved.toJson()]),
        'sr.accounts.active.v1': 'u-1',
      });
      await app.loadSavedAccounts();
    });

    tearDown(() async {
      SharedPreferences.setMockInitialValues({});
      await app.loadSavedAccounts();
      // `loadSavedAccounts` empties the vault but `_applySaved` already wrote
      // the school onto the shared singleton, and nothing clears it — put it
      // back by hand or the next test reads Oakridge in the showroom.
      app.liveSchoolName = null;
    });

    testWidgets('no children read yet means no band, not somebody else\'s child',
        (tester) async {
      expect(app.isShowroom, isFalse);
      expect(app.liveChildren, isEmpty);
      // The fixture is still what `children` answers — which is exactly why
      // the band may not read it.
      expect(app.children, isNotEmpty);

      await pump(tester, const HomeScreen());

      expect(
          find.descendant(
              of: find.byType(SRAppBar),
              matching: find.byTooltip('Aarav Sharma · Class V · A')),
          findsNothing);
      expect(
          find.descendant(
              of: find.byType(ChildStrip), matching: find.textContaining('Aarav')),
          findsNothing);
    });

    testWidgets('and the school named is the account\'s, never the fixture\'s',
        (tester) async {
      await pump(tester, const HomeScreen());

      expect(
          find.descendant(
              of: find.byType(SRAppBar),
              matching: find.text('Oakridge International')),
          findsOneWidget);
      expect(find.text('Greenwood High School'), findsNothing);
    });
  });

  group('the switcher popup', () {
    testWidgets('opens on the avatar and lists every login on the phone',
        (tester) async {
      await pump(tester, const HomeScreen());

      await tester.tap(find.byType(AccountSwitcher));
      await tester.pumpAndSettle();

      expect(find.text('Accounts'), findsOneWidget);
      expect(find.text('Priya Sharma'), findsWidgets);
      expect(find.text('Sunita Nair'), findsWidgets);
      // Two actions and no more: a way to a login that is not on this phone
      // yet, and a way out of the one you are in.
      expect(find.text('Add account'), findsOneWidget);
      expect(find.text('Sign out'), findsOneWidget);
    });

    testWidgets('every row names a school and what it calls you', (tester) async {
      await pump(tester, const HomeScreen());
      await tester.tap(find.byType(AccountSwitcher));
      await tester.pumpAndSettle();

      // Name, school, roles — the three facts that tell two rows apart.
      expect(find.text('Greenwood High School'), findsWidgets);
      expect(find.text('Class teacher V A'), findsWidgets);
    });

    testWidgets('it also offers the doors this one login holds', (tester) async {
      await pump(tester, const HomeScreen());

      await tester.tap(find.byType(AccountSwitcher));
      await tester.pumpAndSettle();

      // A second school the SAME login opens is a row like any other now:
      // to the person holding the phone, "which of these am I being" is one
      // question, however many different acts answer it underneath.
      expect(find.text('Oakridge International'), findsOneWidget);
      expect(find.textContaining('ALSO OPENS'), findsNothing);
      // The live login holds two doors, so it contributes two rows — and the
      // other account on the phone contributes its one.
      expect(find.byType(AccountSwitchList), findsOneWidget);
      expect(app.switchTargets, hasLength(3));
      expect(app.switchTargets.where((t) => t.door != null), hasLength(2));
    });

    testWidgets('one door is not a choice, so no door list is drawn',
        (tester) async {
      app.doors = const [];
      await pump(tester, const HomeScreen());

      await tester.tap(find.byType(AccountSwitcher));
      await tester.pumpAndSettle();

      expect(find.text('Accounts'), findsOneWidget);
      // One door is not a choice, so the live login is one row like the rest.
      expect(app.switchTargets, hasLength(app.accounts.length));
      expect(app.switchTargets.every((t) => t.door == null), isTrue);
    });
  });
}
