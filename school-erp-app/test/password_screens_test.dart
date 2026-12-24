import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:schooldemo_mobile/splash_login.dart';
import 'package:schooldemo_mobile/theme.dart';

/// The sign-in form, a new login's first sign-in, and the app's half of the
/// web's `/change-password`.
///
/// Nothing here reaches a network: every assertion is about which step is on
/// screen and what the form refuses before it would send anything. The server
/// halves (`openAuthChallenge` reusing the school's OTP, `updateUser`) are not
/// re-tested from the phone.
void main() {
  // The sign-in form sits under the brand header, so a tall phone-shaped
  // surface keeps the buttons in view without scrolling.
  Future<void> tall(WidgetTester tester) async {
    await tester.binding.setSurfaceSize(const Size(480, 1500));
    addTearDown(() => tester.binding.setSurfaceSize(null));
  }

  Future<void> pumpLogin(WidgetTester tester) async {
    await tall(tester);
    await tester.pumpWidget(MaterialApp(theme: srTheme(Brightness.light), home: const LoginScreen()));
    await tester.pump();
  }

  // One frame after the tap is enough: the step changes in `setState`.
  Future<void> tap(WidgetTester tester, String label) async {
    await tester.tap(find.text(label));
    await tester.pump();
  }

  group("the website's sign-in form", () {
    setUp(() => SharedPreferences.setMockInitialValues({}));

    testWidgets('two fields, Remember me and Forgot password: no code tab, no terms',
        (tester) async {
      await pumpLogin(tester);
      expect(find.text('Sign in'), findsOneWidget);
      expect(find.text('Email, username or mobile'), findsOneWidget);
      expect(find.text('Password'), findsOneWidget);
      expect(find.text('Remember me'), findsOneWidget);
      expect(find.text('Forgot password?'), findsOneWidget);
      expect(find.text('Sign In'), findsOneWidget);

      expect(find.text('One-time code'), findsNothing);
      expect(find.text('Password or OTP'), findsNothing);
      expect(find.textContaining('New account'), findsNothing);
      expect(find.textContaining('Parents:'), findsNothing);
      expect(find.textContaining('agree to our'), findsNothing);
    });

    testWidgets("the website's checks, said under their fields", (tester) async {
      await pumpLogin(tester);
      await tap(tester, 'Sign In');
      expect(find.text('Enter your email or username'), findsOneWidget);
      expect(find.text('Password must be at least 6 characters'), findsOneWidget);
    });

    testWidgets('Remember me brings the identifier back, ticked', (tester) async {
      SharedPreferences.setMockInitialValues({'sr.login.remembered.v1': '9876543210'});
      await pumpLogin(tester);
      await tester.pump();
      expect(find.text('9876543210'), findsOneWidget);
      expect(tester.widget<Checkbox>(find.byType(Checkbox)).value, isTrue);
    });

    testWidgets('Forgot password is a reset by emailed code', (tester) async {
      await pumpLogin(tester);
      await tap(tester, 'Forgot password?');
      expect(find.text('Forgot your password?'), findsOneWidget);
      expect(find.text('Send me a code'), findsOneWidget);

      await tap(tester, 'Send me a code');
      expect(find.text('Enter your mobile number, email or username first.'), findsOneWidget);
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
