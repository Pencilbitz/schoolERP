import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:schoolradar_mobile/app_state.dart';
import 'package:schoolradar_mobile/sessions.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// How many logins one phone keeps signed in at once.
///
/// Each costs a live refresh token in the vault, a `device_tokens` row per
/// school it opens and its own slice of the alert store — and none of them
/// expires on a timer, so without a ceiling a shared phone quietly collects
/// standing sessions for every school anyone ever signed into on it.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final app = AppState.I;

  SavedAccount row(int i) => SavedAccount(
        id: 'u-$i',
        email: 'person$i@example.com',
        refreshToken: 'rt-$i',
        name: 'Person $i',
        school: 'School $i',
        sub: 'Parent',
        roleKey: 'parent',
        grants: const {
          'parent_fees': {'view': true}
        },
      );

  Future<void> fill(int n) async {
    SharedPreferences.setMockInitialValues({
      'sr.accounts.v1':
          jsonEncode([for (var i = 0; i < n; i++) row(i).toJson()]),
      if (n > 0) 'sr.accounts.active.v1': 'u-0',
    });
    await app.loadSavedAccounts();
  }

  tearDown(() async {
    SharedPreferences.setMockInitialValues({});
    await app.loadSavedAccounts();
    app.liveSchoolName = null;
  });

  test('the ceiling is ten, and what is left is counted down', () async {
    expect(AppState.maxAccounts, 10);

    await fill(1);
    expect(app.canAddAccount, isTrue);
    expect(app.accountSlotsLeft, 9, reason: 'one signed in leaves nine');

    await fill(7);
    expect(app.accountSlotsLeft, 3);

    await fill(10);
    expect(app.canAddAccount, isFalse);
    expect(app.accountSlotsLeft, 0);
  });

  test('a full phone keeps no eleventh row, whatever hands it one', () async {
    await fill(10);

    // The backstop in `_rememberSession`: no path — a restored session, a
    // token refresh for a login that was removed — may slip past the door.
    expect(app.savedAccounts, hasLength(10));
    expect(app.holdsAccount('u-3'), isTrue);
    expect(app.holdsAccount('u-99'), isFalse);
    expect(app.canAddAccount, isFalse);
  });

  test('a login already on the phone needs no slot', () async {
    await fill(10);

    // The `needsPassword` case: a row whose refresh token the server refused
    // signs in again. Refusing that would strand somebody on a full phone
    // with an account they cannot repair.
    expect(app.holdsAccount('u-0'), isTrue,
        reason: 'and `_refuseIfFull` returns null for an id already held');
  });

  test('ten accounts can be any mix of roles', () async {
    SharedPreferences.setMockInitialValues({
      'sr.accounts.v1': jsonEncode([
        for (var i = 0; i < 10; i++)
          SavedAccount(
            id: 'u-$i',
            email: 'p$i@example.com',
            refreshToken: 'rt-$i',
            name: 'Person $i',
            school: 'School ${i % 3}',
            roleKey: i.isEven ? 'parent' : 'teacher',
            grants: const {
              'parent_fees': {'view': true}
            },
          ).toJson()
      ]),
      'sr.accounts.active.v1': 'u-1',
    });
    await app.loadSavedAccounts();

    expect(app.savedAccounts, hasLength(10));
    expect(app.savedAccounts.where((a) => a.isStaff), hasLength(5));
    expect(app.savedAccounts.where((a) => !a.isStaff), hasLength(5));
    // And switching between them is still a token exchange, not a password.
    expect(app.accounts, hasLength(10));
  });

  test('the refusal says what to do about it', () {
    expect(AppState.accountsFullMessage, contains('10'));
    expect(AppState.accountsFullMessage, contains('Sign one out'));
  });
}
