import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:schoolradar_mobile/staff_attendance.dart';
import 'package:schoolradar_mobile/staff_screens3.dart';
import 'package:schoolradar_mobile/theme.dart';
import 'package:schoolradar_mobile/widgets.dart';

/// The Attendance hub's staff row is the staffroom's register, not the
/// directory — the web's Attendance menu has Staff attendance there, and a
/// roster of names and phone numbers answers a different question.
void main() {
  testWidgets('the Attendance hub offers Staff attendance, not the directory',
      (tester) async {
    await tester.pumpWidget(MaterialApp(
      theme: srTheme(Brightness.light),
      home: const StaffAttendanceHubScreen(),
    ));
    await tester.pump();

    expect(find.text('Staff attendance'), findsOneWidget);
    expect(find.text('Staff directory'), findsNothing);
  });

  testWidgets('no Face attendance row unless the school has it switched on',
      (tester) async {
    // No session in a test, so no `my_face_status` answer: exactly the case
    // of a school with face attendance off, which is every school by default.
    await tester.pumpWidget(MaterialApp(
      theme: srTheme(Brightness.light),
      home: const StaffAttendanceHubScreen(),
    ));
    await tester.pump();

    expect(find.text('Face attendance'), findsNothing);
    expect(find.text('My attendance'), findsOneWidget);
    expect(find.text('Student attendance'), findsOneWidget);
  });

  testWidgets('with no school behind it, the register invents nobody',
      (tester) async {
    await tester.pumpWidget(MaterialApp(
      theme: srTheme(Brightness.light),
      home: const StaffAttendanceScreen(),
    ));
    await tester.pump();

    expect(find.text('Staff attendance'), findsOneWidget);
    // No Supabase in a test: nothing is read, so nobody is drawn present.
    expect(find.textContaining('of 0 in'), findsNothing);
    expect(find.byType(Pill), findsNothing);
  });

  test('reader times land on the school clock, not the handset\'s', () {
    final t = StaffAttendanceData.schoolTime('2026-12-05T03:12:00+00:00')!;
    expect((t.hour, t.minute), (8, 42));
    expect(StaffAttendanceData.schoolTime(null), isNull);
  });
}
