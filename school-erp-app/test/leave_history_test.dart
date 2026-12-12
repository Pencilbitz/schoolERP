import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:schoolradar_mobile/app_state.dart';
import 'package:schoolradar_mobile/leave_data.dart';
import 'package:schoolradar_mobile/leave_history.dart';
import 'package:schoolradar_mobile/register_data.dart' show Register;
import 'package:schoolradar_mobile/sessions.dart';
import 'package:schoolradar_mobile/staff_screens3.dart';
import 'package:schoolradar_mobile/theme.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// A leave application's details and history — the sheet an approved request
/// opens into. Before it, a decided request could not be opened anywhere on
/// the phone, and nobody could see who had approved it.

final _applied = DateTime(2026, 11, 20, 10, 28);
final _decided = DateTime(2026, 11, 21, 15, 0);

LeaveTrail _trail({
  String status = 'approved',
  List<LeaveTrailStep>? steps,
  String? decidedBy,
  DateTime? decidedAt,
  String? cancelledBy,
  DateTime? cancelledAt,
  String cancelReason = '',
  int? currentLevel,
}) =>
    LeaveTrail(
      status: status,
      type: 'Sick Leave',
      from: DateTime(2026, 12, 15),
      to: DateTime(2026, 12, 16),
      days: 2,
      reason: 'Viral fever.',
      decisionNote: 'Get well soon.',
      appliedAt: _applied,
      decidedBy: decidedBy,
      decidedAt: decidedAt,
      cancelledBy: cancelledBy,
      cancelledAt: cancelledAt,
      cancelReason: cancelReason,
      currentLevel: currentLevel,
      steps: steps ??
          [
            LeaveTrailStep(
                level: 1,
                status: 'approved',
                role: 'Reporting head',
                approver: 'Kavita Deshpande',
                decider: 'Kavita Deshpande',
                at: _decided,
                note: 'Cover arranged.'),
            LeaveTrailStep(
                level: 2, status: 'approved', role: 'HR', decider: 'Priya Nair', at: _decided),
          ],
    );

Future<void> _pumpView(WidgetTester tester, LeaveTrail t,
    {bool own = false, double width = 360}) async {
  tester.view.physicalSize = Size(width * 3, 2400 * 3);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(MaterialApp(
    theme: srTheme(Brightness.light),
    home: Scaffold(
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(20),
        child: LeaveTrailView(trail: t, applicant: 'Ravi Kumar', own: own),
      ),
    ),
  ));
  await tester.pump();
}

void main() {
  group('the history', () {
    testWidgets('an approved request names who approved each level, and when', (tester) async {
      await _pumpView(tester, _trail(decidedAt: _decided));
      expect(find.text('Applied by Ravi Kumar'), findsOneWidget);
      expect(find.text('Approved by Kavita Deshpande'), findsOneWidget);
      expect(find.text('Approved by Priya Nair'), findsOneWidget);
      expect(find.textContaining('Level 1 of 2 · Reporting head'), findsOneWidget);
      expect(find.text('“Cover arranged.”'), findsOneWidget);
      // The summary's "Approved by" is the last level's decider when the
      // request row carries none of its own.
      expect(find.text('Approved by'), findsOneWidget);
      expect(find.text('Priya Nair'), findsOneWidget);
    });

    testWidgets('an administrator answering for somebody else is said so', (tester) async {
      await _pumpView(
          tester,
          _trail(steps: [
            LeaveTrailStep(
                level: 1,
                status: 'approved',
                role: 'Reporting head',
                approver: 'Kavita Deshpande',
                decider: 'Priya Nair',
                at: _decided),
          ]));
      expect(find.text('Approved by Priya Nair'), findsOneWidget);
      expect(find.textContaining('on behalf of Kavita Deshpande'), findsOneWidget);
    });

    testWidgets('after a refusal, the later level reads "not reached"', (tester) async {
      await _pumpView(
          tester,
          _trail(status: 'rejected', decidedAt: _decided, steps: [
            LeaveTrailStep(
                level: 1,
                status: 'rejected',
                role: 'Reporting head',
                decider: 'Kavita Deshpande',
                at: _decided,
                note: 'Exams that week.'),
            const LeaveTrailStep(level: 2, status: 'skipped', role: 'HR'),
          ]));
      expect(find.text('Not approved by Kavita Deshpande'), findsOneWidget);
      expect(find.text('HR · not reached'), findsOneWidget);
      expect(find.text('Decided by'), findsOneWidget);
    });

    testWidgets('a waiting request says who it is with', (tester) async {
      await _pumpView(
          tester,
          _trail(status: 'pending', currentLevel: 2, steps: [
            LeaveTrailStep(
                level: 1,
                status: 'approved',
                role: 'Reporting head',
                decider: 'Kavita Deshpande',
                at: _decided),
            const LeaveTrailStep(level: 2, status: 'pending', role: 'HR'),
          ]));
      expect(find.text('Waiting on HR'), findsOneWidget);
      expect(find.text('Approved by'), findsNothing);
    });

    testWidgets('approved, then cancelled, says who cancelled', (tester) async {
      await _pumpView(
          tester,
          _trail(
              status: 'cancelled',
              decidedAt: _decided,
              cancelledBy: 'Ravi Kumar',
              cancelledAt: DateTime(2026, 12, 1, 9),
              cancelReason: 'Plans changed.'));
      expect(find.text('Leave cancelled by Ravi Kumar'), findsOneWidget);
      expect(find.text('“Plans changed.”'), findsOneWidget);
    });

    testWidgets('a child\'s leave, with no chain, still says who decided', (tester) async {
      await _pumpView(tester,
          _trail(steps: const [], decidedBy: 'Asha Menon', decidedAt: _decided));
      expect(find.text('Approved by Asha Menon'), findsOneWidget);
    });

    testWidgets('your own application reads "You applied"', (tester) async {
      await _pumpView(tester, _trail(), own: true);
      expect(find.text('You applied'), findsOneWidget);
      expect(find.text('Applied by Ravi Kumar'), findsNothing);
    });

    for (final width in [320.0, 412.0]) {
      testWidgets('fits a ${width.toInt()}-wide phone', (tester) async {
        await _pumpView(tester, _trail(decidedAt: _decided), width: width);
        expect(tester.takeException(), isNull);
      });
    }
  });

  group('the queue row', () {
    test('a decided row says which answer, not "Answered"', () {
      PendingDecision row(String status) => PendingDecision(
            id: 'r',
            kind: 'staff',
            who: 'Ravi',
            whoSub: '',
            type: 'Sick Leave',
            from: null,
            to: null,
            days: 1,
            reason: '',
            decisionNote: '',
            appliedAt: null,
            status: status,
          );
      expect(row('approved').statusLabel, 'Approved');
      expect(row('rejected').statusLabel, 'Not approved');
      expect(row('cancelled').statusLabel, 'Withdrawn');
      expect(row('pending').statusLabel, 'Waiting');
    });

    test('a level with nobody named reads as its role', () {
      expect(leaveApproverRoleLabel('reporting_head'), 'Reporting head');
      expect(leaveApproverRoleLabel('hr'), 'HR');
      expect(leaveApproverRoleLabel('named_department_head'), 'Department head');
    });
  });

  group('My leave', () {
    setUp(() async {
      SharedPreferences.setMockInitialValues({});
      await SessionStore.save(
          [SavedAccount(id: 'u-1', email: 'teacher@demo.school', refreshToken: 'rt')], 'u-1');
      await AppState.I.loadSavedAccounts();
      final today = Register.schoolToday;
      AppState.I.staffLeave = StaffLeaveBoard(
        staffId: 's-1',
        loaded: true,
        leaveYear: 2026,
        kinds: const [
          LeaveKind(id: 'cl', code: 'CL', name: 'Casual Leave', color: 'blue',
              countsTowardBalance: true, entitled: 12, available: 10),
        ],
        chain: const [],
        applications: [
          LeaveApplication(
            id: 'a1', kindName: 'Casual Leave',
            from: today.add(const Duration(days: 3)), to: today.add(const Duration(days: 4)),
            totalDays: 2, isHalfDay: false, halfSession: null,
            reason: 'Family wedding.', status: 'approved',
            decisionNote: 'Cover is arranged.', appliedAt: null,
          ),
          LeaveApplication(
            id: 'a2', kindName: 'Sick Leave',
            from: DateTime(2026, 10, 15), to: DateTime(2026, 10, 16),
            totalDays: 2, isHalfDay: false, halfSession: null,
            reason: '', status: 'rejected', decisionNote: 'Exams.', appliedAt: null,
          ),
        ],
      );
    });

    testWidgets('every application, decided ones too, opens its history', (tester) async {
      tester.view.physicalSize = const Size(320 * 3, 3200 * 3);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(MaterialApp(
        theme: srTheme(Brightness.light),
        home: const StaffMyLeaveScreen(),
      ));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      expect(tester.takeException(), isNull);

      expect(find.byType(LeaveHistoryButton), findsNWidgets(2));
      await tester.tap(find.byType(LeaveHistoryButton).first);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 400));
      expect(find.byType(LeaveHistorySheet), findsOneWidget);
      expect(find.text('Your Casual Leave'), findsOneWidget);
    });
  });
}
