import 'package:flutter_test/flutter_test.dart';
import 'package:schoolradar_mobile/leave_data.dart';
import 'package:schoolradar_mobile/register_data.dart' show Register;

/// The three things 0645 added on the phone that do not need a server:
/// which approved leave may still be cancelled, what the approver's balance
/// line says, and which documents the app draws itself.

LeaveApplication _staff(String status, DateTime from) => LeaveApplication(
      id: 'r1',
      kindName: 'Casual Leave',
      from: from,
      to: from,
      totalDays: 1,
      isHalfDay: false,
      halfSession: null,
      reason: '',
      status: status,
      decisionNote: '',
      appliedAt: null,
    );

StudentLeaveApplication _child(String status, DateTime from) => StudentLeaveApplication(
      id: 's1',
      type: 'Sick Leave',
      from: from,
      to: from,
      days: 1,
      reason: '',
      status: status,
      decisionNote: '',
      appliedAt: null,
    );

LeaveDoc _doc(String label, [String? mime]) =>
    LeaveDoc(id: 'd', label: label, path: 'p', mimeType: mime);

void main() {
  final today = Register.schoolToday;
  final yesterday = today.subtract(const Duration(days: 1));
  final tomorrow = today.add(const Duration(days: 1));

  group('cancelling approved leave — up to and including its first day', () {
    test('staff: tomorrow and today yes, yesterday no', () {
      expect(_staff('approved', tomorrow).canCancelApproved, isTrue);
      expect(_staff('approved', today).canCancelApproved, isTrue);
      expect(_staff('approved', yesterday).canCancelApproved, isFalse);
    });

    test('staff: only approved — pending is a withdraw, the rest are final', () {
      expect(_staff('pending', tomorrow).canCancelApproved, isFalse);
      expect(_staff('rejected', tomorrow).canCancelApproved, isFalse);
      expect(_staff('cancelled', tomorrow).canCancelApproved, isFalse);
    });

    test('child: the same rule', () {
      expect(_child('approved', today).canCancelApproved, isTrue);
      expect(_child('approved', yesterday).canCancelApproved, isFalse);
      expect(_child('pending', tomorrow).canCancelApproved, isFalse);
    });
  });

  group("the approver's balance line", () {
    test('says what is left and what approving leaves', () {
      const b = LeaveBalance(
          countsTowardBalance: true, entitled: 12, available: 5, pendingElsewhere: 0);
      expect(b.lineFor(2), '5 of 12 left · 3 after this');
      expect(b.overdrawnBy(2), isFalse);
    });

    test('flags a request that would overdraw, and other pending days', () {
      const b = LeaveBalance(
          countsTowardBalance: true, entitled: 8, available: 1.5, pendingElsewhere: 2);
      expect(b.lineFor(3), '1.5 of 8 left · -1.5 after this · 2 more waiting');
      expect(b.overdrawnBy(3), isTrue);
    });

    test('a kind with no balance has no limit to overdraw', () {
      const b = LeaveBalance(
          countsTowardBalance: false, entitled: 0, available: 0, pendingElsewhere: 0);
      expect(b.lineFor(10), 'No balance limit');
      expect(b.overdrawnBy(10), isFalse);
    });
  });

  group('which cancellations tell anybody', () {
    test('a cancelled row with a final decision was approved', () {
      expect(
          LeaveData.wasApprovedBeforeCancel(
              {'status': 'cancelled', 'decided_at': '2026-12-07T05:00:00Z'}),
          isTrue);
      expect(
          LeaveData.wasApprovedBeforeCancel([
            {'status': 'cancelled', 'decided_at': '2026-12-07T05:00:00Z'}
          ]),
          isTrue);
    });

    test('a withdrawn pending request, or nothing back, tells nobody', () {
      expect(LeaveData.wasApprovedBeforeCancel({'status': 'cancelled', 'decided_at': null}),
          isFalse);
      expect(LeaveData.wasApprovedBeforeCancel(null), isFalse);
      expect(LeaveData.wasApprovedBeforeCancel(const []), isFalse);
    });
  });

  group('which documents the app draws itself', () {
    test('PDFs and pictures, by type or by name', () {
      expect(_doc('cert.pdf').isPdf, isTrue);
      expect(_doc('scan', 'application/pdf').isPdf, isTrue);
      expect(_doc('photo.JPG').isImage, isTrue);
      expect(_doc('x', 'image/webp').isImage, isTrue);
    });

    test('a Word file goes to another app', () {
      final d = _doc('letter.docx',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      expect(d.isPdf || d.isImage, isFalse);
    });
  });
}
