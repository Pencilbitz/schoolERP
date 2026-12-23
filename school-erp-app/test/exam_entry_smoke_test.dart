import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:schooldemo_mobile/app_state.dart';
import 'package:schooldemo_mobile/exam_entry.dart';
import 'package:schooldemo_mobile/staff_screens3.dart';
import 'package:schooldemo_mobile/theme.dart';

/// Does the screen actually BUILD?
///
/// `flutter analyze` type-checks a widget file; it does not run it. The three
/// faults that survive analysis and show up here are the ones a phone would
/// hit on the first paint: a `Row` whose children cannot lay out, a
/// `ListView` with no bounded height inside a `Column`, and a null read in a
/// getter the first frame reaches before any data has arrived.
///
/// There is no Supabase in a test, so `AppState.client` is null and every
/// loader bails out early. That is exactly the state this exercises: the
/// screen's cold start, which is also what somebody with no signal sees.
void main() {
  testWidgets('mark entry paints its cold start rather than throwing',
      (tester) async {
    // A phone-sized surface. The filter bar is one column of five rows and
    // the tab strip scrolls horizontally; both have overflowed in the past on
    // a 390px window.
    tester.view.physicalSize = const Size(390 * 3, 844 * 3);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(MaterialApp(
      theme: srTheme(Brightness.light),
      home: const StaffMarksScreen(),
    ));
    await tester.pump();

    expect(tester.takeException(), isNull);
    // The header is the one thing that paints before anything has loaded.
    expect(find.text('Mark entry'), findsOneWidget);
  });

  testWidgets('and in the dark theme, where the tokens are a second set',
      (tester) async {
    tester.view.physicalSize = const Size(390 * 3, 844 * 3);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(MaterialApp(
      theme: srTheme(Brightness.dark),
      home: const StaffMarksScreen(),
    ));
    await tester.pump();

    expect(tester.takeException(), isNull);
  });

  group('the Exams list, and the two pages inside it', () {
    // The Exams tile used to open mark entry itself, so remarks — a toggle
    // halfway down a screen called "Mark entry", below five questions — were
    // reachable only by somebody who already knew they were there.
    Future<void> pumpAt(WidgetTester tester, Widget home) async {
      tester.view.physicalSize = const Size(390 * 3, 844 * 3);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(MaterialApp(
        theme: srTheme(Brightness.light),
        home: home,
      ));
      await tester.pump();
    }

    testWidgets('the list names both pages', (tester) async {
      await pumpAt(tester, const StaffExamsHubScreen());
      expect(tester.takeException(), isNull);
      // The web's menu name for the module.
      expect(find.text('Exams & Results'), findsOneWidget);
      expect(find.text('Mark entry'), findsOneWidget);
      expect(find.text('Remark entry'), findsOneWidget);
    });

    testWidgets('a half opens on itself, and says so in the header',
        (tester) async {
      await pumpAt(tester, const StaffMarksScreen(half: ExamHalf.remarks));
      expect(tester.takeException(), isNull);
      // The failure this guards: opening /staff/remarks and landing on marks,
      // which reads as the list having sent you to the wrong place.
      expect(find.text('Remark entry'), findsOneWidget);
      expect(find.text('Mark entry'), findsNothing);
    });

    testWidgets('and the other one still opens on marks', (tester) async {
      await pumpAt(tester, const StaffMarksScreen(half: ExamHalf.marks));
      expect(tester.takeException(), isNull);
      expect(find.text('Mark entry'), findsOneWidget);
    });

    test('both addresses are governed, and by the same key as before', () {
      // A second address must not become a second door. Mark entry has
      // always been behind `exams`; remark entry is the same module.
      expect(pageKeyForRoute('/staff/exams'), 'exams');
      expect(pageKeyForRoute('/staff/marks'), 'exams');
      expect(pageKeyForRoute('/staff/remarks'), 'exams');
    });

    test('each half carries the words the list promised', () {
      // The hub row, the header and the back trail read the same; this is the
      // one place that could drift.
      expect(ExamHalf.marks.title, 'Mark entry');
      expect(ExamHalf.remarks.title, 'Remark entry');
      expect(ExamHalf.values.map((h) => h.key).toSet(), {'marks', 'remarks'});
    });
  });

  group('each page carries only its own questions', () {
    Future<void> pumpHalf(WidgetTester tester, ExamHalf half) async {
      tester.view.physicalSize = const Size(390 * 3, 844 * 3);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(MaterialApp(
        theme: srTheme(Brightness.light),
        home: StaffMarksScreen(half: half),
      ));
      await tester.pump();
    }

    test('mark entry asks five, and never asks about a voice', () {
      expect(examFilterOrder(ExamHalf.marks),
          ['class', 'section', 'term', 'exam', 'subjects']);
      expect(examFilterOrder(ExamHalf.marks), isNot(contains('voice')));
    });

    test('remark entry asks the same five, then one of its own', () {
      // The same five, in the same order, on purpose: a teacher who keys a
      // mark and then writes the remark for the same child must not be asked
      // whose children twice, in a different sequence.
      expect(examFilterOrder(ExamHalf.remarks),
          ['class', 'section', 'term', 'exam', 'subjects', 'voice']);
      expect(examFilterOrder(ExamHalf.remarks).take(5),
          examFilterOrder(ExamHalf.marks));
    });

    test('the voice question is numbered by its place, not by hand', () {
      // It carried a hard-coded `step: 6` while it lived in a panel of its
      // own, which only read correctly if you had counted the five above it.
      final order = examFilterOrder(ExamHalf.remarks);
      expect(order.indexOf('voice') + 1, 6);
      expect(order.last, 'voice');
    });

    testWidgets('neither page offers the other as a control', (tester) async {
      // The Marks/Remarks toggle sat between the questions and the body on
      // both halves. The Exams list is the way across now, so a toggle would
      // be a second one — and on each page one of its two buttons would
      // always be the page you are already standing on.
      await pumpHalf(tester, ExamHalf.marks);
      expect(find.text('Remarks'), findsNothing);
      await pumpHalf(tester, ExamHalf.remarks);
      expect(find.text('Marks'), findsNothing);
    });
  });
}
