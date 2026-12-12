import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:schoolradar_mobile/chat_data.dart';
import 'package:schoolradar_mobile/chat_screens.dart';
import 'package:schoolradar_mobile/theme.dart';

/// The staff picker's parent rows (0631): the parent is who the message goes
/// to, the child is how the school knows them. Each row must say both.
void main() {
  const parentId = 'c0ffee00-1111-4222-8333-444455556666';

  ChatContact parentRow({required String studentId, required String student, int? roll}) => ChatContact(
        id: parentId,
        fullName: 'Ravi Kumar',
        role: 'parent',
        groupKey: 'parent',
        family: FamilyLink(
          relation: 'father',
          studentId: studentId,
          studentName: student,
          classLabel: 'Grade 1 - A',
          rollNo: roll,
        ),
      );

  group('a parent row', () {
    test('names the child, the class and the roll number', () {
      expect(parentRow(studentId: 's1', student: 'Aarav Kumar', roll: 12).family!.line,
          'Aarav Kumar · Grade 1 - A · Roll 12');
    });

    test('leaves the roll number out when the child has none', () {
      expect(parentRow(studentId: 's1', student: 'Aarav Kumar').family!.line, 'Aarav Kumar · Grade 1 - A');
    });

    test('a parent of two children is two rows and one person', () {
      final first = parentRow(studentId: 's1', student: 'Aarav Kumar');
      final second = parentRow(studentId: 's2', student: 'Diya Kumar');
      expect(first.id, second.id);
      expect(first.rowKey, isNot(second.rowKey));
    });

    test('sits under its class, a colleague under Staff', () {
      expect(contactHeading(parentRow(studentId: 's1', student: 'Aarav Kumar')), 'Parents · Grade 1 - A');
      expect(
        contactHeading(const ChatContact(id: 'x', fullName: 'Rekha', role: 'teacher', groupKey: 'staff')),
        'Staff',
      );
    });

    testWidgets('shows Father beside the parent and the child underneath', (tester) async {
      await tester.pumpWidget(MaterialApp(
        theme: srTheme(Brightness.light),
        home: Scaffold(body: ContactRowText(parentRow(studentId: 's1', student: 'Aarav Kumar', roll: 12))),
      ));
      expect(find.text('Ravi Kumar'), findsOneWidget);
      expect(find.text('FATHER'), findsOneWidget);
      expect(find.text('Aarav Kumar · Grade 1 - A · Roll 12'), findsOneWidget);
    });

    testWidgets('a staff row has no relation tag and keeps its detail', (tester) async {
      await tester.pumpWidget(MaterialApp(
        theme: srTheme(Brightness.light),
        home: const Scaffold(
          body: ContactRowText(ChatContact(
            id: 'x',
            fullName: 'Rekha Pillai',
            role: 'teacher',
            groupKey: 'staff',
            detail: 'Class teacher · LKG A',
          )),
        ),
      ));
      expect(find.text('Class teacher · LKG A'), findsOneWidget);
      expect(find.text('FATHER'), findsNothing);
    });
  });
}
