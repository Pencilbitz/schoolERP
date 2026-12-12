import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:schoolradar_mobile/exam_data.dart';

/// Who may key which mark — 0563's three rules, as the phone applies them.
///
/// These are not invented shapes. `exam_my_scope()` was run against the live
/// project on 2026-11-19 as `teacher@demo.school` (Ravi Kulkarni, DEMO01) and
/// returned 15 allocations and 4 class-teacher sections; as `admin@gmail.com`
/// on DEMO it returned none at all, because an administrator teaches nothing
/// and is whole-school by role. Both of those are fixtures below.
///
/// The database decides what LANDS — `exam_may_key()` is inside the entry
/// trigger and refuses a write whatever this file believes. What is tested
/// here is what gets OFFERED, which is the half that goes wrong quietly: a
/// picker listing forty classes so a teacher's own two are lost inside it, or
/// a board that takes forty keystrokes and then fails the save.

/// A subject teacher of two classes who is also class teacher of one section.
ExamScope _subjectTeacher() => ExamScope(
      staffId: 'staff-ravi',
      taughtAllocations: {'alloc-maths-6', 'alloc-maths-7'},
      taughtClasses: {'class-6', 'class-7'},
      classTeacherSections: {'sec-6b'},
      classTeacherClasses: {'class-6'},
      approvalMode: 'class_teacher',
      loaded: true,
    );

/// The office: whole-school by role, teaching nothing.
ExamScope _admin() => ExamScope(
      staffId: 'staff-head',
      wholeSchool: true,
      isAdmin: true,
      approvalMode: 'class_teacher',
      loaded: true,
    );

/// The exam cell — holds `exams:approve`, so whole-school, but is NOT an
/// administrator. The two were one flag on the web and that put a refused
/// Approve button on every row of the queue.
ExamScope _examCell() => ExamScope(
      staffId: 'staff-cell',
      wholeSchool: true,
      approvalMode: 'class_teacher',
      loaded: true,
    );

void main() {
  group('which classes a picker offers', () {
    test('a subject teacher is offered the classes they teach, and no others', () {
      final classes = _subjectTeacher().keyableClasses;
      expect(classes, isNotNull);
      expect(classes, containsAll(<String>['class-6', 'class-7']));
      expect(classes!.contains('class-9'), isFalse);
    });

    test('a class teacher keeps the class behind their section', () {
      final scope = ExamScope(
        classTeacherSections: {'sec-6b'},
        classTeacherClasses: {'class-6'},
        loaded: true,
      );
      expect(scope.keyableClasses, equals(<String>{'class-6'}));
    });

    test('whole-school means every class — null, not a list', () {
      // Null is load-bearing: the picker reads it as "do not filter". An empty
      // set would read as "no classes", which is how an administrator ends up
      // being told nobody mapped them.
      expect(_admin().keyableClasses, isNull);
      expect(_examCell().keyableClasses, isNull);
    });

    test('a login with no timetable and no grant is offered nothing', () {
      expect(ExamScope.empty.keyableClasses, isEmpty);
      expect(ExamScope.empty.mappedClassCount, 0);
    });

    test('the mapped count is what tells a missing grant from a missing mapping', () {
      // A teacher with allocations but an empty class list has a PERMISSION
      // problem; one with neither has a timetable problem. The two get
      // different sentences on screen and this is the number that chooses.
      expect(_subjectTeacher().mappedClassCount, 2);
      expect(_admin().mappedClassCount, 0);
    });
  });

  group('whether one subject may be keyed', () {
    test('an allocation the timetable gives you is yours', () {
      expect(_subjectTeacher().mayKey('alloc-maths-6', 'class-6', 'sec-6a'), isTrue);
    });

    test("another teacher's allocation in a class you do not hold is not", () {
      expect(_subjectTeacher().mayKey('alloc-eng-9', 'class-9', 'sec-9a'), isFalse);
    });

    test('a class teacher holds every subject of their OWN section', () {
      // Not the allocation — the section. This is what keeps the whole sheet
      // in front of a class teacher who teaches only one of its subjects.
      expect(_subjectTeacher().mayKey('alloc-eng-6', 'class-6', 'sec-6b'), isTrue);
    });

    test('and holds it in that section only, not in the class next door', () {
      expect(_subjectTeacher().mayKey('alloc-eng-6', 'class-6', 'sec-6a'), isFalse);
    });

    test('a whole-class roll needs only one of that class’s sections', () {
      // A null section is an allocation made for the class rather than a
      // section; the trigger then narrows the save child by child.
      expect(_subjectTeacher().mayKey('alloc-eng-6', 'class-6', null), isTrue);
      expect(_subjectTeacher().mayKey('alloc-eng-9', 'class-9', null), isFalse);
    });

    test('a subject mapped to no allocation at all is the office’s alone', () {
      // A broken import can produce one. There is nothing to check it against,
      // and guessing in the permissive direction is how the web module got
      // into trouble in the first place.
      expect(_subjectTeacher().mayKey(null, 'class-6', 'sec-6a'), isFalse);
      expect(_admin().mayKey(null, 'class-6', 'sec-6a'), isTrue);
    });

    test('whole-school keys anything, including a class nobody mapped', () {
      expect(_admin().mayKey('alloc-eng-9', 'class-9', 'sec-9a'), isTrue);
      expect(_examCell().mayKey('alloc-eng-9', 'class-9', 'sec-9a'), isTrue);
    });
  });

  group('who signs the marks off', () {
    test('no signing step exists under `none` — not even for an administrator', () {
      final scope = ExamScope(wholeSchool: true, isAdmin: true, loaded: true);
      expect(scope.approvalOn, isFalse);
      expect(scope.maySign('user-head', 'sec-6b'), isFalse);
    });

    test('`named_staff` is the named list and nobody else', () {
      final scope = ExamScope(
        approvalMode: 'named_staff',
        approverIds: ['user-head'],
        wholeSchool: true,
        isAdmin: true,
        loaded: true,
      );
      expect(scope.maySign('user-head', 'sec-6b'), isTrue);
      // An administrator who is not on the list does not sign. Being able to
      // administer the setting is not the same as being an approver in it.
      expect(scope.maySign('user-ravi', 'sec-6b'), isFalse);
    });

    test('`class_teacher` means your own section', () {
      final scope = _subjectTeacher();
      expect(scope.maySign('user-ravi', 'sec-6b'), isTrue);
      expect(scope.maySign('user-ravi', 'sec-6a'), isFalse);
    });

    test('an administrator overrides it; a whole-school keyer does not', () {
      // Somebody has to be able to free a batch whose class teacher has left.
      expect(_admin().maySign('user-head', 'sec-9a'), isTrue);
      // The exam cell holds the grant, and holding the grant is exactly what
      // put three refused buttons on every subject.
      expect(_examCell().maySign('user-cell', 'sec-9a'), isFalse);
    });
  });

  group('a cell', () {
    test('a blank box with no flag has not been keyed', () {
      expect(MarkCell().keyed, isFalse);
      expect(MarkCell(marks: 0).keyed, isTrue, reason: 'nought is a mark');
      expect(MarkCell(presence: 'absent').keyed, isTrue);
      expect(MarkCell(grade: 'A1').keyed, isTrue);
    });

    test('a copy is independent, which is what makes a draft a draft', () {
      final read = MarkCell(marks: 12);
      final draft = read.copy()..marks = 14;
      expect(read.marks, 12);
      expect(draft.same(read), isFalse);
    });

    test('absent and malpractice score nothing but stay in the total', () {
      // 0197's rule, mirrored — the phone's live total and the results
      // engine's must not be able to disagree.
      expect(examPresenceScoresZero('absent'), isTrue);
      expect(examPresenceScoresZero('malpractice'), isTrue);
      expect(examPresenceScoresZero('exempt'), isFalse);
      expect(examPresenceScoresZero('medical'), isFalse);
      expect(examPresenceScoresZero('not_applicable'), isFalse);
      expect(examPresenceScoresZero('present'), isFalse);
    });

    test('every status has a code, and present is the absence of one', () {
      for (final p in examPresences) {
        expect(examPresenceLabels[p], isNotNull, reason: '$p has no label');
        expect(examPresenceCodes[p], isNotNull, reason: '$p has no code');
      }
      expect(examPresenceCodes['present'], isEmpty);
      expect(examPresenceCodes['absent'], 'AB');
    });
  });

  group('a subject option', () {
    test('the id is read back out of the value either way round', () {
      const mapped = SubjectOpt(
        value: 'map:1f2e3d4c',
        subjectName: 'Mathematics',
        kind: 'mapped',
        keyable: true,
        columns: 3,
      );
      const legacy = SubjectOpt(
        value: 'cs:9a8b7c6d',
        subjectName: 'Sanskrit',
        kind: 'legacy',
        keyable: true,
        columns: 1,
        maxMarks: 50,
      );
      expect(mapped.id, '1f2e3d4c');
      expect(mapped.mapped, isTrue);
      expect(legacy.id, '9a8b7c6d');
      expect(legacy.mapped, isFalse);
    });
  });

  group('a column', () {
    test('marks and marks_and_grade take a number; grade and rating do not', () {
      const numeric = MarkColumn(id: 'a', name: 'Written', path: 'Written', maxMarks: 20);
      const both = MarkColumn(
        id: 'b',
        name: 'Oral',
        path: 'Oral',
        maxMarks: 10,
        entryMode: 'marks_and_grade',
      );
      const graded = MarkColumn(
        id: 'c',
        name: 'Conduct',
        path: 'Conduct',
        maxMarks: 0,
        entryMode: 'grade',
        grades: ['A', 'B', 'C'],
      );
      expect(numeric.numeric, isTrue);
      expect(both.numeric, isTrue);
      expect(graded.numeric, isFalse);
      expect(graded.grades, hasLength(3));
    });

    test('the whole paper is one synthetic column', () {
      const paper = MarkColumn(id: 'paper', name: 'Sanskrit', path: 'Sanskrit', maxMarks: 50);
      expect(paper.isPaper, isTrue);
      expect(paper.numeric, isTrue);
    });
  });

  group('a board', () {
    SubjectBoard board({required String batchStatus}) => SubjectBoard(
          option: const SubjectOpt(
            value: 'map:m1',
            subjectName: 'Mathematics',
            kind: 'mapped',
            keyable: true,
            columns: 2,
          ),
          columns: const [
            MarkColumn(id: 'w', name: 'Written', path: 'Written', maxMarks: 20),
            MarkColumn(id: 'o', name: 'Oral', path: 'Oral', maxMarks: 10),
          ],
          roll: const [
            RollRow(studentId: 's1', name: 'Asha Menon', rollNo: 1),
            RollRow(studentId: 's2', name: 'Bhavna Rao', rollNo: 2),
            RollRow(studentId: 's3', name: 'Chetan Iyer', rollNo: 3),
          ],
          cells: {
            's1': {'w': MarkCell(marks: 18), 'o': MarkCell(marks: 8)},
            // Half a row: Bhavna's Oral has not been keyed, so she is not done.
            's2': {'w': MarkCell(marks: 15)},
          },
          keyable: true,
          batchStatus: batchStatus,
        );

    test('a row counts as keyed only when every column has something', () {
      expect(board(batchStatus: 'draft').keyedRows, 1);
    });

    test('a missing cell reads as blank rather than throwing', () {
      final b = board(batchStatus: 'draft');
      expect(b.cell('s3', 'w').keyed, isFalse);
      expect(b.cell('nobody', 'w').marks, isNull);
    });

    test('approved and locked are the two states that refuse a write', () {
      expect(board(batchStatus: 'approved').batchClosed, isTrue);
      expect(board(batchStatus: 'locked').batchClosed, isTrue);
      expect(board(batchStatus: 'draft').batchClosed, isFalse);
      expect(board(batchStatus: 'submitted').batchClosed, isFalse);
      expect(board(batchStatus: 'sent_back').batchClosed, isFalse);
    });
  });

  group('an assessment', () {
    test('its stage is said in words, the same words the web says', () {
      // `locked` is deliberately itself — it is already the English word. The
      // two that are not get translated, and a status this app has never heard
      // of falls through as itself rather than as a blank.
      const said = {
        'draft': 'not open yet',
        'open': 'open for marks',
        'locked': 'locked',
        'published': 'results final',
      };
      for (final entry in said.entries) {
        final exam = AssessmentOpt(id: 'e', name: 'Half Yearly', status: entry.key);
        expect(exam.stageWord, entry.value);
        expect(exam.stageHint, isNotEmpty);
      }
      expect(
        const AssessmentOpt(id: 'e', name: 'HY', status: 'something_new').stageWord,
        'something_new',
      );
    });

    test('open, and the two that freeze the marks', () {
      expect(const AssessmentOpt(id: 'e', name: 'HY', status: 'open').open, isTrue);
      expect(const AssessmentOpt(id: 'e', name: 'HY', status: 'locked').closed, isTrue);
      expect(const AssessmentOpt(id: 'e', name: 'HY', status: 'published').closed, isTrue);
      expect(const AssessmentOpt(id: 'e', name: 'HY', status: 'draft').closed, isFalse);
    });
  });

  group('a remark voice', () {
    test("only the subject teacher's voice needs a subject", () {
      expect(const RemarkVoice(key: 'subject_teacher', label: 'x').needsSubject, isTrue);
      expect(const RemarkVoice(key: 'class_teacher', label: 'x').needsSubject, isFalse);
      expect(const RemarkVoice(key: 'principal', label: 'x').needsSubject, isFalse);
      expect(
        const RemarkVoice(key: 'thingsilike', label: 'x', builtIn: false).needsSubject,
        isFalse,
      );
    });

    test('the three built-in voices all have a label to print', () {
      for (final key in examRemarkTypes) {
        expect(examRemarkTypeLabels[key], isNotNull, reason: '$key has no label');
      }
    });
  });

  group('a remark that is a picture', () {
    const field = RemarkVoice(
      key: 'imagesample',
      label: 'image of student',
      isImage: true,
      builtIn: false,
    );

    test('it is filed in the same bucket as the child’s own documents', () {
      // Not a bucket of its own: a school clearing out a leaver's record
      // should not have a second place to remember.
      expect(remarkImageBucket, 'student-docs');
    });

    test('a built-in voice cannot take a picture', () async {
      // The guard that stands in for the web's `saveRemarkImage`, which
      // refuses this on the server. `exam_save_remark` does NOT type-check the
      // field — verified against the live project on 2026-11-20 — so if this
      // check does not hold, a card prints the address of a JPEG where it
      // expects a sentence.
      for (final key in examRemarkTypes) {
        final result = await ExamEntry.uploadRemarkImage(
          examId: 'e1',
          studentId: 's1',
          voice: RemarkVoice(key: key, label: examRemarkTypeLabels[key]!),
          bytes: Uint8List.fromList(const [1, 2, 3]),
        );
        expect(result.error, isNotNull, reason: '$key was allowed a picture');
        expect(result.error, contains('own commentary fields'));
        expect(result.path, isNull);
      }
    });

    test('a school field that holds words cannot either', () async {
      // `builtIn: false` but keyed as one of the three — the shape a bad
      // caller would have to construct. Caught by key, not just by the flag.
      final result = await ExamEntry.uploadRemarkImage(
        examId: 'e1',
        studentId: 's1',
        voice: const RemarkVoice(key: 'principal', label: 'Principal', builtIn: false),
        bytes: Uint8List.fromList(const [1, 2, 3]),
      );
      expect(result.error, contains('own commentary fields'));
    });

    test('an empty picture is refused before anything is uploaded', () async {
      final result = await ExamEntry.uploadRemarkImage(
        examId: 'e1',
        studentId: 's1',
        voice: field,
        bytes: Uint8List(0),
      );
      expect(result.error, contains('empty'));
      expect(result.path, isNull);
    });

    test('an oversized picture is refused, and says how big it was', () async {
      final result = await ExamEntry.uploadRemarkImage(
        examId: 'e1',
        studentId: 's1',
        voice: field,
        bytes: Uint8List(remarkImageMaxBytes + 1),
      );
      expect(result.error, contains('MB'));
      expect(result.error, contains('too large'));
      expect(result.path, isNull);
    });

    test('a picture inside the cap gets past the pure checks', () async {
      // It then fails on the absent database, which is the NEXT guard — the
      // point is that the three above did not stop it.
      final result = await ExamEntry.uploadRemarkImage(
        examId: 'e1',
        studentId: 's1',
        voice: field,
        bytes: Uint8List(64 * 1024),
      );
      expect(result.error, isNotNull);
      expect(result.error, isNot(contains('commentary fields')));
      expect(result.error, isNot(contains('too large')));
    });

    test('a row carries the path, and a link that is never saved', () {
      // `text` is the stored address — what the card substitutes into an
      // `<img src>`. `url` is a signed link minted per read, good for an hour,
      // and must never be what gets written back.
      final row = RemarkEntryRow(
        studentId: 's1',
        name: 'Asha Menon',
        text: 'school-1/s1/commentary-imagesample-123.jpg',
        version: 2,
      );
      expect(row.url, isNull, reason: 'a link is minted on read, not stored');
      row.url = 'https://example.test/signed?token=x';
      expect(row.text, startsWith('school-1/'));
    });
  });

  group('a number on screen', () {
    test('a whole mark loses its pointless decimal', () {
      expect(ExamEntry.tidy(20), '20');
      expect(ExamEntry.tidy(20.0), '20');
      expect(ExamEntry.tidy(17.5), '17.5');
      expect(ExamEntry.tidy(0), '0');
    });
  });
}
