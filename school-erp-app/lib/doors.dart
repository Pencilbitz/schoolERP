import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';

import 'portal_data.dart' show portalBaseUrl;

/// One way in to the product: a school AND what this person is inside it.
///
/// Not "a school". The same login can hold a staff door and a parent door at
/// the same school — a teacher whose own child is enrolled — and the web
/// picker lists those as two cards, because entering one of them is not the
/// same act as entering the other. `(school × kind)` is the unit all the way
/// down; `school_members` is only half of where they come from, the other half
/// being an active `guardians` row — or, for the third kind, a live `students`
/// row carrying this `profile_id`.
///
/// ── Why there are three kinds and not two ─────────────────────────────────
/// `src/lib/auth/doors.ts` emits `staff | parent | student`. The student arm
/// had to be added there because a pupil's own login left its evidence
/// NOWHERE else: the activation desk mints
/// `<username>@<code>.student.local`, gives it `role: 'parent'`, and links it
/// from `students.profile_id` and never from `guardians` — so the parent arm
/// found nothing, no door was produced, and the account was refused with
/// "this account is not attached to any school yet".
///
/// This parser accepted 'staff' and 'parent' and answered null for anything
/// else, and [DoorsApi._doors] drops a null. So the moment the server started
/// offering a student door, a pupil signing in on the phone got an EMPTY door
/// list — the same refusal, from the other end of the wire, for the one kind
/// of login the web had just been fixed to admit.
class Door {
  const Door({
    required this.schoolId,
    required this.schoolName,
    required this.schoolCode,
    required this.kind,
    this.logoUrl,
    this.address,
    this.roleNames = const [],
    this.childNames = const [],
    this.isAdmin = false,
  });

  final String schoolId, schoolName, schoolCode;

  /// `staff`, `parent` or `student` — which shell this door opens into.
  /// `DoorKind` in `src/lib/auth/doors.ts`, and the same three words.
  final String kind;
  final String? logoUrl, address;
  final List<String> roleNames, childNames;
  final bool isAdmin;

  /// A door about somebody ELSE's schooling — the guardian's.
  bool get isParent => kind == 'parent';

  /// A door about the holder's OWN schooling.
  bool get isStudent => kind == 'student';

  /// Either of the two family doors.
  ///
  /// The distinction every caller outside this file actually wants: which of
  /// the app's two shells this opens, which avatar hue it carries, whether
  /// the switcher draws it as staff. Asking `isParent` for that answered
  /// "staff" for a pupil — the student door would have landed on `/staff`,
  /// been tinted as a colleague and been page-gated against the staff keys.
  bool get isFamily => isParent || isStudent;

  /// Which route this door lands on, by the same rule `AppState.homeRoute`
  /// uses for a live session.
  ///
  /// A student door lands on the family shell and not on a third one, because
  /// `/home` is already right for a pupil: `my_children()` is built on
  /// `iam.guardian_student_ids()`, which unions the guardian links with
  /// `students.profile_id = auth.uid()` (0133), so a student login gets
  /// exactly one "child" back — themselves, with `relation` reading 'self'
  /// (0342) — and every portal screen behind that shell is about that one
  /// row. The web parts the two only because it HAS a second portal: `/my`
  /// against `/parent` (`landingFor`). This app has one, and it is this one.
  String get home => isFamily ? '/home' : '/staff';

  /// The line under the school's name. A family is told who their children
  /// are, because that is what tells two schools apart for them; staff are
  /// told what they are, because that is what tells two doors apart at one
  /// school.
  String get subtitle {
    // The pupil's own name, which `listDoors` puts in `childNames` for this
    // kind for the same reason it does for a parent door: it is the only
    // thing on the card that says anything. "Student" alone, under the
    // school's own name, is a card with no information on it.
    if (isStudent) {
      return childNames.isEmpty ? 'Student' : childNames.join(' · ');
    }
    if (isParent) {
      return childNames.isEmpty ? 'Parent' : childNames.join(' · ');
    }
    return roleNames.isEmpty ? (isAdmin ? 'Administrator' : 'Staff') : roleNames.join(' · ');
  }

  /// The pill on the card. Not derived from the session's role, which cannot
  /// tell a pupil from a parent: a student login's `profiles.role` IS
  /// 'parent' (`activate_membership` writes the coarse role, and the web
  /// relies on that — see `enter-door.ts`). Only the door knows.
  String get kindLabel => switch (kind) {
        'parent' => 'Parent',
        'student' => 'Student',
        _ => 'Staff',
      };

  static const _kinds = {'staff', 'parent', 'student'};

  static Door? fromJson(Object? raw) {
    if (raw is! Map) return null;
    final m = raw.cast<String, dynamic>();
    final id = (m['schoolId'] ?? '').toString();
    final kind = (m['kind'] ?? '').toString();
    // An unknown kind is still dropped. A door the app cannot route is worse
    // than one it does not list: `home` would send it to the staff shell and
    // the page gate would then empty every screen on it.
    if (id.isEmpty || !_kinds.contains(kind)) return null;
    List<String> strings(Object? v) => [
          for (final e in (v as List? ?? const [])) e.toString(),
        ];
    return Door(
      schoolId: id,
      schoolName: (m['schoolName'] ?? '').toString(),
      schoolCode: (m['schoolCode'] ?? '').toString(),
      kind: kind,
      logoUrl: (m['logoUrl'] as String?)?.trim().isEmpty ?? true
          ? null
          : m['logoUrl'] as String?,
      address: m['address'] as String?,
      roleNames: strings(m['roleNames']),
      childNames: strings(m['childNames']),
      isAdmin: m['isAdmin'] == true,
    );
  }

  /// Two doors are the same door when the school and the kind match. The id
  /// alone is not enough — see the class comment.
  bool sameAs(Door? other) =>
      other != null && other.schoolId == schoolId && other.kind == kind;
}

/// A challenge the server has opened: where the code went, and the id that
/// proves the next step belongs to this attempt.
///
/// The id is never put in a URL and never written to storage — it lives in the
/// screen's state and dies with it, which is the correct lifetime for the right
/// to set a password.
/// A school the typed number or address is linked to, for the chooser.
class LinkedSchool {
  const LinkedSchool(this.id, this.name);
  final String id, name;
}

class AuthCode {
  const AuthCode({
    required this.challengeId,
    required this.channel,
    required this.hint,
    required this.expiresInMinutes,
    this.message,
    this.schools = const [],
  });

  const AuthCode.failed(String this.message)
      : challengeId = null,
        channel = 'email',
        hint = '',
        expiresInMinutes = 0,
        schools = const [];

  /// Nothing was sent: what was typed is linked to several schools. Ask
  /// which, then request again with that school's id.
  const AuthCode.chooseSchool(this.schools)
      : challengeId = null,
        channel = 'email',
        hint = '',
        expiresInMinutes = 0,
        message = null;

  /// Non-empty only on the "which school?" answer.
  final List<LinkedSchool> schools;
  bool get needsSchool => schools.isNotEmpty;

  /// Null on a refusal, and also on the mailed-link fallback — that one has no
  /// code to type.
  final String? challengeId;

  /// `email`, or `link` for the fallback. Every code is mailed since
  /// 2026-12-18; whatever else a server says is read as `email`'s wording.
  final String channel;

  /// The address on the person's record, masked by the server:
  /// `d•••k@gmail.com`.
  final String hint;
  final int expiresInMinutes;

  /// The sentence to show when this is a refusal.
  final String? message;

  bool get ok => message == null;
  bool get isLink => channel == 'link';

  /// What the screen says about where to go and look. Masked, because until
  /// the code comes back nobody has proved they own the destination.
  String get sentTo => hint.isEmpty ? 'your account' : hint;
}

/// A proved code's one right: to set one password, once, soon.
///
/// What both ways of proving a password code answer — a reset code the app
/// asked for, and the OTP the school sent when it created the login. Never a
/// session: proving a mailbox or a number is not the same as having chosen a
/// password, and a login handed out here would stand even if the person walked
/// away at the next screen.
class ResetTicket {
  const ResetTicket({
    required this.challengeId,
    required this.ticket,
    required this.expiresInMinutes,
  }) : message = null;

  const ResetTicket.failed(String this.message)
      : challengeId = null,
        ticket = null,
        expiresInMinutes = 0;

  /// The challenge the ticket belongs to. The app already holds it for a
  /// reset it asked for; an activation learns it only from this answer.
  final String? challengeId;
  final String? ticket;

  /// How long the password step really has. The server tops the window up
  /// when the code is proved, so this is not the code's own ten minutes.
  final int expiresInMinutes;

  /// The sentence to show when this is a refusal.
  final String? message;

  bool get ok => message == null && ticket != null && challengeId != null;
}

/// What `/api/mobile/auth/session` answered on a cold start.
///
/// ── Why the refusal is carried and not flattened ──────────────────────────
/// `DoorsApi.state` used to answer a bare `null` for everything that was not
/// a success, which made the one refusal that MATTERS — `reason:
/// 'deactivated'`, the school having switched this person off — identical to
/// "the host did not answer". `refreshDoors()` therefore returned quietly and
/// a shut account kept a working phone session for as long as its refresh
/// token lasted. The routes have carried `reason` on every refusal since the
/// mobile auth work (`MobileRefusal` in `src/lib/auth/mobile-auth.ts`); this
/// is the app finally reading it.
///
/// Null from [DoorsApi.state] still means, and only means, that the server was
/// not reached. That distinction is the whole point.
class DoorsSession {
  const DoorsSession.open({
    required this.doors,
    this.active,
    this.mustChangePassword = false,
    this.firstPassword = false,
  })  : reason = null,
        message = null;

  const DoorsSession.refused(this.reason, this.message)
      : doors = const [],
        active = null,
        mustChangePassword = false,
        firstPassword = false;

  final List<Door> doors;

  /// The door this session stands in, when the server named one.
  final Door? active;

  /// The school ticked "change at next sign-in" when it set this password
  /// (0639), and it has not been changed yet. Asked on every session read, so
  /// an app killed on the change screen opens on it again.
  final bool mustChangePassword;

  /// The hold above is a NEW login choosing its first password — the school
  /// created it by OTP and nobody has picked one yet. Only the words differ.
  final bool firstPassword;

  /// `expired` or `deactivated` — `MobileRefusal`. Null when this is an
  /// answer rather than a refusal.
  final String? reason;

  /// The server's own sentence, to be shown rather than re-written: the
  /// browser puts the same one on the login screen.
  final String? message;

  bool get ok => reason == null;

  /// The account is closed. A password will not help and the session must
  /// end — see `AppState._signOutDeactivated`.
  bool get deactivated => reason == 'deactivated';
}

/// What the sign-in route answered.
class DoorSignIn {
  const DoorSignIn({
    required this.ok,
    this.message,
    this.needsDoor = false,
    this.refreshToken,
    this.doors = const [],
    this.reachedServer = true,
    this.mustChangePassword = false,
    this.firstPassword = false,
  });

  final bool ok;
  final String? message;

  /// The password just used was set by the school, which asked for it to be
  /// changed at the next sign-in. The app holds the person on the change
  /// screen until it is — the browser's `/change-password`.
  final bool mustChangePassword;

  /// A new login, signed in with the OTP the school sent when it created the
  /// account: the hold above is for choosing its FIRST password.
  final bool firstPassword;

  /// The server found more than one door and entered NONE of them. Until one
  /// is chosen the session stands wherever it last stood, which is exactly
  /// the thing this flow exists to stop being a surprise.
  final bool needsDoor;
  final String? refreshToken;
  final List<Door> doors;

  /// False when the portal host could not be reached at all. The caller falls
  /// back to signing in against Supabase directly rather than refusing — a
  /// school whose web host is down should not lose its phone app too.
  final bool reachedServer;
}

/// The phone's half of the door flow (`src/app/api/mobile/auth/*`).
///
/// ── Why this is not done in SQL ───────────────────────────────────────────
/// `memberships_for(p_user)` and `activate_membership(p_user, p_school,
/// p_session)` are both `security definer` and both **revoked from
/// `authenticated`** — a session may not enumerate the schools it could reach,
/// nor move itself between them. Only the service role may, and the service
/// role is not on a phone. So the three routes below are the whole interface,
/// each proving its own caller: `/sign-in` is the one door meant to be open
/// without a session, and the other two verify the Bearer token with
/// `auth.getUser()`.
///
/// ── Why a refusal still comes back 200 ────────────────────────────────────
/// The routes answer `{ ok: false }` with a 200 for a wrong password, because
/// captive portals and proxies rewrite non-2xx bodies into their own HTML.
/// Read `ok`, never the status code — 4xx here means the REQUEST was wrong.
class DoorsApi {
  static const _timeout = Duration(seconds: 20);

  static Uri _url(String path) => Uri.parse('${_base()}/api/mobile/auth/$path');

  static String _base() => portalBaseUrl.endsWith('/')
      ? portalBaseUrl.substring(0, portalBaseUrl.length - 1)
      : portalBaseUrl;

  static bool get configured => portalBaseUrl.isNotEmpty;

  static Future<Map<String, dynamic>?> _send(
    String method,
    String path, {
    Map<String, dynamic>? body,
    String? bearer,
  }) async {
    final client = HttpClient()..connectionTimeout = _timeout;
    try {
      final req = await client.openUrl(method, _url(path)).timeout(_timeout);
      req.headers.set(HttpHeaders.acceptHeader, 'application/json');
      if (bearer != null) {
        req.headers.set(HttpHeaders.authorizationHeader, 'Bearer $bearer');
      }
      if (body != null) {
        req.headers.contentType = ContentType.json;
        req.write(jsonEncode(body));
      }
      final res = await req.close().timeout(_timeout);
      final text = await res.transform(utf8.decoder).join().timeout(_timeout);
      // A 307 to /login would arrive here as HTML. It cannot any more —
      // `/api/mobile` is a public prefix in the web middleware — but a body
      // that is not JSON must still not throw into the sign-in button.
      final decoded = jsonDecode(text);
      return decoded is Map ? decoded.cast<String, dynamic>() : null;
    } catch (e) {
      debugPrint('doors $method $path failed: $e');
      return null;
    } finally {
      client.close(force: true);
    }
  }

  static List<Door> _doors(Object? raw) => [
        for (final d in (raw as List? ?? const []))
          ?Door.fromJson(d),
      ];

  /// Sign in and learn every door this person holds.
  ///
  /// `identifier`, not `email`: the route resolves a bare username and a
  /// mobile number into a login, which is what the field on the sign-in
  /// screen has always promised and `signInWithPassword` could never do.
  static Future<DoorSignIn> signIn(String identifier, String password,
      {String? deviceLabel}) async {
    if (!configured) {
      return const DoorSignIn(ok: false, reachedServer: false);
    }
    final m = await _send('POST', 'sign-in', body: {
      'identifier': identifier,
      'password': password,
      'platform': Platform.isIOS ? 'ios' : 'android',
      'deviceLabel': ?deviceLabel,
    });
    if (m == null) return const DoorSignIn(ok: false, reachedServer: false);
    if (m['ok'] != true) {
      return DoorSignIn(
        ok: false,
        message: (m['message'] ?? '').toString().trim().isEmpty
            ? null
            : m['message'].toString(),
      );
    }
    final session = (m['session'] as Map?)?.cast<String, dynamic>();
    return DoorSignIn(
      ok: true,
      needsDoor: m['needsDoor'] == true,
      refreshToken: session?['refresh_token']?.toString(),
      doors: _doors(m['doors']),
      mustChangePassword: m['mustChangePassword'] == true,
      firstPassword: m['firstPassword'] == true,
    );
  }

  /// Ask for a six-digit code, to sign in or to recover a password.
  ///
  /// ── Why the app does not call Supabase for this ──────────────────────────
  /// It used to, and `signInWithOtp(email:)` could only ever work for the
  /// minority of accounts created by somebody typing a real address. Every
  /// account a school mints in bulk carries a synthetic `.staff.local` /
  /// `.student.local` / `.parent.local` address, which is not a mailbox
  /// anywhere, and a parent signs in with a mobile number, which is not an
  /// address at all. Both were handed to an email OTP and both got a
  /// reassuring screen and no code — for most of the people this app is for.
  ///
  /// The route resolves the identifier — a mobile number, an address or a
  /// username — across every tenant, picks the school the message goes out
  /// from, and mails the code to the real address on that person's record.
  ///
  /// ── What `channel == 'link'` means ──────────────────────────────────────
  /// An account that belongs to no school has no school to send from, so a
  /// RESET falls back to a mailed recovery link and there is no code to type.
  /// `challengeId` is null in that case and the screen says so.
  static Future<AuthCode> requestCode({
    required String purpose,
    required String identifier,
    String? schoolId,
    bool offerSchools = false,
  }) async {
    if (!configured) {
      return const AuthCode.failed('This build has no school host configured.');
    }
    final m = await _send('POST', 'code/request', body: {
      'purpose': purpose,
      'identifier': identifier,
      'schoolId': ?schoolId,
      if (offerSchools) 'offerSchools': true,
    });
    if (m == null) {
      return const AuthCode.failed('Could not reach the school — check your internet.');
    }
    if (m['ok'] != true) return AuthCode.failed(_message(m, 'That code could not be sent.'));
    final choose = m['chooseSchool'];
    if (choose is List && choose.isNotEmpty) {
      return AuthCode.chooseSchool([
        for (final s in choose.whereType<Map>())
          LinkedSchool((s['id'] ?? '').toString(), (s['name'] ?? '').toString()),
      ]);
    }
    return AuthCode(
      challengeId: (m['challengeId'] as String?)?.trim().isEmpty ?? true
          ? null
          : m['challengeId'].toString(),
      channel: (m['channel'] ?? 'email').toString(),
      hint: (m['hint'] ?? '').toString(),
      expiresInMinutes: (m['expiresInMinutes'] as num?)?.toInt() ?? 10,
    );
  }

  /// Send it again. The challenge id does not change, so the screen the app is
  /// already on stays the screen it is on.
  static Future<String?> resendCode({
    required String purpose,
    required String challengeId,
  }) async {
    if (!configured) return 'This build has no school host configured.';
    final m = await _send('POST', 'code/resend',
        body: {'purpose': purpose, 'challengeId': challengeId});
    if (m == null) return 'Could not reach the school — check your internet.';
    if (m['ok'] == true) return null;
    return _message(m, 'That code could not be sent again.');
  }

  /// Prove a sign-in code. The answer is the same one `signIn` gives, because
  /// past the credential the two are the same flow — the same deactivated
  /// check, the same operator refusal, the same doors.
  static Future<DoorSignIn> signInWithCode(String challengeId, String code,
      {String? deviceLabel}) async {
    if (!configured) {
      return const DoorSignIn(ok: false, reachedServer: false);
    }
    final m = await _send('POST', 'code/verify', body: {
      'purpose': 'sign_in',
      'challengeId': challengeId,
      'code': code,
      'platform': Platform.isIOS ? 'ios' : 'android',
      'deviceLabel': ?deviceLabel,
    });
    if (m == null) return const DoorSignIn(ok: false, reachedServer: false);
    if (m['ok'] != true) {
      return DoorSignIn(
          ok: false, message: _message(m, 'That code is incorrect or has expired.'));
    }
    final session = (m['session'] as Map?)?.cast<String, dynamic>();
    return DoorSignIn(
      ok: true,
      needsDoor: m['needsDoor'] == true,
      refreshToken: session?['refresh_token']?.toString(),
      doors: _doors(m['doors']),
      mustChangePassword: m['mustChangePassword'] == true,
      firstPassword: m['firstPassword'] == true,
    );
  }

  /// Prove a reset code, and get the ticket that may set one new password.
  ///
  /// Not a session, deliberately: somebody who has proved a mailbox has not
  /// yet chosen a password, and handing them a login here would leave that
  /// login standing if they walked away at the next screen.
  static Future<ResetTicket> verifyResetCode(String challengeId, String code) async {
    if (!configured) {
      return const ResetTicket.failed('This build has no school host configured.');
    }
    final m = await _send('POST', 'code/verify', body: {
      'purpose': 'password_reset',
      'challengeId': challengeId,
      'code': code,
    });
    if (m == null) {
      return const ResetTicket.failed('Could not reach the school — check your internet.');
    }
    final ticket = (m['ticket'] ?? '').toString();
    if (m['ok'] != true || ticket.isEmpty) {
      return ResetTicket.failed(_message(m, 'That code is incorrect or has expired.'));
    }
    return ResetTicket(
      challengeId: challengeId,
      ticket: ticket,
      expiresInMinutes: (m['expiresInMinutes'] as num?)?.toInt() ?? 5,
    );
  }

  /// Spend the ticket on a new password. Null means it worked.
  static Future<String?> setPassword({
    required String challengeId,
    required String ticket,
    required String password,
    required String confirmPassword,
  }) async {
    if (!configured) return 'This build has no school host configured.';
    final m = await _send('POST', 'password', body: {
      'challengeId': challengeId,
      'ticket': ticket,
      'password': password,
      'confirmPassword': confirmPassword,
    });
    if (m == null) return 'Could not reach the school — check your internet.';
    if (m['ok'] == true) return null;
    return _message(m, 'That password could not be set. Start the reset again.');
  }

  /// The sentence the route sent, or the fallback. A blank `message` must not
  /// reach a banner as an empty box — which is what a refusal with no sentence
  /// would otherwise draw.
  static String _message(Map<String, dynamic> m, String fallback) {
    final said = (m['message'] ?? '').toString().trim();
    return said.isEmpty ? fallback : said;
  }

  /// Every door this token holds, and which one it is standing in.
  ///
  /// `active` is only reported when the session is PINNED — a session that
  /// merely inherited `profiles.school_id` is not standing anywhere on
  /// purpose, and saying otherwise would hide the chooser from the one case
  /// that most needs it.
  ///
  /// It is a whole door now, the same shape as an entry of `doors`, which is
  /// what makes `Door.fromJson` the right thing to hand it to. The route used
  /// to answer `{ schoolId, role }` — no `kind` at all, and `role` is
  /// 'admin' / 'staff' / 'parent', which is a role and not a kind — so every
  /// parse came back null and no session was ever reported as pinned. See
  /// `mobileSessionState`, which now resolves the active door out of the list
  /// it has already built.
  ///
  /// Null means the host was not reached. A refusal comes back as a
  /// [DoorsSession] carrying its reason, because one of the two reasons has to
  /// end the session rather than be retried.
  static Future<DoorsSession?> state(String bearer) async {
    if (!configured) return null;
    final m = await _send('GET', 'session', bearer: bearer);
    if (m == null) return null;
    if (m['ok'] != true) {
      final reason = (m['reason'] ?? '').toString().trim();
      return DoorsSession.refused(
        reason.isEmpty ? 'expired' : reason,
        _message(m, 'Sign in again.'),
      );
    }
    return DoorsSession.open(
      doors: _doors(m['doors']),
      active: Door.fromJson(m['active']),
      mustChangePassword: m['mustChangePassword'] == true,
      firstPassword: m['firstPassword'] == true,
    );
  }

  /// Walk through a door. Returns null on success, else a sentence to show.
  ///
  /// The body names a school and a kind and nothing else; the door is rebuilt
  /// server-side from this person's own memberships, so the worst a crafted
  /// request can name is a door they already had.
  static Future<String?> enter(String bearer, Door door) async {
    if (!configured) return 'This build has no school host configured.';
    final m = await _send('POST', 'enter-door', bearer: bearer, body: {
      'schoolId': door.schoolId,
      'kind': door.kind,
    });
    if (m == null) return 'Could not reach the school — check your internet.';
    if (m['ok'] == true) return null;
    final msg = (m['message'] ?? '').toString().trim();
    return msg.isEmpty ? 'That school could not be opened.' : msg;
  }
}
