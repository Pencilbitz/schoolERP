import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:schoolradar_mobile/sessions.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// What makes an account "signed in until you sign out" is this file: the
/// refresh token survives the process. These are the properties the rest of
/// the app leans on — a round trip that drops a token, or a corrupt blob that
/// throws, is a login screen appearing out of nowhere.
void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  test('a saved account survives a round trip whole', () async {
    final a = SavedAccount(
      id: 'u-1',
      email: 'priya@example.com',
      refreshToken: 'rt-abc',
      name: 'Priya Sharma',
      school: 'Greenwood High School',
      sub: 'Class teacher V A',
      roleKey: 'staff',
      roleNames: ['Teacher', 'Front Desk'],
      grants: {
        'attendance': {'view': true, 'edit': true},
        'fees': {'view': false},
      },
    );
    await SessionStore.save([a], 'u-1');

    final back = await SessionStore.load();
    expect(back.activeId, 'u-1');
    expect(back.accounts, hasLength(1));
    final b = back.accounts.single;
    expect(b.id, 'u-1');
    expect(b.refreshToken, 'rt-abc');
    expect(b.name, 'Priya Sharma');
    expect(b.roleKey, 'staff');
    expect(b.roleNames, ['Teacher', 'Front Desk']);
    expect(b.grants['attendance']?['edit'], true);
    expect(b.grants['fees']?['view'], false);
    expect(b.needsPassword, isFalse);
  });

  test('several accounts keep their order and their own tokens', () async {
    await SessionStore.save([
      SavedAccount(id: 'u-1', email: 'a@x.com', refreshToken: 'rt-1'),
      SavedAccount(id: 'u-2', email: 'b@x.com', refreshToken: 'rt-2'),
      SavedAccount(id: 'u-3', email: 'c@x.com', refreshToken: 'rt-3'),
    ], 'u-2');

    final back = await SessionStore.load();
    expect([for (final a in back.accounts) a.id], ['u-1', 'u-2', 'u-3']);
    expect([for (final a in back.accounts) a.refreshToken],
        ['rt-1', 'rt-2', 'rt-3']);
    expect(back.activeId, 'u-2');
  });

  test('a row with no token is dropped, not restored half-signed-in', () async {
    SharedPreferences.setMockInitialValues({
      'sr.accounts.v1': jsonEncode([
        {'id': 'u-1', 'refresh_token': 'rt-1'},
        {'id': 'u-2', 'refresh_token': ''},
        {'refresh_token': 'rt-3'},
      ]),
    });
    final back = await SessionStore.load();
    expect([for (final a in back.accounts) a.id], ['u-1']);
  });

  test('a duplicate id cannot appear twice in the switcher', () async {
    SharedPreferences.setMockInitialValues({
      'sr.accounts.v1': jsonEncode([
        {'id': 'u-1', 'refresh_token': 'rt-old'},
        {'id': 'u-1', 'refresh_token': 'rt-new'},
      ]),
    });
    final back = await SessionStore.load();
    expect(back.accounts, hasLength(1));
    expect(back.accounts.single.refreshToken, 'rt-old');
  });

  test('a corrupt blob opens the app empty rather than throwing', () async {
    SharedPreferences.setMockInitialValues({'sr.accounts.v1': 'not json {['});
    final back = await SessionStore.load();
    expect(back.accounts, isEmpty);
    expect(back.activeId, isNull);
  });

  test('clearing the active id does not clear the accounts', () async {
    await SessionStore.save(
        [SavedAccount(id: 'u-1', email: 'a@x.com', refreshToken: 'rt-1')], null);
    final back = await SessionStore.load();
    expect(back.accounts, hasLength(1));
    expect(back.activeId, isNull);
  });

  group('which shell an account belongs in, without asking the server', () {
    test('a parent goes to the portal', () {
      final a = SavedAccount(
          id: 'u', email: 'p@x.com', refreshToken: 't', roleKey: 'parent');
      expect(a.home, '/home');
      expect(a.roleLabel, 'Parent');
      expect(a.isStaff, isFalse);
    });

    test('staff and admins go to the staff shell', () {
      for (final role in ['staff', 'admin', 'super_admin']) {
        final a = SavedAccount(
            id: 'u', email: 's@x.com', refreshToken: 't', roleKey: role);
        expect(a.home, '/staff', reason: role);
        expect(a.roleLabel, 'Staff', reason: role);
      }
    });

    test('an unknown role falls to the portal, as the app does', () {
      // Mirrors AppState.homeRoute: an unknown role is far likelier to be a
      // parent than a principal, and the portal is the safer wrong guess.
      final a = SavedAccount(id: 'u', email: 'x@x.com', refreshToken: 't');
      expect(a.home, '/home');
    });
  });

  test('a row with no name is listed by its email, never blank', () {
    final a = SavedAccount(id: 'u', email: 'nobody@x.com', refreshToken: 't');
    expect(a.displayName, 'nobody@x.com');
    expect(a.toAccount().name, 'nobody@x.com');
    expect(a.toAccount().initials, isNotEmpty);
  });

  test('needsPassword is remembered, so the row keeps asking', () async {
    await SessionStore.save([
      SavedAccount(
          id: 'u-1', email: 'a@x.com', refreshToken: 'rt-1', needsPassword: true),
    ], 'u-1');
    final back = await SessionStore.load();
    expect(back.accounts.single.needsPassword, isTrue);
  });
}
