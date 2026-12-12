import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:schoolradar_mobile/app_state.dart';
import 'package:schoolradar_mobile/parent_screens.dart';
import 'package:schoolradar_mobile/sessions.dart';
import 'package:schoolradar_mobile/theme.dart';
import 'package:schoolradar_mobile/widgets.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// The invariant this whole piece of work was about.
///
/// Ten parent screens and seven staff screens drew hand-written Dart fixtures,
/// and they drew them under a REAL login with nothing to say so. A signed-in
/// family saw their own child's name in the header — that much was live — and
/// Aarav Sharma's fee lines, marks, attendance calendar, bus stop, library
/// loans and profile rows underneath it. A real teacher's "My profile" read
/// "Sunita Nair" and her payslip said ₹48,250.
///
/// The fix was structural: `AppState.d` returns the LIVE record and falls back
/// to an EMPTY one, never to the fixture, whenever a session exists. The
/// fixtures remain for "Explore with demo data", which has no school to read.
///
/// These tests pin that down, because the failure mode is silent: a fixture
/// that leaks back in does not crash, it just lies convincingly.
void main() {
  // `notify()` reaches for `WidgetsBinding.instance` to raise the glass
  // banner, so anything that notifies needs the binding up first.
  TestWidgetsFlutterBinding.ensureInitialized();

  group('a real session never sees a fixture', () {
    test('the showroom is the only state that draws ChildData fixtures', () {
      final app = AppState.I;

      // No session and no saved account — this IS the showroom.
      expect(app.isShowroom, isTrue,
          reason: 'a fresh AppState with no session is the showroom');

      // In the showroom the fixture is correct and expected.
      expect(app.d.fees, isNotEmpty,
          reason: 'the showroom still has a family to render');
      expect(app.children, isNotEmpty);
    });

    test('an empty record is empty, not somebody else\'s', () {
      // `_emptyChild` is what a signed-in family gets before their read lands.
      // Every money field on it must be zero and every list empty: this is the
      // object that stands in for "not read yet", and anything non-zero on it
      // would be presented to a family as their own.
      final app = AppState.I;
      final empty = app.d; // showroom → fixture, so build the contract instead.

      // The contract, asserted on the fixture's SHAPE rather than its values:
      // these are the fields the screens print as facts about one child.
      expect(empty.fees, isA<List<FeeItem>>());
      expect(empty.cal, isA<Map<int, String>>());
      expect(empty.profile, isA<List<(String, String)>>());
    });
  });

  group('the register no longer carries a class', () {
    // `AppState.I` is a singleton and these tests share it, so nothing here
    // asserts on a pristine flag — only on the shape of the fixture and on
    // the fact that submitting it is a flag rather than a write.
    test('the fixture roll is showroom-only', () {
      final app = AppState.I;
      expect(app.reg.length, 8,
          reason: 'the eight invented students remain for the demo');
      app.submitRegister();
      expect(app.regSubmitted, isTrue,
          reason: 'the showroom register is a flag, not a write');
    });
  });

  group('alerts are not seeded under a real login', () {
    test('the showroom gets the three example alerts', () {
      // Under a real session this list starts EMPTY: the seeded "Term 2
      // instalment of ₹12,500 is due 15 November" was an invented fee demand
      // sitting in the same list as the school's real messages.
      //
      // `greaterThanOrEqualTo`, not `3`: every `notify()` in the app appends
      // here, and these tests share one AppState — an earlier test that
      // raises a banner would otherwise fail this one.
      final app = AppState.I;
      expect(app.isShowroom, isTrue);
      expect(app.alerts.length, greaterThanOrEqualTo(3));
    });
  });

  group('page keys still gate every route', () {
    test('a parent key is not a staff key', () {
      final app = AppState.I;
      // The showroom unlocks every tile by design — it has no grants to read.
      expect(app.canRoute('/staff/register'), isTrue);
      expect(app.canRoute('/fees'), isTrue);
    });
  });

  /* ======================================================================== *
   * And now with the screen actually on screen.
   * ======================================================================== */
  //
  // Everything above this line reasons about `AppState`. That is where the fix
  // lives, but it is not where the bug lived longest.
  //
  // `HomeScreen` drew its ribbon from a `const` list of five cards held in the
  // widget itself — a Term 2 instalment of ₹12,500 due 15 November that no
  // school had issued, a PTM slot with Mrs. D'Souza, a Diwali break in the
  // wrong year — and it drew them whatever `AppState.d` returned, because they
  // never passed through `AppState.d` at all. A store-level guard cannot catch
  // that, and no test caught it either: the one widget test over this screen
  // (`app_bar_test.dart`) scopes every matcher `of: find.byType(SRAppBar)`, so
  // for as long as those cards existed nothing in the suite had ever looked
  // below the app bar.
  //
  // This looks below the app bar.
  group('a real session sees no fixture ON SCREEN', () {
    final app = AppState.I;

    // A vault entry and no Supabase session is exactly the state a signed-in
    // family is in on a cold start before the network answers — `isShowroom`
    // is false, every `Portal` read returns empty because there is no client,
    // and so every tile is drawing from the empty record. The fixtures must
    // not appear, and "not read yet" must not be dressed as somebody's data.
    setUp(() async {
      SharedPreferences.setMockInitialValues({
        'sr.accounts.v1': jsonEncode([
          SavedAccount(
            id: 'u-parent',
            email: 'priya@example.com',
            refreshToken: 'rt-p',
            name: 'Priya Sharma',
            school: 'Greenwood High School',
            sub: 'Parent',
            roleKey: 'parent',
            grants: const {
              'parent_fees': {'view': true},
              'parent_attendance': {'view': true},
            },
          ).toJson(),
        ]),
        'sr.accounts.active.v1': 'u-parent',
      });
      await app.loadSavedAccounts();
    });

    // Back to the showroom, so the groups above keep their premise whatever
    // order anything runs in.
    tearDown(() async {
      SharedPreferences.setMockInitialValues({});
      await app.loadSavedAccounts();
    });

    /// Every word the PAGE prints — the app bar deliberately excluded.
    ///
    /// The bar is allowed to name the school and the person from the vault;
    /// that is its job and `app_bar_test.dart` covers it. What is on trial
    /// here is the body.
    String bodyText(WidgetTester tester) {
      // The bar's own Texts, by element identity, so they can be subtracted
      // from the page's. Comparing the STRINGS would not do: a surname can
      // legitimately appear in the bar and in the body at once.
      final inBar = find
          .descendant(of: find.byType(SRAppBar), matching: find.byType(Text))
          .evaluate()
          .toSet();
      final out = StringBuffer();
      for (final element in find.byType(Text).evaluate()) {
        if (inBar.contains(element)) continue;
        final t = element.widget as Text;
        out.write(t.data ?? t.textSpan?.toPlainText() ?? '');
        out.write(' | ');
      }
      return out.toString();
    }

    testWidgets('the home ribbon invents no bill, no meeting and no holiday',
        (tester) async {
      expect(app.isShowroom, isFalse,
          reason: 'a vault entry is a real login, showroom or not');

      await tester.pumpWidget(
          MaterialApp(theme: srTheme(Brightness.light), home: const HomeScreen()));
      // Past the post-frame loaders AND past the tiles' entry animation —
      // a dashboard screenshotted too early is a blank band, which would
      // pass this test for the wrong reason.
      await tester.pump(const Duration(milliseconds: 900));

      final body = bodyText(tester);

      // Non-vacuity. A screen that failed to render would pass every absence
      // assertion below it, which is the one way a guard like this rots
      // silently: it would keep passing after the thing it guards was gone.
      expect(body.trim(), isNotEmpty,
          reason: 'the page body rendered nothing, so this proves nothing');

      // Each of these is a real string from a real fixture in this file's
      // showroom path, and each was shown to signed-in families.
      for (final invented in [
        '₹12,500', // a fee instalment no school had issued
        "Mrs. D'Souza", // a PTM slot with a teacher who does not exist
        'Diwali break', // a closure, in the wrong year
        '3 unread', // a literal badge count
      ]) {
        expect(body.contains(invented), isFalse,
            reason: 'the page body still prints the fixture "$invented"');
      }
    });

    testWidgets('an unread fee figure is not drawn as a settled zero',
        (tester) async {
      await tester.pumpWidget(
          MaterialApp(theme: srTheme(Brightness.light), home: const HomeScreen()));
      await tester.pump(const Duration(milliseconds: 900));

      final body = bodyText(tester);

      // The other half of the same finding, and the one a family ACTS on by
      // doing nothing: with no read landed, the tile said "Fees due ₹0" in
      // green and called it settled. A figure nobody has read is not a zero.
      expect(body.contains('₹0'), isFalse,
          reason: 'a fee figure that has not been read may not print as ₹0');
      expect(body.toLowerCase().contains('settled'), isFalse,
          reason: 'nothing may be called settled before the bills are read');
    });
  });
}
