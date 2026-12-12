import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:schoolradar_mobile/app_state.dart';
import 'package:schoolradar_mobile/sessions.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// What a login may open, in the seconds before the server says so.
///
/// `can()` opens every page while nothing is known, so that a failed
/// permissions read cannot lock a teacher out of her own register. The bug
/// this file pins down is the word "known": stepping into another account on
/// this phone restores that account's last-known role and grants from the
/// vault, and `can()` was throwing them away — so for as long as the token
/// exchange took, a parent held the administrator's launcher. Every
/// `/staff/*` route was open and every staff tile was drawn.
///
/// The database would still have refused the reads. That is not a defence: a
/// family being shown the staff directory, the fee counter and the payroll
/// tile is the whole of what this is about.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final app = AppState.I;

  SavedAccount parent({Map<String, Map<String, bool>> grants = const {
    'parent_fees': {'view': true},
    'parent_attendance': {'view': true},
  }}) =>
      SavedAccount(
        id: 'u-parent',
        email: 'priya@example.com',
        refreshToken: 'rt-p',
        name: 'Priya Sharma',
        school: 'Greenwood High School',
        sub: 'Parent',
        roleKey: 'parent',
        grants: grants,
      );

  final admin = SavedAccount(
    id: 'u-admin',
    email: 'head@example.com',
    refreshToken: 'rt-a',
    name: 'Head Teacher',
    school: 'Greenwood High School',
    sub: 'Administrator',
    roleKey: 'admin',
    grants: {
      'staff': {'view': true},
      'fees': {'view': true, 'edit': true},
    },
  );

  Future<void> vault(List<SavedAccount> accounts, String activeId) async {
    SharedPreferences.setMockInitialValues({
      'sr.accounts.v1': jsonEncode([for (final a in accounts) a.toJson()]),
      'sr.accounts.active.v1': activeId,
    });
    await app.loadSavedAccounts();
  }

  tearDown(() async {
    SharedPreferences.setMockInitialValues({});
    await app.loadSavedAccounts();
    app.liveSchoolName = null;
  });

  test('a parent stepped into does not inherit the staff screens', () async {
    await vault([parent(), admin], 'u-admin');
    expect(app.accountIndex, 1, reason: 'standing in the administrator');
    expect(app.can('staff'), isTrue, reason: 'an admin role opens everything');

    // No Supabase in a test, so the token exchange fails exactly as it does
    // on a dead network — which IS the window this is about.
    await app.switchAccount(0);

    expect(app.roleKey, 'parent');
    expect(app.permsLoaded, isFalse, reason: 'the server has not answered');
    expect(app.permsRemembered, isTrue, reason: 'but the vault has');

    expect(app.can('staff'), isFalse);
    expect(app.can('fees'), isFalse);
    expect(app.can('payroll'), isFalse);
    expect(app.canRoute('/staff/staff'), isFalse);
    expect(app.canRoute('/staff/fees'), isFalse);
    // `/staff/transport`, not `/staff/payroll`: 0587 made the payslip route
    // ungoverned, because the screen behind it reads only the caller's own
    // `my_payslips()`. The MODULE key is still correctly refused above —
    // `can('payroll')` is false — and that is the assertion that matters here;
    // an ungoverned route is open to every login by design, so asserting it
    // shut would pin a defect rather than this test's subject, which is that a
    // parent stepped into inherits none of the administrator's module grants.
    expect(app.canRoute('/staff/transport'), isFalse);

    // And still holds everything that IS theirs.
    expect(app.can('parent_fees'), isTrue);
    expect(app.can('parent_attendance'), isTrue);
  });

  test('stepping the other way still opens the staff screens', () async {
    await vault([parent(), admin], 'u-parent');
    expect(app.can('staff'), isFalse);

    await app.switchAccount(1);

    expect(app.roleKey, 'admin');
    expect(app.can('staff'), isTrue);
    expect(app.canRoute('/staff/staff'), isTrue);
  });

  test('an account whose grants are not remembered is not locked out',
      () async {
    // The escape hatch the open-while-unknown rule exists for: a row written
    // before the grants were ever answered. Refusing every page here would
    // be the opposite mistake, and just as bad.
    await vault([parent(grants: const {}), admin], 'u-admin');
    await app.switchAccount(0);

    expect(app.permsRemembered, isFalse);
    expect(app.can('staff'), isTrue, reason: 'nothing is known, so nothing is hidden');
  });

  test('a cold start offline opens the launcher the vault remembers', () async {
    // `_applySaved` has always claimed to make "the shell, the launcher and
    // the header right before any RPC". It could not: `can()` ignored the
    // grants it restored. This is that claim, made true.
    await vault([parent()], 'u-parent');

    expect(app.permsLoaded, isFalse);
    expect(app.permsRemembered, isTrue);
    expect(app.can('staff'), isFalse);
    expect(app.can('parent_fees'), isTrue);
  });

  test('the showroom is still the showroom', () async {
    SharedPreferences.setMockInitialValues({});
    await app.loadSavedAccounts();

    expect(app.isShowroom, isTrue);
    expect(app.can('staff'), isTrue, reason: 'the demo shell shows everything');
  });
}
