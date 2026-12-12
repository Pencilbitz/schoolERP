import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:schoolradar_mobile/directory_filters.dart';
import 'package:schoolradar_mobile/theme.dart';

/// The Students and Staff lists' filters: the web's filter bar, on the phone.
///
/// What is pinned: the defaults are the web's (active students, every member
/// of staff), a new class choice drops the section it no longer belongs to,
/// sections are offered once per name across the chosen classes, and the
/// sheets hand back "any" distinctly from "dismissed".

Future<void> pumpPhone(WidgetTester tester, Widget child) async {
  tester.view.physicalSize = const Size(360 * 3, 760 * 3);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(MaterialApp(
    theme: srTheme(Brightness.light),
    home: Scaffold(body: Padding(padding: const EdgeInsets.all(16), child: child)),
  ));
}

void main() {
  group('student filter', () {
    test('starts where the web starts: active children, every class', () {
      expect(StudentFilter.none.isDefault, isTrue);
      expect(StudentFilter.none.status, 'active');
      expect(StudentFilter.none.count, 0);
    });

    test('a new class choice clears the section', () {
      final f = StudentFilter.none.withClasses(['UKG']).withSection('A').withGender('Female');
      expect(f.section, 'A');
      final g = f.withClasses(['UKG', 'LKG']);
      expect(g.section, isNull);
      expect(g.gender, 'Female');
      expect(g.count, 2);
    });

    test('status is counted only when it leaves "active"', () {
      expect(StudentFilter.none.withStatus('all').count, 1);
      expect(StudentFilter.none.withStatus('active').isDefault, isTrue);
    });
  });

  group('staff filter', () {
    test('starts where the web roster starts: everybody', () {
      expect(StaffFilter.none.status, 'all');
      expect(StaffFilter.none.isDefault, isTrue);
      final f = StaffFilter.none.withDepartment(StaffFilter.noDepartment).withGender('Male');
      expect(f.count, 2);
      expect(f.withDepartment(null).department, isNull);
    });
  });

  test('sections are offered once per name, in numeric-aware order', () {
    const classes = [
      ClassChoice('IV', ['B', 'A']),
      ClassChoice('V', ['A', 'C']),
      ClassChoice('VI', ['10', '2']),
    ];
    expect(sectionsOf(classes, ['IV', 'V']), ['A', 'B', 'C']);
    expect(sectionsOf(classes, ['VI']), ['2', '10']);
    expect(sectionsOf(classes, []), isEmpty);
  });

  testWidgets('a set chip reads its value, and Clear appears only then', (tester) async {
    await pumpPhone(
      tester,
      FilterStrip(slots: [
        FilterSlot(label: 'Class', value: 'UKG', onTap: () {}),
        FilterSlot(label: 'Gender', onTap: () {}),
      ], onClear: () {}),
    );
    expect(find.text('Class: UKG'), findsOneWidget);
    expect(find.text('Gender'), findsOneWidget);
    expect(find.text('Clear'), findsOneWidget);

    await pumpPhone(tester, FilterStrip(slots: [FilterSlot(label: 'Gender', onTap: () {})]));
    expect(find.text('Clear'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('pickOne tells "any" apart from dismissing the sheet', (tester) async {
    Picked<String>? answer;
    var answered = false;
    await pumpPhone(
      tester,
      Builder(
        builder: (context) => TextButton(
          onPressed: () async {
            answer = await pickOne<String>(
              context,
              title: 'Gender',
              anyLabel: 'All genders',
              options: const [('Male', 'Male'), ('Female', 'Female')],
              current: 'Female',
            );
            answered = true;
          },
          child: const Text('open'),
        ),
      ),
    );

    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('All genders'));
    await tester.pumpAndSettle();
    expect(answered, isTrue);
    expect(answer, isNotNull);
    expect(answer!.value, isNull);

    answered = false;
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Male'));
    await tester.pumpAndSettle();
    expect(answer!.value, 'Male');
  });

  testWidgets('pickMany returns the classes in the school\'s order, not the tapping order', (tester) async {
    List<String>? answer;
    await pumpPhone(
      tester,
      Builder(
        builder: (context) => TextButton(
          onPressed: () async => answer = await pickMany(
            context,
            title: 'Class',
            options: const ['LKG', 'UKG', 'I'],
            current: const [],
          ),
          child: const Text('open'),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('I'));
    await tester.pump();
    await tester.tap(find.text('LKG'));
    await tester.pump();
    await tester.tap(find.text('Show 2'));
    await tester.pumpAndSettle();
    expect(answer, ['LKG', 'I']);
  });

  testWidgets('the admission question offers both doors', (tester) async {
    bool? answer;
    await pumpPhone(
      tester,
      Builder(
        builder: (context) => TextButton(
          onPressed: () async => answer = await askEnrolDoor(context, openRecords: 3),
          child: const Text('open'),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    expect(find.text('This school admits through the Admission Desk'), findsOneWidget);
    expect(find.textContaining('3 records are still open'), findsOneWidget);
    await tester.tap(find.text('Enrol directly anyway'));
    await tester.pumpAndSettle();
    expect(answer, isTrue);
    expect(tester.takeException(), isNull);
  });
}
