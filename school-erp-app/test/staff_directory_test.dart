import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:schoolradar_mobile/staff_screens2.dart';
import 'package:schoolradar_mobile/theme.dart';

/// The staff room is the school's own, or it is nothing.
///
/// This screen used to print six invented colleagues — Rachel D'Souza, Sunita
/// Nair, a driver on Route 7 — with a presence column beside each of them, to
/// every school, for ever. They read as a real roster to anybody who did not
/// write them, which is everybody. The fixture is gone; the screen now only
/// ever shows what `staff` answers.
///
/// A test rather than a comment because a fixture is exactly the kind of thing
/// that gets pasted back in to make a screen look populated in a screenshot.
void main() {
  Future<void> openDirectory(WidgetTester tester) async {
    await tester.pumpWidget(MaterialApp(
      theme: srTheme(Brightness.light),
      home: const StaffDirectoryScreen(),
    ));
    await tester.pump();
  }

  testWidgets('the directory invents nobody', (tester) async {
    await openDirectory(tester);

    for (final invented in [
      "Rachel D'Souza",
      'Sunita Nair',
      'Arul K. Thomas',
      'Mohammed Imran',
      'Lakshmi Ganesan',
      'K. Murugan',
    ]) {
      expect(find.text(invented), findsNothing,
          reason: '$invented is not anybody at this school');
    }

    // The presence column and the biometric tile went with them: both were
    // figures the app made up rather than counted.
    expect(find.text('48 in today · 52 on rolls'), findsNothing);
    expect(find.text('Biometric sync · 7:58 am'), findsNothing);
    expect(find.textContaining('46 punches in'), findsNothing);
  });

  testWidgets('with no school behind it, it says so', (tester) async {
    // No Supabase in a test, so this is the showroom path: the one that used
    // to be the fixture's whole justification.
    await openDirectory(tester);

    // The header says it, and so does the card where the list would be.
    expect(find.text("Sign in to see your school's staff"), findsOneWidget);
    expect(find.textContaining('no school behind it'), findsOneWidget);
  });
}
