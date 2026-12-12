import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:schoolradar_mobile/register_data.dart';
import 'package:schoolradar_mobile/staff_screens.dart';
import 'package:schoolradar_mobile/theme.dart';

/// The school's own attendance statuses on the phone's register (0627/0630):
/// "On Duty", "Half day" and the rest are offered beside Present, Absent, Late
/// and Leave, and a row marked with one is saved with it.

const _onDuty = RegisterStatus(
    id: 'od', code: 'OD', name: 'On Duty', countsAs: 'present', description: 'Sports meet');
const _halfDay =
    RegisterStatus(id: 'hd', code: 'HD', name: 'Half day', countsAs: 'present', value: 0.5);
const _retired =
    RegisterStatus(id: 'old', code: 'MD', name: 'Medical', countsAs: 'absent', value: 0, isActive: false);

RollRow _row({String status = 'P', String? typeId, String? typeName}) => RollRow(
      id: 's1',
      name: 'Aarav Sharma',
      rollNo: '4',
      status: status,
      wasMarked: typeId != null,
      stored: typeId != null ? 'present' : null,
      typeId: typeId,
      typeName: typeName,
    );

Widget _phone(Widget child, {double width = 360}) => MediaQuery(
      data: MediaQueryData(size: Size(width, 780)),
      child: MaterialApp(
        theme: srTheme(Brightness.light),
        home: Scaffold(
          body: SingleChildScrollView(padding: const EdgeInsets.all(16), child: child),
        ),
      ),
    );

void main() {
  group('a row', () {
    test('picked with a school status, it is saved with that status', () {
      final r = _row();
      r.pick(_onDuty);
      expect(r.status, 'P'); // what it counts as
      expect(r.typeIdToWrite, 'od');
      expect(r.shownType, 'On Duty');
      expect(r.changed, isTrue);
    });

    test('a status that counts as absent wears the absent letter', () {
      final r = _row();
      r.pick(_retired);
      expect(r.status, 'A');
      expect(r.typeIdToWrite, 'old');
    });

    test('a tap answers with a built-in status and drops the school name', () {
      final r = _row();
      r.pick(_onDuty);
      r.status = Register.quickNext(r.status);
      expect(r.status, 'A');
      expect(r.typeIdToWrite, isNull);
      expect(r.shownType, isNull);
    });

    test('a stored school status is kept while the row is untouched', () {
      final r = _row(typeId: 'od', typeName: 'On Duty');
      expect(r.changed, isFalse);
      expect(r.typeIdToWrite, 'od');
      expect(r.shownType, 'On Duty');
    });

    test('choosing plain Present on an On Duty row is a change', () {
      final r = _row(typeId: 'od', typeName: 'On Duty');
      r.pick(RegisterStatus.builtIns.first);
      expect(r.status, 'P');
      expect(r.typeIdToWrite, isNull);
      expect(r.changed, isTrue);
      expect(r.shownType, isNull);
    });

    test('a half day says so', () {
      expect(_halfDay.isHalfDay, isTrue);
      expect(_halfDay.meaning, 'Counts as present · half a day');
      expect(_onDuty.meaning, 'Sports meet · Counts as present');
    });
  });

  test('the register offers the built-ins, then the school\'s active statuses', () {
    const board = RollBoard(statuses: [_onDuty, _halfDay, _retired]);
    expect(board.choices.map((t) => t.code), ['P', 'A', 'L', 'LV', 'OD', 'HD']);
  });

  group('Detailed mode\'s choices', () {
    testWidgets('every status is a chip, and one tap answers the row', (tester) async {
      final r = _row();
      RegisterStatus? picked;
      await tester.pumpWidget(_phone(RegisterStatusChips(
        row: r,
        choices: const RollBoard(statuses: [_onDuty, _halfDay]).choices,
        onPick: (t) => picked = t,
      )));
      expect(tester.takeException(), isNull);
      for (final code in ['P', 'A', 'L', 'LV', 'OD', 'HD']) {
        expect(find.text(code), findsOneWidget);
      }
      await tester.tap(find.text('OD'));
      expect(picked?.id, 'od');
    });

    testWidgets('the held one is marked as chosen', (tester) async {
      final r = _row()..pick(_halfDay);
      await tester.pumpWidget(_phone(RegisterStatusChips(
        row: r,
        choices: const RollBoard(statuses: [_onDuty, _halfDay]).choices,
      )));
      expect(tester.getSemantics(find.bySemanticsLabel('Half day')),
          isSemantics(isSelected: true));
      expect(tester.getSemantics(find.bySemanticsLabel('Present')),
          isSemantics(isSelected: false));
    });

    testWidgets('the legend names every code, and says which is half a day', (tester) async {
      await tester.pumpWidget(_phone(RegisterLegend(
          statuses: const RollBoard(statuses: [_onDuty, _halfDay]).choices)));
      expect(find.text('On Duty'), findsOneWidget);
      expect(find.text('Half day (½ day)'), findsOneWidget);
    });
  });

  group('Quick mode\'s hold', () {
    testWidgets('a long press asks for the full list; a tap still toggles', (tester) async {
      final rows = [_row()];
      final held = <String>[];
      await tester.pumpWidget(_phone(QuickRollGrid(
        rows: rows,
        onTap: (r) => r.status = Register.quickNext(r.status),
        onHold: (r) => held.add(r.id),
      )));
      await tester.longPress(find.text('Aarav Sharma'));
      expect(held, ['s1']);
    });

    testWidgets('the sheet lists every status, with what it counts as', (tester) async {
      final r = _row();
      RegisterStatus? answer;
      await tester.pumpWidget(MaterialApp(
        theme: srTheme(Brightness.light),
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () async => answer = await RegisterStatusSheet.open(context,
                  row: r, choices: const RollBoard(statuses: [_onDuty, _halfDay]).choices),
              child: const Text('open'),
            ),
          ),
        ),
      ));
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      expect(find.text('Mark Aarav Sharma'), findsOneWidget);
      expect(find.text('Counts as present · half a day'), findsOneWidget);
      await tester.tap(find.text('On Duty'));
      await tester.pumpAndSettle();
      expect(answer?.id, 'od');
    });
  });

  testWidgets('the Save bar fits a 320-wide phone', (tester) async {
    tester.view.physicalSize = const Size(320 * 3, 200 * 3);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(
      theme: srTheme(Brightness.light),
      home: const Scaffold(
        body: Padding(
          padding: EdgeInsets.symmetric(horizontal: 24),
          child: RegisterSaveBar(
            headline: '12 absent · 28 present',
            note: 'Saved · change a mark to correct it',
            label: 'Save',
          ),
        ),
      ),
    ));
    expect(tester.takeException(), isNull);
    expect(find.text('Save'), findsOneWidget);
  });
}
