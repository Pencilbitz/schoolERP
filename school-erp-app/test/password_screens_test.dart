import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:schoolradar_mobile/splash_login.dart';
import 'package:schoolradar_mobile/theme.dart';

/// A new login's first sign-in, and the app's half of the web's
/// `/change-password`.
///
/// Nothing here reaches a network: every assertion is about which step is on
/// screen and what the form refuses before it would send anything. The server
/// halves (`openAuthChallenge` reusing the school's OTP, `updateUser`) are not
/// re-tested from the phone.
void main() {
  // The sign-in form sits under the brand lockup and the robot, so a phone-
  // shaped surface keeps the buttons in view without scrolling the list.
  Future<void> tall(WidgetTester tester) async {
    await tester.binding.setSurfaceSize(const Size(480, 1500));
    addTearDown(() => tester.binding.setSurfaceSize(null));
  }

  Future<void> pumpLogin(WidgetTester tester) async {
    await tall(tester);
    await tester.pumpWidget(MaterialApp(theme: srTheme(Brightness.light), home: const LoginScreen()));
    await tester.pump();
  }

  // The robot bobs for ever, so nothing on this screen ever "settles".
  Future<void> tap(WidgetTester tester, String label) async {
    await tester.tap(find.text(label));
    await tester.pump();
  }

  group("a new login signs in with the school's OTP, in the same two fields", () {
    testWidgets('the password field takes the OTP: no activation step, no other tab',
        (tester) async {
      await pumpLogin(tester);
      expect(find.text('New account? Activate with OTP'), findsNothing);
      expect(find.text('Sign in'), findsOneWidget);
      expect(find.text('Password or OTP'), findsOneWidget);
      expect(find.text('New account? Enter the OTP your school sent.'), findsOneWidget);
      // Nothing sends a new account to the code tab any more.
      expect(find.textContaining('Use One-time code'), findsNothing);

      await tap(tester, 'Forgot password?');
      expect(find.text('Forgot your password?'), findsOneWidget);
      expect(find.text('I already have an OTP'), findsNothing);
    });

    testWidgets('the code tab is the ordinary sign-in by code, as before', (tester) async {
      await pumpLogin(tester);
      await tap(tester, 'One-time code');
      expect(find.text('We send a one-time code — no password needed.'), findsOneWidget);
      expect(find.text('Send code'), findsOneWidget);
      expect(find.textContaining('New account'), findsNothing);

      await tap(tester, 'Send code');
      expect(find.text('Enter your email address or mobile number first.'), findsOneWidget);
    });
  });

  group('choosing your own password while signed in', () {
    Future<void> pumpChange(WidgetTester tester,
        {required bool forced, bool first = false}) async {
      await tall(tester);
      await tester.pumpWidget(MaterialApp(
        theme: srTheme(Brightness.light),
        home: ChangePasswordScreen(forced: forced, first: first),
      ));
      await tester.pump();
    }

    testWidgets('held after a school-set password: one way on, one way out',
        (tester) async {
      await pumpChange(tester, forced: true);
      expect(find.text('Choose your own password'), findsOneWidget);
      expect(find.textContaining('The school set the password you just used'), findsOneWidget);
      expect(find.text('Save and continue'), findsOneWidget);
      expect(find.text('Sign out instead'), findsOneWidget);
      // No back arrow: there is nowhere behind it to go.
      expect(find.byIcon(Icons.chevron_left), findsNothing);
    });

    testWidgets("a new login, just in with the school's OTP: set your password, then open",
        (tester) async {
      await pumpChange(tester, forced: true, first: true);
      expect(find.text('Set your password'), findsOneWidget);
      expect(find.textContaining('Your school has created your account'), findsOneWidget);
      expect(find.text('Set password & open'), findsOneWidget);
      // Still held: one way on, one way out, no way back.
      expect(find.text('Sign out instead'), findsOneWidget);
      expect(find.byIcon(Icons.chevron_left), findsNothing);
      // Not the school-set wording.
      expect(find.textContaining('The school set the password you just used'), findsNothing);
    });

    testWidgets('from the profile: a way back, and no sign-out', (tester) async {
      await pumpChange(tester, forced: false);
      expect(find.text('Change password'), findsNWidgets(2)); // title and button
      expect(find.text('Sign out instead'), findsNothing);
      expect(find.byIcon(Icons.chevron_left), findsOneWidget);
    });

    testWidgets('a short password and a mismatch are refused on the phone', (tester) async {
      await pumpChange(tester, forced: true);

      await tester.enterText(find.byType(TextField).first, 'short');
      await tester.enterText(find.byType(TextField).last, 'short');
      await tap(tester, 'Save and continue');
      expect(find.text('Use at least 8 characters.'), findsOneWidget);

      await tester.enterText(find.byType(TextField).first, 'long enough 1');
      await tester.enterText(find.byType(TextField).last, 'long enough 2');
      await tap(tester, 'Save and continue');
      expect(find.text('The two passwords do not match.'), findsOneWidget);
    });
  });
}
