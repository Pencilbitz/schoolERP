import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:schoolradar_mobile/register_data.dart';
import 'package:schoolradar_mobile/staff_screens.dart';
import 'package:schoolradar_mobile/theme.dart';

RollRow _child(String id, String name, String roll,
        {String status = 'P', RollLeave? leave, String? typeName}) =>
    RollRow(
      id: id,
      name: name,
      rollNo: roll,
      status: status,
      wasMarked: false,
      leave: leave,
      typeName: typeName,
    );

Widget _phone(Widget child) => MaterialApp(
      theme: srTheme(Brightness.light),
      home: Scaffold(
        body: SingleChildScrollView(
          padding: const EdgeInsets.all(16),
          child: child,
        ),
      ),
    );

/// The class register's two ways of marking, and what it reads alongside the
/// roll — kept in step with the web's `attendance-register.tsx`.
void main() {
  group('Quick mode: tap only the absentees', () {
    test('a tap is present ⇄ absent', () {
      expect(Register.quickNext('P'), 'A');
      expect(Register.quickNext('A'), 'P');
    });

    test('late and holiday tap back to present, never on to absent', () {
      expect(Register.quickNext('L'), 'P');
      expect(Register.quickNext('H'), 'P');
    });

    test('approved leave takes three taps to lose and one to get back', () {
      var s = 'LV';
      s = Register.quickNext(s, approvedLeave: true);
      expect(s, 'A');
      s = Register.quickNext(s, approvedLeave: true);
      expect(s, 'P');
      s = Register.quickNext(s, approvedLeave: true);
      expect(s, 'LV');
    });
  });

  group('Detailed mode', () {
    test('an ordinary row runs present → late → absent → present', () {
      expect(Register.detailedNext('P'), 'L');
      expect(Register.detailedNext('L'), 'A');
      expect(Register.detailedNext('A'), 'P');
    });

    test('a holiday is never silently turned into present', () {
      expect(Register.detailedNext('H'), 'P');
    });

    test('approved leave runs leave → absent → present → leave', () {
      expect(Register.detailedNext('LV', approvedLeave: true), 'A');
      expect(Register.detailedNext('A', approvedLeave: true), 'P');
      expect(Register.detailedNext('P', approvedLeave: true), 'LV');
    });
  });

  group('the school calendar\'s leave over a register', () {
    test('whole-school leave covers every class and wins', () {
      final day = Register.leaveDayFrom([
        {
          'name': '10-A study leave',
          'start_date': '2026-12-01',
          'is_school_wide': false,
          'holiday_classes': [
            {'class_id': 'c10a'},
          ],
        },
        {
          'name': 'Diwali',
          'start_date': '2026-12-07',
          'is_school_wide': true,
          'holiday_classes': [],
        },
      ], 'c10a');
      expect(day?.name, 'Diwali');
      expect(day?.wholeSchool, isTrue);
    });

    test('class leave covers only the classes it names', () {
      final rows = [
        {
          'name': '10-A study leave',
          'start_date': '2026-12-01',
          'is_school_wide': false,
          'holiday_classes': [
            {'class_id': 'c10a'},
          ],
        },
      ];
      final named = Register.leaveDayFrom(rows, 'c10a');
      expect(named?.name, '10-A study leave');
      expect(named?.wholeSchool, isFalse);
      expect(Register.leaveDayFrom(rows, 'c7b'), isNull);
    });

    test('leave naming no class (a staff department\'s) closes no register', () {
      expect(
        Register.leaveDayFrom([
          {
            'name': 'Office audit',
            'start_date': '2026-12-07',
            'is_school_wide': false,
            'holiday_classes': null,
          },
        ], 'c10a'),
        isNull,
      );
    });

    test('no closure, no leave', () {
      expect(Register.leaveDayFrom(const [], 'c10a'), isNull);
    });
  });

  test('the school\'s own status name shows only while the mark is unchanged',
      () {
    final row = RollRow(
      id: 's1',
      name: 'Aarav Sharma',
      rollNo: '4',
      status: 'P',
      wasMarked: true,
      stored: 'present',
      typeName: 'On Duty',
    );
    expect(row.shownType, 'On Duty');
    row.status = Register.quickNext(row.status);
    expect(row.status, 'A');
    expect(row.shownType, isNull);
    row.status = Register.quickNext(row.status);
    expect(row.shownType, 'On Duty');
  });

  group('the Quick grid on a small phone', () {
    testWidgets('everyone reads present until tapped; a tap marks absent',
        (tester) async {
      tester.view.physicalSize = const Size(360, 780);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);

      final rows = [
        _child('a', 'Aarav Sharma', '1'),
        _child('b', 'Venkata Subramaniam Lakshminarayanan', '2'),
        _child('c', 'Priya K', '3',
            status: 'LV',
            leave: const RollLeave(status: 'approved', type: 'Sick')),
        _child('d', 'Meera Iyer', '1204', typeName: 'On Duty'),
      ];
      var tapped = <String>[];
      await tester.pumpWidget(_phone(StatefulBuilder(
        builder: (context, setState) => QuickRollGrid(
          rows: rows,
          onTap: (r) => setState(() {
            tapped.add(r.id);
            r.status = Register.quickNext(r.status,
                approvedLeave: r.leave?.approved == true);
          }),
        ),
      )));

      // A long name and a four-digit roll fit a 360-wide phone.
      expect(tester.takeException(), isNull);
      expect(find.text('Present'), findsNWidgets(2));
      expect(find.text('Approved leave'), findsOneWidget);
      expect(find.text('On Duty'), findsOneWidget);

      await tester.tap(find.text('Aarav Sharma'));
      await tester.pump();
      expect(tapped, ['a']);
      expect(rows.first.status, 'A');
      expect(find.text('Absent'), findsOneWidget);

      await tester.tap(find.text('Aarav Sharma'));
      await tester.pump();
      expect(rows.first.status, 'P');
    });

    testWidgets('a read-only grid shows the marks and takes no taps',
        (tester) async {
      final rows = [_child('a', 'Aarav Sharma', '1', status: 'A')];
      await tester.pumpWidget(_phone(QuickRollGrid(rows: rows)));
      await tester.tap(find.text('Aarav Sharma'));
      await tester.pump();
      expect(rows.first.status, 'A');
      expect(find.text('Absent'), findsOneWidget);
    });

    testWidgets('the mode switch reports which mode was picked',
        (tester) async {
      bool? picked;
      await tester.pumpWidget(_phone(RegisterModeSwitch(
        quick: true,
        onChanged: (q) => picked = q,
      )));
      expect(tester.takeException(), isNull);
      await tester.tap(find.text('Detailed'));
      expect(picked, isFalse);
      await tester.tap(find.text('Quick'));
      expect(picked, isTrue);
    });
  });
}
