import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:schoolradar_mobile/app_state.dart';
import 'package:schoolradar_mobile/parent_screens.dart';
import 'package:schoolradar_mobile/theme.dart';
import 'package:schoolradar_mobile/widgets.dart';

/// An alert belongs to an account, not to the phone.
///
/// It used to be one list with no owner: a fee reminder raised for one family
/// was still on screen after switching to another login, and `notify()`
/// carried a comment promising that an alert arriving for an account nobody
/// was looking at "has to be counted somewhere" — followed by nothing at all.
/// `SavedAccount.unread` was incremented by no code anywhere, so "waiting
/// elsewhere" was always zero however much had arrived.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final app = AppState.I;

  setUp(() => app.switchAccount(0));

  group('an alert knows whose it is', () {
    test('the bell shows this account\'s alerts and no other\'s', () {
      expect(app.isShowroom, isTrue);
      expect(app.account.id, 'ac-parent');

      // The showroom seeds three for the parent and two for the teacher.
      expect(app.alerts.map((a) => a.title),
          containsAll(<String>['Forms', 'Fees', 'Exams']));
      expect(app.alerts.map((a) => a.title), isNot(contains('Approvals')));
      expect(app.unreadFor('ac-staff'), 2);
    });

    test('what is waiting elsewhere is counted, and counted per account', () {
      expect(app.unreadElsewhere, 2, reason: "the teacher's two approvals");

      app.switchAccount(1);
      expect(app.account.id, 'ac-staff');
      expect(app.alerts.map((a) => a.title), everyElement('Approvals'));
      expect(app.unreadElsewhere, 3, reason: "the parent's three");
    });

    test('an alert raised for another account never reaches this bell', () {
      final before = app.alerts.length;
      app.notify('Approvals', 'A leave application is waiting', 'staff',
          accountId: 'ac-staff', route: '/staff/approvals');

      expect(app.alerts.length, before, reason: 'not filed under the parent');
      expect(app.alertsFor('ac-staff').first.body,
          'A leave application is waiting');
      expect(app.unreadElsewhere, greaterThan(2));
    });

    test('clearing the list clears only this account\'s', () {
      final theirs = app.alertsFor('ac-staff').length;
      app.clearAlerts();

      expect(app.alerts, isEmpty);
      expect(app.alertsFor('ac-staff'), hasLength(theirs),
          reason: "another login's alerts are not this one's to throw away");
    });
  });

  group('opening an alert takes the switch with it', () {
    test('an alert in another account switches on the way to its route',
        () async {
      expect(app.account.id, 'ac-parent');
      final theirs = app.alertsFor('ac-staff').first;

      final r = await app.openAlert(theirs);

      expect(r.error, isNull);
      expect(app.account.id, 'ac-staff', reason: 'the switch is part of opening it');
      expect(r.route, '/staff/approvals');
      expect(theirs.read, isTrue);
    });

    test('an alert with no route of its own lands on its module', () async {
      app.notify('Fees', 'Term 2 is due', 'fees');
      final mine = app.alerts.first;
      expect(mine.route, isNull);

      final r = await app.openAlert(mine);
      expect(r.route, '/fees', reason: 'a family reads fees at /fees');
    });

    test('the same bucket lands in the staff shell for a teacher', () async {
      await app.switchAccount(1);
      app.notify('Fees', 'Counter closed at 2:30', 'fees');

      final r = await app.openAlert(app.alerts.first);
      expect(r.route, '/staff/fees');
    });
  });

  group('the switcher counts them', () {
    testWidgets('an account with something waiting carries its count',
        (tester) async {
      await tester.pumpWidget(MaterialApp(
          theme: srTheme(Brightness.light), home: const HomeScreen()));
      await tester.pump(const Duration(milliseconds: 600));

      await tester.tap(find.byType(AccountSwitcher));
      await tester.pumpAndSettle();

      // The switcher is a plain list of places to be — name, school, roles.
      // What is waiting elsewhere rides as a count on the row; the alerts
      // themselves are read from that account's own bell.
      final staff = AppState.I.switchTargets
          .firstWhere((t) => t.name == 'Sunita Nair');
      expect(staff.unread, greaterThan(0));
      expect(find.text('${staff.unread}'), findsWidgets);
    });
  });
}
