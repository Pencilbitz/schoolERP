import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:schooldemo_mobile/app_state.dart';

/// The maps below are not invented: they are what `my_page_session()` returned
/// for these logins against the live project on 2026-11-19, trimmed to the
/// keys each role actually holds. If the office re-ticks a role on the web's
/// /settings/roles screen these will drift, which is the point — the app must
/// read the grants rather than carry its own idea of who may do what.
Map<String, Map<String, bool>> _g(Map<String, List<String>> spec) => {
      for (final e in spec.entries)
        e.key: {
          for (final a in const ['view', 'edit', 'approve', 'export', 'print'])
            a: e.value.contains(a),
        },
    };

final teacher = _g({
  'dashboard': ['view'],
  'students': ['view', 'print'],
  'attendance': ['view', 'edit'],
  'communication': ['view'],
});

final accountant = _g({
  'dashboard': ['view'],
  'students': ['view'],
  'fees': ['view', 'edit', 'print', 'export'],
  'subscription': ['view'],
});

final frontDesk = _g({
  'dashboard': ['view'],
  'students': ['view'],
  'admissions': ['view', 'edit', 'print'],
  'admission_fees': ['view', 'edit'],
});

final parent = _g({
  'parent_fees': ['view', 'print'],
  'parent_chat': ['view', 'edit'],
  'parent_results': ['view'],
  'parent_attendance': ['view'],
});

void main() {
  group('the grant decision', () {
    test('a role sees only the pages it holds', () {
      expect(evaluateGrant(role: 'staff', grants: teacher, page: 'attendance'), isTrue);
      expect(evaluateGrant(role: 'staff', grants: teacher, page: 'students'), isTrue);
      // Not on a Teacher's map at all — the money screens, the fleet, the till.
      expect(evaluateGrant(role: 'staff', grants: teacher, page: 'fees'), isFalse);
      expect(evaluateGrant(role: 'staff', grants: teacher, page: 'payroll'), isFalse);
      expect(evaluateGrant(role: 'staff', grants: teacher, page: 'transport'), isFalse);
      expect(evaluateGrant(role: 'staff', grants: teacher, page: 'settings'), isFalse);
    });

    test('two staff roles differ from each other, not just from admin', () {
      expect(evaluateGrant(role: 'staff', grants: accountant, page: 'fees'), isTrue);
      expect(evaluateGrant(role: 'staff', grants: teacher, page: 'fees'), isFalse);
      expect(evaluateGrant(role: 'staff', grants: frontDesk, page: 'admissions'), isTrue);
      expect(evaluateGrant(role: 'staff', grants: teacher, page: 'admissions'), isFalse);
      expect(evaluateGrant(role: 'staff', grants: accountant, page: 'attendance'), isFalse);
    });

    test('an action needs its own tick, and view as well', () {
      // A teacher may correct her register.
      expect(evaluateGrant(role: 'staff', grants: teacher, page: 'attendance', action: 'edit'), isTrue);
      // She may read the student list and print it, but not change or export it.
      expect(evaluateGrant(role: 'staff', grants: teacher, page: 'students', action: 'print'), isTrue);
      expect(evaluateGrant(role: 'staff', grants: teacher, page: 'students', action: 'edit'), isFalse);
      expect(evaluateGrant(role: 'staff', grants: teacher, page: 'students', action: 'export'), isFalse);
      // Export on a page she cannot open at all is refused by the view gate.
      expect(evaluateGrant(role: 'staff', grants: teacher, page: 'fees', action: 'export'), isFalse);
      // The accountant is the one who may pull fees out as a spreadsheet.
      expect(evaluateGrant(role: 'staff', grants: accountant, page: 'fees', action: 'export'), isTrue);
      // Nobody here approves anything.
      expect(evaluateGrant(role: 'staff', grants: accountant, page: 'fees', action: 'approve'), isFalse);
    });

    test('admin bypasses the matrix, including pages absent from its own map', () {
      expect(evaluateGrant(role: 'admin', grants: const {}, page: 'payroll'), isTrue);
      expect(evaluateGrant(role: 'admin', grants: const {}, page: 'fees', action: 'export'), isTrue);
      expect(evaluateGrant(role: 'super_admin', grants: const {}, page: 'settings'), isTrue);
      // …and a plain staff role with an empty map does not.
      expect(evaluateGrant(role: 'staff', grants: const {}, page: 'payroll'), isFalse);
    });

    test('an ungoverned route is open to everyone', () {
      expect(evaluateGrant(role: 'staff', grants: const {}, page: null), isTrue);
      expect(evaluateGrant(role: 'parent', grants: const {}, page: null), isTrue);
    });

    test('a parent is judged on parent_* keys, and holds no staff ones', () {
      expect(evaluateGrant(role: 'parent', grants: parent, page: 'parent_fees'), isTrue);
      expect(evaluateGrant(role: 'parent', grants: parent, page: 'parent_fees', action: 'print'), isTrue);
      expect(evaluateGrant(role: 'parent', grants: parent, page: 'parent_chat', action: 'edit'), isTrue);
      // A parent's map carries no transport grant, so the tile goes.
      expect(evaluateGrant(role: 'parent', grants: parent, page: 'parent_transport'), isFalse);
      // And never the staff side of the same subject.
      expect(evaluateGrant(role: 'parent', grants: parent, page: 'fees'), isFalse);
      expect(evaluateGrant(role: 'parent', grants: parent, page: 'students'), isFalse);
    });

    test('a staff role holds no parent_* keys either', () {
      for (final page in ['parent_fees', 'parent_chat', 'parent_results']) {
        expect(evaluateGrant(role: 'staff', grants: teacher, page: page), isFalse,
            reason: '$page must not open for a Teacher');
      }
    });
  });

  group('routes carry the keys the launchers use', () {
    test('every staff module route maps to a page key', () {
      // Not '/staff/attendance': that hub is a frame around rows that each
      // carry their own grant, and its first row is the person's own
      // attendance — see the ungoverned list below.
      const governed = {
        '/staff/register': 'attendance',
        '/staff/fees': 'fees',
        '/staff/marks': 'exams',
        '/staff/students': 'students',
        '/staff/staff': 'staff',
        '/staff/staff-attendance': 'staff',
        '/staff/transport': 'transport',
        '/staff/library': 'library',
        '/staff/admission': 'admissions',
        '/staff/frontdesk': 'front_office',
        '/staff/tickets': 'helpdesk',
        '/staff/tasks': 'tasks',
        '/staff/comms': 'communication',
      };
      governed.forEach((route, key) {
        expect(pageKeyForRoute(route), key, reason: route);
      });
    });

    test('the fee counter is gone from the app entirely', () {
      // Collecting money is web-only. Not gated — removed, so there is no
      // door left to grant by accident.
      expect(routePageKeys.containsKey('/staff/counter'), isFalse);
    });

    test('parent routes take parent_* keys', () {
      expect(pageKeyForRoute('/fees'), 'parent_fees');
      expect(pageKeyForRoute('/results'), 'parent_results');
      expect(pageKeyForRoute('/attendance'), 'parent_attendance');
      expect(pageKeyForRoute('/chat'), 'parent_chat');
      expect(pageKeyForRoute('/transport'), 'parent_transport');
    });

    test('the shells and the sign-in flow stay ungoverned', () {
      for (final r in ['/', '/login', '/choose', '/home', '/staff']) {
        expect(pageKeyForRoute(r), isNull, reason: r);
      }
    });

    test("a staff member's own attendance, leave and payslips are not a module",
        () {
      expect(pageKeyForRoute('/staff/my-attendance'), isNull);
      expect(pageKeyForRoute('/staff/attendance'), isNull);
      expect(pageKeyForRoute('/staff/my-leave'), isNull);

      // `/staff/payroll` belongs in this list, not in the `governed` map above,
      // and this test used to pin the defect instead of catching it. It carried
      // 'payroll' — the module key HR holds to RUN a payroll — while the screen
      // behind it reads `my_payslips()` and nothing else: a definer with no
      // staff argument, where `iam.current_staff_id()` IS the authorisation, so
      // there is no row it can return that is not the caller's own. 0587 says
      // in as many words that `payroll_items` sits behind the `payroll` key
      // "neither given to a Teacher by the starting role template", which is
      // the whole reason that migration exists — so the migration written so a
      // teacher could read her own net pay was wired to a door only HR can
      // open, and no row anywhere led her to her own payslips.
      expect(pageKeyForRoute('/staff/payroll'), isNull);
      expect(
          evaluateGrant(
              role: 'staff', grants: teacher, page: pageKeyForRoute('/staff/payroll')),
          isTrue,
          reason: 'a teacher must be able to read her own payslips');
    });

    test('the approval queue is caller-scoped, so it carries no module key', () {
      // It held `leave_management`, which the Teacher template does not grant —
      // so the one person a request was routed to could not open the queue it
      // was waiting in. 0585 built `leave_queue_students` / `leave_queue_staff`
      // precisely so she could read it: each returns only rows that NAME the
      // caller, and `decide_student_leave` / `decide_leave_approval` re-check
      // her before writing. An ungoverned route therefore shows a login with
      // nothing waiting an empty screen, never somebody else's queue.
      expect(pageKeyForRoute('/staff/approvals'), isNull);
      expect(
          evaluateGrant(
              role: 'staff', grants: teacher, page: pageKeyForRoute('/staff/approvals')),
          isTrue,
          reason: 'a class teacher must be able to open her own approval queue');
    });

    test('the Leave hub is a frame, so a teacher reaches her own leave', () {
      // It used to carry `leave_management` — the key HR holds to ADMINISTER
      // leave, which `starting_role_grants()` does not give a Teacher. The one
      // screen inside it she is meant to reach is `/staff/my-leave`, ungoverned
      // above for exactly that reason, so gating the frame shut the only door
      // to it and the Leave tile answered "Not your screen" to the whole
      // staffroom. Same argument as `/communication` below: a frame carries no
      // key, and each row inside carries its own.
      expect(pageKeyForRoute('/staff/leave'), isNull);
      expect(
          evaluateGrant(
              role: 'staff', grants: teacher, page: pageKeyForRoute('/staff/leave')),
          isTrue,
          reason: 'a teacher must be able to open the hub that holds her own leave');

      // What is inside it is still judged one row at a time: her own leave
      // opens, the staffroom's does not.
      expect(
          evaluateGrant(
              role: 'staff', grants: teacher, page: pageKeyForRoute('/staff/my-leave')),
          isTrue);
      expect(
          evaluateGrant(
              role: 'staff', grants: teacher, page: pageKeyForRoute('/staff/staff')),
          isFalse,
          reason: 'the staffroom-wide row stays behind the staff grant');
    });

    test('the personal settings screen is never gated — sign-out lives there', () {
      expect(pageKeyForRoute('/staff/settings'), isNull);
      expect(
          evaluateGrant(
              role: 'staff', grants: teacher, page: pageKeyForRoute('/staff/settings')),
          isTrue,
          reason: 'a role without the settings module must still reach sign-out');
    });

    test('Communication opens on either half and is not a page of its own', () {
      // The portal's Notices and Messages became one tile and one screen with
      // two halves. The frame carries no page key of its own; the rule that
      // opens it is "either half will do", and the screen drops the half it
      // has no grant for.
      expect(pageKeyForRoute('/communication'), isNull);
      expect(routeShellPageKeys['/communication'],
          containsAll(['parent_notices', 'parent_messages']));
      // Both old addresses still work, each still behind its own grant.
      expect(pageKeyForRoute('/notices'), 'parent_notices');
      expect(pageKeyForRoute('/messages'), 'parent_messages');

      bool frameOpens(Map<String, Map<String, bool>> grants) =>
          routeShellPageKeys['/communication']!
              .any((p) => evaluateGrant(role: 'parent', grants: grants, page: p));
      // This parent's live map holds neither half, so no tile is drawn...
      expect(frameOpens(parent), isFalse);
      // ...and one half is enough, which is the whole point of the shell:
      // mapping the frame to a single key would have shut a parent granted
      // only their message log out of their own post.
      expect(frameOpens({...parent, 'parent_messages': const {'view': true}}),
          isTrue);
      expect(frameOpens({...parent, 'parent_notices': const {'view': true}}),
          isTrue);
    });

    test('a Teacher is refused the routes behind the tiles she cannot see', () {
      bool open(String route) => evaluateGrant(
          role: 'staff', grants: teacher, page: pageKeyForRoute(route));
      expect(open('/staff/attendance'), isTrue);
      expect(open('/staff/register'), isTrue);
      expect(open('/staff'), isTrue); // the shell itself
      expect(open('/staff/fees'), isFalse);
      // NOT '/staff/payroll' — that is her own payslip screen and is
      // ungoverned (see 0587 above). `/staff/staff` is the staffroom-wide
      // module behind a key the Teacher template does not grant, so it is the
      // honest example of a tile she cannot see and a route she cannot open.
      expect(open('/staff/staff'), isFalse);
    });
  });

  /* ======================================================================= *
   * Every route, not the ones somebody remembered.
   * ======================================================================= */
  //
  // Everything above asserts a HAND-WRITTEN list of routes against
  // `routePageKeys`, which is the one thing a test like this cannot do: the
  // failure it is meant to catch is a screen added to `main.dart` whose
  // permission question nobody answered, and a route absent from the map is
  // also absent from the list of routes the test checks. Nine CI guards do
  // this job over `src/` (`screen-permissions.ts`, `routing.mjs`, …) and not
  // one of them reads `mobile/`, so the app's own route table had no
  // completeness guard at all.
  //
  // So this group reads `lib/main.dart` itself. It is a text scan rather than
  // a runtime walk because the table is a literal inside `MaterialApp.routes`
  // and there is no way to enumerate it without building the app.
  group('the route table is complete', () {
    /// `'/x': (_) => _guard('/x', const XScreen())` — the registered route and
    /// the route the guard was asked about, which must be the same string.
    final registration = RegExp(r"'(/[^']*)':\s*\(_\)\s*=>\s*_guard\(\s*\n?\s*'(/[^']*)'");

    late final String source = _readMainDart();

    test('every registered route is guarded, and guarded as ITSELF', () {
      final pairs = registration.allMatches(source);
      // Non-vacuity first. A regex that stopped matching would otherwise make
      // every assertion below pass for the wrong reason — the way a guard
      // like this rots silently.
      expect(pairs.length, greaterThanOrEqualTo(40),
          reason: 'only ${pairs.length} routes were found in main.dart — the scan is broken');

      for (final m in pairs) {
        final route = m.group(1)!, guarded = m.group(2)!;
        expect(guarded, route,
            reason: '$route is guarded as $guarded — the wrong screen is being gated');
      }

      // Nothing registered WITHOUT `_guard`. `_guard` is where the page key,
      // the year scope and the "Not your screen" refusal live, so a route
      // that skips it is a module with no permission at all.
      final allRoutes = RegExp(r"'(/[^']*)':\s*\(_\)\s*=>").allMatches(source);
      final guardedRoutes = {for (final m in pairs) m.group(1)};
      for (final m in allRoutes) {
        expect(guardedRoutes, contains(m.group(1)),
            reason: '${m.group(1)} is registered without _guard');
      }
    });

    test('every registered route has a page-key decision', () {
      final routes = [
        for (final m in RegExp(r"'(/[^']*)':\s*\(_\)\s*=>").allMatches(source)) m.group(1)!,
      ];
      expect(routes.length, greaterThanOrEqualTo(40));
      for (final route in routes) {
        // `containsKey`, never `pageKeyForRoute(route) == null`: an absent
        // route and a deliberately ungoverned one both answer null, and the
        // whole point here is to tell them apart. A new screen must be
        // written into the map — as a key, or as an explicit `null` with the
        // reason beside it.
        expect(routePageKeys.containsKey(route), isTrue,
            reason: '$route has no entry in routePageKeys — was it a module or not?');
      }
    });

    test('no page key is left pointing at a route that no longer exists', () {
      final routes = {
        for (final m in RegExp(r"'(/[^']*)':\s*\(_\)\s*=>").allMatches(source)) m.group(1)!,
      };
      for (final route in routePageKeys.keys) {
        expect(routes, contains(route),
            reason: '$route is gated in routePageKeys but is not a route any more');
      }
      for (final route in routeShellPageKeys.keys) {
        expect(routes, contains(route),
            reason: '$route is a shell in routeShellPageKeys but is not a route any more');
      }
    });

    test('a shell route is ungoverned on its own and names its halves', () {
      // The rule `/communication` exists for: a frame carries no key, and
      // "either half will do" is what opens it. A shell that ALSO carried a
      // page key would be gated twice, and the stricter of the two would win
      // silently.
      for (final entry in routeShellPageKeys.entries) {
        expect(routePageKeys[entry.key], isNull,
            reason: '${entry.key} is a shell, so it may not carry a page key of its own');
        expect(entry.value, isNotEmpty,
            reason: '${entry.key} is a shell over nothing');
      }
    });
  });
}

/// `lib/main.dart`, read from disk.
///
/// `flutter test` runs with the package directory as its working directory,
/// but a runner invoked from the repo root does not — so both are tried and
/// the failure names what it could not find rather than reporting an empty
/// route table as a pass.
String _readMainDart() {
  for (final path in ['lib/main.dart', 'mobile/lib/main.dart']) {
    final file = File(path);
    if (file.existsSync()) return file.readAsStringSync();
  }
  fail('could not read lib/main.dart from ${Directory.current.path}');
}
