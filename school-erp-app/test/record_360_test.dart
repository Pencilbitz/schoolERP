import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:schooldemo_mobile/record_360.dart';
import 'package:schooldemo_mobile/record_data.dart';
import 'package:schooldemo_mobile/record_form.dart';
import 'package:schooldemo_mobile/theme.dart';
import 'package:schooldemo_mobile/web_parity.dart';

/// The staff side's student 360, colleague 360 and record form.
///
/// The screens draw whatever `/api/mobile/{students,staff}/…` answers — the
/// web's own figures and the school's own form — so what is pinned here is
/// the drawing: the four headline tiles say their verdict in words, fees the
/// login may not see read "Hidden" and not ₹0, a required field is refused
/// before anything is sent, and nothing overflows on a phone-sized screen.

Map<String, dynamic> studentOverview({bool fees = true}) => {
      'version': 1,
      'student': {
        'id': 's1',
        'name': 'Asha Rao',
        'admissionNo': 'ADM0254',
        'rollNo': '12',
        'classSection': 'Grade 4 - A',
        'status': 'active',
        'promoted': false,
        'photoUrl': null,
        'standingLine': 'On the active roll',
      },
      'inactive': null,
      'exit': null,
      'about': [
        {'label': 'Admission no.', 'value': 'ADM0254'},
        {'label': 'Date of birth', 'value': '26 Oct 2019 · 7 yrs'},
        {'label': 'House', 'value': null},
      ],
      'address': '12 MG Road, Bengaluru, 560001',
      'contacts': [
        {'role': 'Father', 'name': 'Ravi Rao', 'phone': '98450 00000', 'email': 'ravi@example.com', 'occupation': 'Engineer'},
        {'role': 'Mother', 'name': 'Meena Rao', 'phone': null, 'email': null, 'occupation': null},
      ],
      'primaryContact': 'Father',
      'attendance': {'working': 160, 'present': 150, 'absent': 10, 'rate': 93.8},
      'canSeeFees': fees,
      'fees': fees
          ? {
              'payable': 73300,
              'received': 58500,
              'balance': 14800,
              'refunded': 0,
              'collectedShare': 79.8,
              'overdueCount': 1,
              'overdueAmount': 7400,
              'lateFee': 0,
              'heads': [
                {'name': 'Tuition', 'payable': 60000, 'paid': 45200, 'due': 14800},
                {'name': 'Admission', 'payable': 13300, 'paid': 13300, 'due': 0},
              ],
            }
          : null,
      'counts': {'documentsOutstanding': 3, 'documentsRequired': 8, 'incidentsOpen': 0, 'notes': 2},
      'classTeacher': 'Deepa Nair',
      'standingHistory': [],
      'record': [
        {
          'title': 'Basic details',
          'fields': [
            {'label': 'First name', 'value': 'Asha'},
            {'label': 'Middle name', 'value': null},
          ],
        },
      ],
      'documents': [
        {'group': 'admission', 'name': 'Birth certificate', 'required': true, 'status': 'pending', 'note': null, 'issuedOn': null, 'expiresOn': null},
        {'group': 'student', 'name': 'Medical form', 'required': false, 'status': 'collected', 'note': null, 'issuedOn': null, 'expiresOn': null},
      ],
      'health': {
        'medical': [
          {'label': 'Blood group', 'value': 'O+', 'critical': true},
          {'label': 'Allergies', 'value': null, 'critical': true},
        ],
        'checkups': [],
        'canSeeClinic': false,
        'nurseVisits': [],
        'immunizations': [],
      },
      'incidents': [],
      'notes': [
        {'on': '01 Dec 2026', 'category': 'Meeting', 'body': 'Met the father about reading.', 'author': 'Deepa Nair'},
      ],
      'siblings': [],
      'externalSiblings': [],
      'leave': [],
    };

Map<String, dynamic> staffOverview() => {
      'version': 1,
      'staff': {
        'id': 't1',
        'name': 'Deepa Nair',
        'employeeNo': 'EMP0016',
        'post': 'Teacher · Primary',
        'status': 'active',
        'photoUrl': null,
        'standingLine': 'On the staff',
      },
      'exit': null,
      'about': [
        {'label': 'Employee no.', 'value': 'EMP0016'},
        {'label': 'Reports to', 'value': null},
      ],
      'address': null,
      'contacts': [
        {'role': 'Work', 'name': 'Deepa Nair', 'phone': '+91 9845118785', 'email': null, 'occupation': null},
      ],
      'attendance': {'since': '01 Apr 2026', 'working': 160, 'present': 157, 'absent': 1, 'leave': 2, 'late': 3, 'rate': 98.1},
      'leaveBalances': [
        {'name': 'Casual leave', 'available': 6},
        {'name': 'Sick leave', 'available': 4.5},
      ],
      'leave': [
        {'type': 'Casual leave', 'from': '02 Dec 2026', 'to': '03 Dec 2026', 'days': 2, 'reason': 'Family', 'status': 'pending', 'decisionNote': null},
      ],
      'classes': ['Grade 4 - A', 'Grade 5 - A'],
      'documents': [],
      'canSeePayroll': false,
      'record': [],
    };

Future<void> pumpPhone(WidgetTester tester, Widget home) async {
  tester.view.physicalSize = const Size(360 * 3, 760 * 3);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(MaterialApp(theme: srTheme(Brightness.light), home: home));
  await tester.pump();
}

Future<void> openTab(WidgetTester tester, String label) async {
  // The tab strip scrolls sideways; the test font draws every glyph a full
  // em wide, so later tabs start off-screen here even where a phone shows them.
  await tester.ensureVisible(find.text(label));
  await tester.pump();
  await tester.tap(find.text(label));
  await tester.pump();
}

void main() {
  group('student 360', () {
    testWidgets('the four questions are answered in words', (tester) async {
      await pumpPhone(
          tester, Student360Screen(id: 's1', name: 'Asha Rao', preloaded: Loaded360(overview: studentOverview())));

      expect(find.text('93.8%'), findsWidgets);
      expect(find.text('150 of 160 working days'), findsOneWidget);
      expect(find.text('₹14,800'), findsWidgets);
      expect(find.text('₹58,500 of ₹73,300 received'), findsOneWidget);
      expect(find.text('Required papers not collected'), findsOneWidget);
      expect(find.text('Nothing open'), findsOneWidget);
      // A fact the school does not hold says so, as the web card does.
      expect(find.text('Not on record'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('fees the login may not see read "Hidden", never ₹0', (tester) async {
      await pumpPhone(tester,
          Student360Screen(id: 's1', name: 'Asha Rao', preloaded: Loaded360(overview: studentOverview(fees: false))));

      expect(find.text('Hidden'), findsOneWidget);
      expect(find.text('You are not allowed to see fees.'), findsOneWidget);
      expect(find.text('₹0'), findsNothing);
    });

    testWidgets('the tabs open the file: documents, health, notes', (tester) async {
      await pumpPhone(
          tester, Student360Screen(id: 's1', name: 'Asha Rao', preloaded: Loaded360(overview: studentOverview())));

      await openTab(tester, 'Documents (3)');
      expect(find.text('Birth certificate'), findsOneWidget);
      expect(find.text('Pending'), findsOneWidget);
      expect(find.text('Collected'), findsOneWidget);

      await openTab(tester, 'Health');
      expect(find.text('Not asked'), findsOneWidget);
      expect(find.text('Sick-room visits and vaccinations need the Health permission.'), findsOneWidget);

      await openTab(tester, 'Notes (2)');
      expect(find.text('Met the father about reading.'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('the record hides empty fields until asked', (tester) async {
      await pumpPhone(
          tester, Student360Screen(id: 's1', name: 'Asha Rao', preloaded: Loaded360(overview: studentOverview())));

      await openTab(tester, 'Record');
      expect(find.text('FIRST NAME'), findsOneWidget);
      expect(find.text('MIDDLE NAME'), findsNothing);
      expect(find.text('1 more not filled in'), findsOneWidget);

      await tester.tap(find.byType(Switch));
      await tester.pump();
      expect(find.text('MIDDLE NAME'), findsOneWidget);
    }, skip: !appOnlyExtras);

    testWidgets('the record shows every field, as the web form does',
        (tester) async {
      await pumpPhone(
          tester, Student360Screen(id: 's1', name: 'Asha Rao', preloaded: Loaded360(overview: studentOverview())));

      await openTab(tester, 'Record');
      expect(find.text('FIRST NAME'), findsOneWidget);
      expect(find.text('MIDDLE NAME'), findsOneWidget);
      expect(find.byType(Switch), findsNothing);
    }, skip: appOnlyExtras);

    testWidgets('a server older than the app says so instead of failing', (tester) async {
      await pumpPhone(
        tester,
        Student360Screen(
          id: 's1',
          name: 'Asha Rao',
          preloaded: Loaded360(error: 'The school\'s server does not offer this yet.', serverMissing: true),
        ),
      );
      expect(find.textContaining('Showing the basic record'), findsOneWidget);
    });
  });

  group('staff 360', () {
    testWidgets('attendance, leave and classes, with payroll explained', (tester) async {
      await pumpPhone(
          tester, Staff360Screen(id: 't1', name: 'Deepa Nair', preloaded: Loaded360(overview: staffOverview())));

      expect(find.text('98.1%'), findsWidgets);
      expect(find.text('10.5'), findsOneWidget); // 6 + 4.5 days of leave left
      expect(find.text('1 request waiting'), findsOneWidget);
      expect(find.text('Grade 4 - A, Grade 5 - A'), findsOneWidget);
      expect(find.textContaining('Aadhaar is never shown on a phone'), findsOneWidget);
      expect(tester.takeException(), isNull);

      await openTab(tester, 'Leave (1)');
      expect(find.text('Pending'), findsOneWidget);
    }, skip: !appOnlyExtras);

    // The web's staff page is the record form and nothing else.
    testWidgets('a staff record opens on its record, with no dashboard',
        (tester) async {
      await pumpPhone(
          tester, Staff360Screen(id: 't1', name: 'Deepa Nair', preloaded: Loaded360(overview: staffOverview())));

      expect(tester.takeException(), isNull);
      expect(find.text('Dashboard'), findsNothing);
      expect(find.text('Leave (1)'), findsNothing);
      expect(find.text('98.1%'), findsNothing);
    }, skip: appOnlyExtras);
  });

  group('record form', () {
    RecordForm form() => RecordForm.fromJson({
          'canEdit': true,
          'readOnlyReason': null,
          'values': {'column:first_name': '', 'column:class_name': null, 'detail:father_mobile': '98450'},
          'groups': [
            {
              'key': 'core',
              'title': 'Basic details',
              'fields': [
                {'id': 'column:first_name', 'source': 'column', 'key': 'first_name', 'label': 'First name', 'type': 'text', 'required': true, 'wide': false},
                {
                  'id': 'column:class_name',
                  'source': 'column',
                  'key': 'class_name',
                  'label': 'Class',
                  'type': 'select',
                  'required': false,
                  'wide': false,
                  'options': [
                    {'label': 'Grade 4', 'value': 'Grade 4'},
                  ],
                },
              ],
            },
            {
              'key': 'parents',
              'title': 'Parents',
              'fields': [
                {'id': 'detail:father_mobile', 'source': 'detail', 'key': 'father_mobile', 'label': "Father's mobile", 'type': 'tel', 'required': false, 'wide': false},
              ],
            },
          ],
        });

    testWidgets('draws the school\'s groups and refuses an empty required field before sending', (tester) async {
      await pumpPhone(tester, RecordFormScreen(kind: RecordKind.student, preloaded: form()));
      await tester.pump();

      expect(find.text('BASIC DETAILS'), findsOneWidget);
      expect(find.text('PARENTS'), findsOneWidget);
      expect(find.text('First name *'), findsOneWidget);

      await tester.tap(find.text('Add'));
      await tester.pump();
      expect(find.text('First name is required.'), findsOneWidget);
      expect(find.text('Please fill in the fields marked below.'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('a read-only form says why and offers no save', (tester) async {
      final f = RecordForm.fromJson({
        'canEdit': false,
        'readOnlyReason': 'You can read this record but not change it.',
        'values': {},
        'groups': [],
      });
      await pumpPhone(tester, RecordFormScreen(kind: RecordKind.staff, id: 't1', preloaded: f));
      await tester.pump();
      expect(find.text('You can read this record but not change it.'), findsOneWidget);
      expect(find.text('Save changes'), findsNothing);
    });
  });

  group('the form model', () {
    test('a dependent list follows the fields it depends on', () {
      final field = RecordField.fromJson({
        'id': 'column:section',
        'source': 'column',
        'key': 'section',
        'label': 'Section',
        'type': 'select',
        'required': true,
        'wide': false,
        'dependsOn': ['column:academic_session_id', 'column:class_name'],
        'optionsBy': {
          'y1|Grade 4': [
            {'label': 'A', 'value': 'A'},
            {'label': 'B', 'value': 'B'},
          ],
        },
      });
      expect(field.choices({'column:academic_session_id': 'y1', 'column:class_name': 'Grade 4'}).map((o) => o.value),
          ['A', 'B']);
      expect(field.choices({'column:academic_session_id': 'y1', 'column:class_name': 'Grade 5'}), isEmpty);
    });

    test('a stored value the list no longer offers is kept, not blanked', () {
      final field = RecordField.fromJson({
        'id': 'column:gender',
        'source': 'column',
        'key': 'gender',
        'label': 'Gender',
        'type': 'select',
        'required': false,
        'wide': false,
        'options': [
          {'label': 'Male', 'value': 'Male'},
        ],
      });
      expect(field.choices({'column:gender': 'M'}).map((o) => o.value), ['Male', 'M']);
    });

    test('only what changed is sent', () {
      expect(
        RecordForm.changes(
          {'a': 'x', 'b': null, 'c': 1},
          {'a': 'x', 'b': '', 'c': '2'},
        ),
        {'c': '2'},
      );
    });
  });
}
