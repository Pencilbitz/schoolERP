import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'app_state.dart';

/// One login that is signed in on this phone.
///
/// Supabase's client holds exactly ONE session at a time, so a second account
/// used to mean signing the first one out. What makes several of them "signed
/// in at once" is this: each account's **refresh token** is kept here, so
/// stepping into any of them is a token exchange rather than a password.
///
/// Nothing in here expires on a timer. An entry leaves this list for exactly
/// two reasons: the person signed that account out by hand, or the server
/// itself refused the refresh token — and even then the entry stays, flagged
/// [needsPassword], rather than vanishing from the switcher without a word.
class SavedAccount {
  SavedAccount({
    required this.id,
    required this.email,
    required this.refreshToken,
    this.name = '',
    this.school = '',
    this.sub = '',
    this.roleKey = '',
    this.roleNames = const [],
    this.grants = const {},
    this.needsPassword = false,
  });

  /// `auth.users.id` — the identity, and the key everything else is keyed on.
  final String id;
  String email;

  /// The whole point of this file. Rotated on every refresh, so it is written
  /// back every time Supabase hands over a new one; a stale one here is an
  /// account that cannot be stepped into.
  String refreshToken;

  // What the switcher prints before any network call answers. Without these
  // a cold start on a dead network showed a row with no name and no school.
  String name, school, sub, roleKey;
  List<String> roleNames;

  /// The last grants `my_page_session()` answered for this account, so an
  /// offline start opens the right shell with the right tiles instead of
  /// opening everything (which is what `can()` does while nothing is known).
  Map<String, Map<String, bool>> grants;

  /// The server refused the refresh token — the one case an account cannot be
  /// kept signed in. The row stays, and asks for the password.
  bool needsPassword;

  /// Alerts that arrived for this account while another one was open. About
  /// this run only, so deliberately not persisted.
  int unread = 0;

  bool get isStaff => roleKey != 'parent' && roleKey != 'student';

  /// Which shell this account belongs in — the same rule as
  /// `AppState.homeRoute`, asked of a saved account rather than of the live
  /// session, because offline there is no live session to ask.
  String get home => isStaff && roleKey.isNotEmpty ? '/staff' : '/home';

  String get roleLabel => isStaff && roleKey.isNotEmpty ? 'Staff' : 'Parent';

  String get displayName => name.isNotEmpty ? name : email;

  Account toAccount() => Account(
        id,
        AppState.initialsOf(displayName),
        displayName,
        roleLabel,
        school,
        sub,
        home,
        isStaff && roleKey.isNotEmpty ? 2 : 1,
        unread: unread,
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        'email': email,
        'refresh_token': refreshToken,
        'name': name,
        'school': school,
        'sub': sub,
        'role_key': roleKey,
        'role_names': roleNames,
        'grants': grants,
        'needs_password': needsPassword,
      };

  static SavedAccount? fromJson(Object? raw) {
    if (raw is! Map) return null;
    final id = (raw['id'] ?? '').toString();
    final token = (raw['refresh_token'] ?? '').toString();
    if (id.isEmpty || token.isEmpty) return null;
    return SavedAccount(
      id: id,
      email: (raw['email'] ?? '').toString(),
      refreshToken: token,
      name: (raw['name'] ?? '').toString(),
      school: (raw['school'] ?? '').toString(),
      sub: (raw['sub'] ?? '').toString(),
      roleKey: (raw['role_key'] ?? '').toString(),
      roleNames: [
        for (final r in (raw['role_names'] as List? ?? const [])) r.toString(),
      ],
      grants: _grantsFrom(raw['grants']),
      needsPassword: raw['needs_password'] == true,
    );
  }

  static Map<String, Map<String, bool>> _grantsFrom(Object? raw) {
    if (raw is! Map) return {};
    final out = <String, Map<String, bool>>{};
    raw.forEach((page, acts) {
      if (acts is! Map) return;
      out[page.toString()] = {
        for (final e in acts.entries)
          if (e.value is bool) e.key.toString(): e.value as bool,
      };
    });
    return out;
  }

  /// A session that has just been established, as a row for the vault. The
  /// identity fields are filled in later by `loadPermissions()` — this is
  /// what gets written the instant a token exists, so a crash between the
  /// sign-in and the first RPC still leaves the account signed in.
  factory SavedAccount.fromSession(Session s) => SavedAccount(
        id: s.user.id,
        email: s.user.email ?? '',
        refreshToken: s.refreshToken ?? '',
      );
}

/// Where the accounts live between runs.
///
/// `SharedPreferences` is the same store `supabase_flutter` keeps its own
/// active session in, so these tokens are no more exposed than the one the
/// package already writes there; using it keeps the app to one storage
/// mechanism and adds no native plugin.
///
/// Every call swallows its own failure. A corrupt blob, a store that will not
/// open — neither may stop the app from starting, and the worst that a read
/// failure can do is ask for a password.
class SessionStore {
  static const _accountsKey = 'sr.accounts.v1';
  static const _activeKey = 'sr.accounts.active.v1';

  static Future<({List<SavedAccount> accounts, String? activeId})> load() async {
    try {
      final p = await SharedPreferences.getInstance();
      final raw = p.getString(_accountsKey);
      final list = <SavedAccount>[];
      if (raw != null && raw.isNotEmpty) {
        for (final row in jsonDecode(raw) as List) {
          final a = SavedAccount.fromJson(row);
          if (a != null && !list.any((x) => x.id == a.id)) list.add(a);
        }
      }
      return (accounts: list, activeId: p.getString(_activeKey));
    } catch (e) {
      debugPrint('accounts load failed: $e');
      return (accounts: <SavedAccount>[], activeId: null);
    }
  }

  static Future<void> save(List<SavedAccount> accounts, String? activeId) async {
    try {
      final p = await SharedPreferences.getInstance();
      await p.setString(
          _accountsKey, jsonEncode([for (final a in accounts) a.toJson()]));
      if (activeId == null) {
        await p.remove(_activeKey);
      } else {
        await p.setString(_activeKey, activeId);
      }
    } catch (e) {
      debugPrint('accounts save failed: $e');
    }
  }
}
