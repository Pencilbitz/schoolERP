import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:schoolradar_mobile/chat_screens.dart';
import 'package:schoolradar_mobile/staff_screens.dart';
import 'package:schoolradar_mobile/theme.dart';

/// A box with a text field must keep that field's controller until the box
/// itself is gone, not until the `showDialog` that opened it returns.
///
/// Both of these once disposed the controller as soon as the answer came
/// back. The box was still fading out then, and the keyboard dropping under
/// it rebuilt the field: "A TextEditingController was used after being
/// disposed", in Flutter's red panel, over a register row's remark.
void main() {
  /// Opens a box with [open], types [typed] with the keyboard up, taps
  /// [close], drops the keyboard while the box is still closing, and returns
  /// whatever the box answered.
  Future<String?> typeAndClose(
    WidgetTester tester, {
    required Future<String?> Function(BuildContext) open,
    required String typed,
    required String close,
  }) async {
    String? answer = 'not answered';
    await tester.pumpWidget(MaterialApp(
      theme: srTheme(Brightness.light),
      home: Builder(
        builder: (context) => Scaffold(
          body: Center(
            child: TextButton(
              onPressed: () async => answer = await open(context),
              child: const Text('open'),
            ),
          ),
        ),
      ),
    ));
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();

    tester.view.viewInsets = const FakeViewPadding(bottom: 300);
    addTearDown(tester.view.resetViewInsets);
    await tester.pump();
    await tester.enterText(find.byType(TextField), typed);

    await tester.tap(find.text(close));
    // The answer is back and the caller has run on; the box is mid-fade.
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 16));
    tester.view.resetViewInsets();
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(find.byType(TextField), findsNothing);
    return answer;
  }

  group('register remark', () {
    Future<String?> open(BuildContext context) => showDialog<String>(
          context: context,
          builder: (_) =>
              const RemarkDialog(name: 'Nitya Agarwal', remark: 'late bus'),
        );

    testWidgets('Keep hands back the text and closes cleanly', (tester) async {
      final answer = await typeAndClose(tester,
          open: open, typed: 'went home ill after lunch', close: 'Keep');
      expect(answer, 'went home ill after lunch');
    });

    testWidgets('Cancel hands back nothing and closes cleanly', (tester) async {
      final answer = await typeAndClose(tester,
          open: open, typed: 'never mind', close: 'Cancel');
      expect(answer, isNull);
    });

    testWidgets('opens on the remark already written', (tester) async {
      await tester.pumpWidget(MaterialApp(
        theme: srTheme(Brightness.light),
        home: const Scaffold(
            body: RemarkDialog(name: 'Nitya Agarwal', remark: 'late bus')),
      ));
      expect(find.text('late bus'), findsOneWidget);
    });
  });

  testWidgets('reporting a chat message closes cleanly', (tester) async {
    final answer = await typeAndClose(tester,
        open: reportSheet, typed: '  rude to a classmate ', close: 'Send the report');
    expect(answer, 'rude to a classmate');
  });
}
