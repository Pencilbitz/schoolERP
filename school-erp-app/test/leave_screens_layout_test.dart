import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:schooldemo_mobile/app_state.dart';
import 'package:schooldemo_mobile/leave_data.dart';
import 'package:schooldemo_mobile/leave_form_widgets.dart';
import 'package:schooldemo_mobile/parent_screens2.dart';
import 'package:schooldemo_mobile/register_data.dart' show Register;
import 'package:schooldemo_mobile/sessions.dart';
import 'package:schooldemo_mobile/staff_screens3.dart';
import 'package:schooldemo_mobile/theme.dart';
import 'package:schooldemo_mobile/web_parity.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// The two leave screens' layout: the staff "My leave" screen with its apply
/// form, and the family's "Leave" screen. What broke before was shape, not
/// data — a From/To row whose day-count box was a different height from the
/// dates, a kind drawn as a grey pill stretched across the card, balance names
/// cut to "Earned Lea…", and Withdraw as a full-size button — so these check
/// shape on real phone widths.

StaffLeaveBoard _board() {
  final today = Register.schoolToday;
  return StaffLeaveBoard(
    staffId: 's-1',
    loaded: true,
    leaveYear: 2026,
    kinds: const [
      LeaveKind(id: 'cl', code: 'CL', name: 'Casual Leave', color: 'blue',
          countsTowardBalance: true, entitled: 12, available: 10.5),
      LeaveKind(id: 'sl', code: 'SL', name: 'Sick Leave', color: 'red',
          countsTowardBalance: true, entitled: 8, available: 6),
      LeaveKind(id: 'el', code: 'EL', name: 'Earned Leave', color: 'green',
          countsTowardBalance: true, entitled: 15, available: 15),
      LeaveKind(id: 'lop', code: 'LOP', name: 'Loss of Pay', color: 'slate',
          countsTowardBalance: false, entitled: 0, available: 0),
    ],
    chain: const [
      LeaveChainStep(level: 1, strategy: 'staff', name: 'Kavita Deshpande'),
      LeaveChainStep(level: 2, strategy: 'hr', detail: 'Anybody who may approve leave'),
    ],
    applications: [
      LeaveApplication(
        id: 'a1', kindName: 'Earned Leave',
        from: today.add(const Duration(days: 9)), to: today.add(const Duration(days: 9)),
        totalDays: 1, isHalfDay: false, halfSession: null,
        reason: '', status: 'pending', decisionNote: '', appliedAt: null,
      ),
      LeaveApplication(
        id: 'a2', kindName: 'Casual Leave',
        from: today.add(const Duration(days: 3)), to: today.add(const Duration(days: 4)),
        totalDays: 2, isHalfDay: false, halfSession: null,
        reason: 'Family wedding.', status: 'approved',
        decisionNote: 'Cover is arranged.', appliedAt: null,
      ),
    ],
  );
}

/// A phone's width, on a viewport tall enough that the whole screen builds in
/// one pass — `SRScaffold` draws into a `ListView`, so anything below the fold
/// would never be built and a finder would report it missing.
Future<void> _pump(WidgetTester tester, Widget screen,
    {double width = 360, Object? arguments}) async {
  tester.view.physicalSize = Size(width * 3, 3200 * 3);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(MaterialApp(
    theme: srTheme(Brightness.light),
    onGenerateRoute: (settings) => MaterialPageRoute(
      settings: RouteSettings(name: '/', arguments: arguments),
      builder: (_) => screen,
    ),
  ));
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 300));
}

void main() {
  final app = AppState.I;

  group('staff — My leave', () {
    setUp(() async {
      SharedPreferences.setMockInitialValues({});
      // An account in the vault is what makes this not the showroom.
      await SessionStore.save(
          [SavedAccount(id: 'u-1', email: 'teacher@demo.school', refreshToken: 'rt')], 'u-1');
      await app.loadSavedAccounts();
      app.staffLeave = _board();
    });

    for (final width in [320.0, 360.0, 412.0]) {
      testWidgets('the form fits a ${width.toInt()}-wide phone, and lines up', (tester) async {
        await _pump(tester, const StaffMyLeaveScreen(), width: width);
        await tester.tap(find.text('Apply for leave'));
        await tester.pump(const Duration(milliseconds: 300));
        expect(tester.takeException(), isNull);

        // From and To are one height.
        final dates = find.byType(LeaveDateField);
        expect(dates, findsNWidgets(2));
        expect(tester.getSize(dates.at(0)).height, tester.getSize(dates.at(1)).height);

        // Loss of Pay has no quota, and says so rather than "0 left".
        expect(find.text('No limit'), findsOneWidget);

        // The send button spans the card, rather than sitting at its content
        // width on the left.
        final button = tester.getRect(find.ancestor(
            of: find.text('Send the application'), matching: find.byType(GestureDetector)).first);
        final row = tester.getRect(find.byType(LeaveDateRow));
        expect(button.width, closeTo(row.width, 1));
      });
    }

    testWidgets('a half day asks for one date', (tester) async {
      await _pump(tester, const StaffMyLeaveScreen());
      await tester.tap(find.text('Apply for leave'));
      await tester.pump(const Duration(milliseconds: 300));
      await tester.tap(find.text('1st half'));
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.byType(LeaveDateField), findsOneWidget);
      expect(find.text('DATE'), findsOneWidget);
    });

    testWidgets('each application has its one action, in a footer', (tester) async {
      await _pump(tester, const StaffMyLeaveScreen());
      expect(find.text('My applications'), findsOneWidget);
      // The waiting one can be withdrawn; the approved one, not started yet,
      // can be cancelled.
      expect(find.widgetWithText(LeaveCardAction, 'Withdraw'), findsOneWidget);
      expect(find.widgetWithText(LeaveCardAction, 'Cancel leave'), findsOneWidget);
    });

    testWidgets('withdrawing asks first', (tester) async {
      await _pump(tester, const StaffMyLeaveScreen());
      // The button's own label, not the centre of the whole footer: the
      // footer is a note and a button side by side, and in the bundled Outfit
      // its centre falls on the note.
      await tester.tap(find.descendant(
          of: find.byType(LeaveCardAction), matching: find.text('Withdraw')));
      await tester.pumpAndSettle();
      expect(find.text('Withdraw this application?'), findsOneWidget);
      await tester.tap(find.text('Keep it'));
      await tester.pumpAndSettle();
      expect(find.text('Withdraw this application?'), findsNothing);
    });

    testWidgets('opened from the Leave hub, the form starts closed', (tester) async {
      await _pump(tester, const StaffMyLeaveScreen());
      expect(find.byType(LeaveDateRow), findsNothing);
    });

    testWidgets('arriving from "Apply for leave" opens the form', (tester) async {
      await _pump(tester, const StaffMyLeaveScreen(), arguments: const {'apply': true});
      expect(find.byType(LeaveDateRow), findsOneWidget);
    });
  });

  group('family — Leave', () {
    setUp(() async {
      SharedPreferences.setMockInitialValues({});
      await SessionStore.save(const [], null);
      await app.loadSavedAccounts();
    });

    for (final width in [320.0, 360.0, 412.0]) {
      testWidgets('the form fits a ${width.toInt()}-wide phone', (tester) async {
        await _pump(tester, const LeaveScreen(), width: width);
        expect(tester.takeException(), isNull);
        final dates = find.byType(LeaveDateField);
        expect(dates, findsNWidgets(2));
        expect(tester.getSize(dates.at(0)).height, tester.getSize(dates.at(1)).height);
      });
    }

    testWidgets('the day is chosen before the dates', (tester) async {
      await _pump(tester, const LeaveScreen());
      final span = tester.getTopLeft(find.byType(LeaveSpanPicker)).dy;
      final dates = tester.getTopLeft(find.byType(LeaveDateRow)).dy;
      final reason = tester.getTopLeft(find.byType(TextField)).dy;
      expect(span, lessThan(dates));
      expect(dates, lessThan(reason));
      // The half-day choice is an app-only extra: the web's family form is
      // whole days only. See `web_parity.dart`.
    }, skip: !appOnlyExtras);

    testWidgets('whole days only, as on the web: the dates come before the reason',
        (tester) async {
      await _pump(tester, const LeaveScreen());
      expect(find.byType(LeaveSpanPicker), findsNothing);
      final dates = tester.getTopLeft(find.byType(LeaveDateRow)).dy;
      final reason = tester.getTopLeft(find.byType(TextField)).dy;
      expect(dates, lessThan(reason));
    }, skip: appOnlyExtras);
  });
}
