/// Mark entry and remarks, as the database actually holds them.
///
/// ── Why this file exists ──────────────────────────────────────────────────
/// The phone's examination screen was a fixture: eight hard-coded pupils, a
/// `const marksOutOf = 50`, and a header that read "Unit Test 2 · Maths · V A"
/// in every school in the estate. A teacher could key all eight, press Submit,
/// and be told "Sent for review" — and nothing had been written anywhere.
///
/// Everything below is the web's own answer to the same questions, asked with
/// the same hands. The web runs `createClient()` as the signed-in user and is
/// subject to RLS; this client carries the same person's JWT, so the reads and
/// the writes are the same statements. Three things make that safe rather than
/// merely convenient:
///
///   • `exam_my_scope()` (0564) answers "what do I teach" for the CALLER and
///     takes no argument, so it cannot be asked about anybody else;
///   • 0565 opened the roll and the timetable to a login holding `exams`, and
///     narrowed `students` to the classes that login may key;
///   • 0563's `exam_may_key()` and 0571's `exam_may_remark()` refuse the write
///     whatever this file believes.
///
/// So the rules here decide what is OFFERED. The database decides what lands —
/// the same division of labour `features/exams/entry-scope.ts` sets out on the
/// web, and the reason the two cannot drift.
///
/// ── The one deliberate difference from the web ────────────────────────────
/// `/exams/marks` opens up to eight subjects at once as tabs, each holding its
/// own draft. A 390px screen cannot hold eight grids, and a teacher on a phone
/// is keying the pile in front of them one subject at a time. So this loads one
/// subject, and the screen keys one COLUMN of it at a time.
library;

import 'dart:math' show Random;
import 'dart:typed_data' show Uint8List;

import 'package:flutter/foundation.dart' show debugPrint;
import 'package:supabase_flutter/supabase_flutter.dart';

import 'app_state.dart';

/* -------------------------------------------------------------------------- */
/* Small readers, because PostgREST numerics arrive in three shapes           */
/* -------------------------------------------------------------------------- */

double? _num(Object? v) {
  if (v == null) return null;
  if (v is num) return v.toDouble();
  return double.tryParse(v.toString());
}

double _numOr(Object? v, double fallback) => _num(v) ?? fallback;

String _str(Object? v) => (v ?? '').toString();

String? _strOrNull(Object? v) {
  final s = (v ?? '').toString();
  return s.isEmpty ? null : s;
}

int? _int(Object? v) {
  if (v is int) return v;
  if (v is num) return v.toInt();
  return int.tryParse((v ?? '').toString());
}

/// `in.(…)` has a URL to fit into and PostgREST caps an unranged select at a
/// thousand rows, so the reads that multiply — a child per activity, a child
/// per remark version — walk the roll in slices. The cost of getting this
/// wrong is not a slow screen: a row that does not come back is a BLANK BOX
/// beside a child whose mark is already saved, which a teacher reads as "not
/// keyed yet" and keys again.
Iterable<List<T>> _slices<T>(List<T> all, int size) sync* {
  for (var i = 0; i < all.length; i += size) {
    yield all.sublist(i, i + size > all.length ? all.length : i + size);
  }
}

/* -------------------------------------------------------------------------- */
/* What this person may key, and who signs it off — 0563, mirrored            */
/* -------------------------------------------------------------------------- */

class ExamScope {
  ExamScope({
    this.staffId,
    this.wholeSchool = false,
    this.isAdmin = false,
    Set<String>? taughtAllocations,
    Set<String>? classTeacherSections,
    Set<String>? classTeacherClasses,
    Set<String>? taughtClasses,
    this.approvalMode = 'none',
    this.approverIds = const [],
    this.loaded = false,
  })  : taughtAllocations = taughtAllocations ?? <String>{},
        classTeacherSections = classTeacherSections ?? <String>{},
        classTeacherClasses = classTeacherClasses ?? <String>{},
        taughtClasses = taughtClasses ?? <String>{};

  /// Null for a login with no staff record — an administrator, usually.
  final String? staffId;

  /// True for an administrator, and for the exam cell holding `exams:approve`.
  final bool wholeSchool;

  /// An administrator specifically — NOT merely somebody who keys every class.
  /// The two were one flag on the web and that put a refused Approve button on
  /// every row for an exam-cell member under `class_teacher` routing.
  final bool isAdmin;

  /// `class_subjects` ids this person teaches.
  final Set<String> taughtAllocations;

  /// `sections` ids this person is class teacher (or assistant) of.
  final Set<String> classTeacherSections;

  /// The classes behind those sections, for the class picker.
  final Set<String> classTeacherClasses;

  /// Classes behind `taughtAllocations`, likewise.
  final Set<String> taughtClasses;

  /// `none` · `named_staff` · `class_teacher` — the school's approval policy.
  final String approvalMode;
  final List<String> approverIds;

  /// False until `loadScope()` has answered, so a screen can tell "nothing
  /// yet" from "nothing at all".
  final bool loaded;

  static final empty = ExamScope();

  bool get approvalOn => approvalMode != 'none';

  /// The same three rules as `exam_may_key`, in the same order. A subject
  /// mapped to no allocation at all — which a broken import can produce — is
  /// keyable only by the whole-school group: there is nothing to check it
  /// against, and guessing permissively is how the web module got into trouble.
  bool mayKey(String? allocationId, String classId, String? sectionId) {
    if (wholeSchool) return true;
    if (allocationId != null && taughtAllocations.contains(allocationId)) return true;
    if (sectionId != null) return classTeacherSections.contains(sectionId);
    // A whole-class roll: holding any one of that class's sections is enough
    // to be offered it, and the trigger then narrows the save child by child.
    return classTeacherClasses.contains(classId);
  }

  /// The mirror of `exam_may_approve()` — what decides whether Submit is drawn.
  bool maySign(String userId, String? sectionId) {
    switch (approvalMode) {
      case 'none':
        // No signing step exists, so nobody signs — including an administrator.
        return false;
      case 'named_staff':
        return approverIds.contains(userId);
      case 'class_teacher':
        // An administrator keeps the override, because somebody has to be able
        // to free a batch whose class teacher has left.
        if (isAdmin) return true;
        if (sectionId == null) return classTeacherSections.isNotEmpty;
        return classTeacherSections.contains(sectionId);
      default:
        return false;
    }
  }

  /// The classes the class picker should offer. Null means "every class".
  Set<String>? get keyableClasses =>
      wholeSchool ? null : {...taughtClasses, ...classTeacherClasses};

  /// How many classes the TIMETABLE says are theirs — the number that tells
  /// "nobody mapped you" apart from "your role cannot read the class list".
  int get mappedClassCount => {...taughtClasses, ...classTeacherClasses}.length;
}

/* -------------------------------------------------------------------------- */
/* The pickers                                                                */
/* -------------------------------------------------------------------------- */

class ExamOpt {
  const ExamOpt(this.id, this.name);
  final String id;
  final String name;
}

class SectionOpt {
  const SectionOpt(this.id, this.name);
  final String id;
  final String name;
}

class AssessmentOpt {
  const AssessmentOpt({
    required this.id,
    required this.name,
    required this.status,
    this.termId,
    this.remarkTypes = const [],
  });

  final String id;
  final String name;

  /// `draft` · `open` · `locked` · `published`.
  final String status;
  final String? termId;

  /// Which voices this assessment collects (0323). The database refuses a
  /// remark for one it did not ask for, so offering all three would be a tab
  /// that always fails on save.
  final List<String> remarkTypes;

  bool get open => status == 'open';
  bool get closed => status == 'locked' || status == 'published';

  /// The stage, said the way the web's workflow bar says it.
  String get stageWord => switch (status) {
        'draft' => 'not open yet',
        'open' => 'open for marks',
        'locked' => 'locked',
        'published' => 'results final',
        _ => status,
      };

  String get stageHint => switch (status) {
        'draft' => 'Not opened for marks yet — nothing can be keyed',
        'locked' => 'Entry is locked — marks can be read, not changed',
        'published' => 'Results are final — marks are frozen',
        _ => 'Open for marks',
      };
}

/// A subject one assessment can be keyed against for one class.
class SubjectOpt {
  const SubjectOpt({
    required this.value,
    required this.subjectName,
    required this.kind,
    required this.keyable,
    required this.columns,
    this.fixedSectionId,
    this.maxMarks = 0,
    this.passMarks,
  });

  /// `map:<subjectMapId>` or `cs:<classSubjectId>` — the same value the web's
  /// board puts in the URL, so a link and a tap mean the same subject.
  final String value;
  final String subjectName;

  /// `mapped` — keyed activity by activity and totalled by the engine.
  /// `legacy` — one whole paper against its timetable allocation, which is how
  /// every exam in this product worked before activities existed.
  final String kind;

  /// Set when the allocation belongs to one section rather than the class.
  final String? fixedSectionId;

  /// How many columns the assessment has set up for it.
  final int columns;

  /// 0563 — whether THIS person may key it.
  final bool keyable;

  /// Legacy subjects only: what the one paper is out of.
  final double maxMarks;
  final double? passMarks;

  bool get mapped => kind == 'mapped';

  /// The id inside the value — the mapping's, or the allocation's.
  String get id => value.substring(value.indexOf(':') + 1);
}

/* -------------------------------------------------------------------------- */
/* One subject's board                                                        */
/* -------------------------------------------------------------------------- */

/// A column a mark may be keyed against.
///
/// A legacy whole-paper subject is given ONE synthetic column (`id == paper`)
/// so the roll is drawn by a single code path. What differs is the SAVE: a
/// mapped column writes `exam_activity_marks`, the paper writes `exam_marks`.
class MarkColumn {
  const MarkColumn({
    required this.id,
    required this.name,
    required this.path,
    required this.maxMarks,
    this.entryMode = 'marks',
    this.grades = const [],
  });

  final String id;
  final String name;

  /// "Theory · Paper 1" — a leaf's name alone is ambiguous once papers repeat.
  final String path;
  final double maxMarks;

  /// `marks` · `grade` · `marks_and_grade` · `rating` (0192).
  final String entryMode;

  /// The grades this column accepts, in the scale's own order — empty on a
  /// numeric one. Resolved activity → subject → school, the order
  /// `exam_scale_for_activity()` enforces, so the chips a teacher taps and the
  /// grade the trigger accepts are the same set.
  final List<String> grades;

  bool get numeric => entryMode == 'marks' || entryMode == 'marks_and_grade';
  bool get isPaper => id == 'paper';
}

/// One child on the roll.
class RollRow {
  const RollRow({
    required this.studentId,
    required this.name,
    this.rollNo,
    this.admissionNo,
  });

  final String studentId;
  final String name;
  final int? rollNo;
  final String? admissionNo;

  String get initials => AppState.initialsOf(name);
}

/// The six statuses a cell can carry instead of a number — 0201, and the same
/// six the web grid offers. `present` is the absence of a flag.
const examPresences = [
  'present',
  'absent',
  'exempt',
  'medical',
  'malpractice',
  'not_applicable',
];

const examPresenceLabels = {
  'present': 'Present',
  'absent': 'Absent',
  'exempt': 'Exempt',
  'medical': 'Medical',
  'malpractice': 'Malpractice',
  'not_applicable': 'Not applicable',
};

/// What a cell shows instead of a number.
const examPresenceCodes = {
  'present': '',
  'absent': 'AB',
  'exempt': 'EX',
  'medical': 'MC',
  'malpractice': 'MP',
  'not_applicable': 'NA',
};

/// Whether the component still counts in the total.
///
/// A deliberate mirror of `exam_presence_scores_zero()` (0197), not a reading
/// of it: this screen shows a live subject total, and the only way a teacher
/// would see the engine disagree with the phone is if the two rules were
/// written down separately. `absent` and `malpractice` score nothing and stay
/// in; everything else comes out of the denominator on both sides.
bool examPresenceScoresZero(String presence) =>
    presence == 'absent' || presence == 'malpractice';

/// One cell, as it stands on screen.
class MarkCell {
  MarkCell({this.marks, this.presence = 'present', this.grade});

  double? marks;

  /// `present` · `absent` · `exempt` · `medical` · `malpractice` ·
  /// `not_applicable` — 0201's statuses, of which the phone offers two.
  String presence;
  String? grade;

  MarkCell copy() => MarkCell(marks: marks, presence: presence, grade: grade);

  /// Has anything been keyed here? A blank box with no flag is "not keyed
  /// yet", and saving it REMOVES whatever was there rather than storing a
  /// nought — the distinction 0071 drew for subject marks, one level down.
  bool get keyed =>
      presence != 'present' || marks != null || (grade ?? '').isNotEmpty;

  bool same(MarkCell other) =>
      marks == other.marks &&
      presence == other.presence &&
      (grade ?? '') == (other.grade ?? '');
}

/// One node of 0194's component tree — the parents included.
///
/// `SubjectBoard.columns` is the LEAVES alone, because those are the only
/// things a mark may be keyed against. The subject TOTAL needs the whole tree:
/// a conversion is applied at every level on the way up, and a component the
/// school took out of the calculation has to be left out at the level it hangs
/// from. The same split the web keeps between `MarkContext.activities` and
/// `MarkContext.nodes` (`features/exams/marks-write.ts`).
class MarkNode {
  const MarkNode({
    required this.id,
    this.parentId,
    this.serialNo = 0,
    this.maxMarks = 0,
    this.convertsTo,
    this.calcIncluded = true,
  });

  final String id;
  final String? parentId;

  /// `a3` in a school's custom formula is the component whose serial is 3.
  final int serialNo;
  final double maxMarks;

  /// What this component is SCALED to before it is added up — twenty marks of
  /// orals carried into the subject as ten. Null means it counts as it stands.
  final double? convertsTo;

  /// Whether it counts towards the subject at all.
  final bool calcIncluded;
}

/// One node's contribution: its converted score, what it is worth, whether
/// anything was keyed under it, and whether everything under it scored nothing.
typedef _NodeScore = ({double? value, double weight, bool keyed, bool allAbsent});

double _round2(double value) => (value * 100).roundToDouble() / 100;

class SubjectBoard {
  SubjectBoard({
    required this.option,
    required this.columns,
    required this.roll,
    required this.cells,
    required this.keyable,
    required this.batchStatus,
    this.reviewNote,
    this.sectionId,
    this.mapId,
    this.classSubjectId,
    this.schoolId,
    this.classId,
    this.examId,
    this.nodes = const [],
    this.calcMethod = 'sum',
    this.bestOfN,
    this.customFormula,
    this.customOutOf,
  });

  final SubjectOpt option;
  final List<MarkColumn> columns;
  final List<RollRow> roll;

  /// Every component under the subject, parents included — empty on a
  /// whole-paper subject, which has none.
  final List<MarkNode> nodes;

  /// `sum` · `weighted_average` · `best_of` · `custom` (0104), and the two
  /// answers the last two need.
  final String calcMethod;
  final int? bestOfN;
  final String? customFormula;
  final double? customOutOf;

  /// studentId → columnId → cell. What was READ, kept beside the draft so a
  /// save can tell a corrected mark from one that was never touched.
  final Map<String, Map<String, MarkCell>> cells;

  final bool keyable;

  /// `draft` · `submitted` · `sent_back` · `approved` · `locked`.
  final String batchStatus;
  final String? reviewNote;

  final String? sectionId;
  final String? mapId;
  final String? classSubjectId;
  final String? schoolId;
  final String? classId;
  final String? examId;

  /// A batch nobody may key into any more — the two states 0105's trigger
  /// refuses a write against.
  bool get batchClosed => batchStatus == 'approved' || batchStatus == 'locked';

  MarkCell cell(String studentId, String columnId) =>
      cells[studentId]?[columnId] ?? MarkCell();

  /// How many children have something against EVERY column that exists —
  /// i.e. how many rows are finished.
  ///
  /// Not the web's "keyed". `marks-entry.ts` counts a roll as keyed when ANY
  /// activity has something against it, which is what the tab chip over there
  /// shows; see [startedRows], which is the figure a screen should put under
  /// the word "keyed" if the two surfaces are to agree. This stricter count is
  /// what the phone's Submit is gated on, and that gate is the only thing it is
  /// for.
  int get keyedRows => roll
      .where((r) => columns.every((col) => cell(r.studentId, col.id).keyed))
      .length;

  /// How many children have something against at least one column.
  ///
  /// The web's definition of keyed, transcribed: `grid.rows.filter(row =>
  /// grid.activities.some(...))` (src/features/exams/marks-entry.ts). Mid-way
  /// through a three-column subject the browser tab read "40 of 40 keyed" and
  /// the phone read "0 of 40" off [keyedRows] for the same server state, so
  /// the two surfaces disagreed about whether a sheet had been started.
  int get startedRows => roll
      .where((r) => columns.any((col) => cell(r.studentId, col.id).keyed))
      .length;

  /// The subject total for one child, worked out the way the engine works it.
  ///
  /// `cellOf` answers for one column as it stands ON SCREEN — the draft where
  /// a box has been touched, what was read otherwise — because the figure has
  /// to follow the keystrokes. That is also why this is arithmetic here rather
  /// than a round trip: nothing has been saved yet.
  ///
  /// ── What it used to do, and why that was wrong ───────────────────────────
  /// The row under a child's name used to read `sum(marks) / sum(max_marks)`
  /// over the leaves, which quietly ignored three things the school had
  /// already set up:
  ///
  ///   • `converts_to` — twenty marks of orals carried into the subject as
  ///     ten. Unconverted, the sheet read 46/70 where the card printed 36/60.
  ///   • `calc_included` — a component the school deliberately took out of
  ///     the calculation was still counted, in both halves of the fraction.
  ///   • `calc_method` — `weighted_average` is a percentage out of 100 and
  ///     `best_of` keeps only the best N. Both fell through to the sum, so
  ///     "best two of three unit tests" showed the total of all three.
  ///
  /// This is `totalFor` from `features/exams/activity-marks-grid.tsx`,
  /// component for component. Deliberately a SECOND implementation of
  /// `exam_activity_score()` / `exam_recalc_subject` rather than a reading of
  /// their answer: this row is the one place a teacher would see the phone and
  /// the report card disagree, which is the whole reason it is drawn.
  ///
  /// `custom` is the one method not computed. 0194 hands the school's own
  /// formula to `exam_eval_formula`; the phone has no evaluator for it, so the
  /// row prints NOTHING rather than a figure the card would contradict.
  ({double obtained, double outOf})? totalFor(
    MarkCell Function(String activityId) cellOf,
  ) {
    if (calcMethod == 'custom') return null;

    /*
      A whole paper has no components at all, so the synthetic `paper` column
      IS the single node: counted as it stands, no conversion, always in.
      Written as a tree of one rather than as a second code path, so the
      presence rules below are applied to it by the same lines.
    */
    final tree = nodes.isNotEmpty
        ? nodes
        : [for (final col in columns) MarkNode(id: col.id, maxMarks: col.maxMarks)];

    final kidsOf = <String, List<MarkNode>>{};
    for (final node in tree) {
      final parent = node.parentId;
      if (parent != null) (kidsOf[parent] ??= []).add(node);
    }

    final scored = [
      for (final node in tree)
        if (node.parentId == null && node.calcIncluded) _score(node, kidsOf, cellOf),
    ].where((s) => s.keyed).toList();

    /*
      Best of N — ranked by the CONVERTED score, which is what
      `exam_recalc_subject` ranks by, and the denominator is the N kept rather
      than all of them, or "best 2 of 3" would be marked out of three papers.
    */
    final counting = calcMethod == 'best_of' && (bestOfN ?? 0) > 0
        ? ([...scored]..sort((a, b) => (b.value ?? 0).compareTo(a.value ?? 0)))
            .take(bestOfN!)
            .toList()
        : scored;

    var obtained = 0.0;
    var outOf = 0.0;
    for (final s in counting) {
      obtained += s.value ?? 0;
      outOf += s.weight;
    }
    if (outOf <= 0) return null;
    if (calcMethod == 'weighted_average') {
      return (obtained: _round2(obtained * 100 / outOf), outOf: 100);
    }
    return (obtained: _round2(obtained), outOf: _round2(outOf));
  }

  /// One node's score, through however many levels it has — conversion applied
  /// at each of them, which is what 0194's own recursion does.
  _NodeScore _score(
    MarkNode node,
    Map<String, List<MarkNode>> kidsOf,
    MarkCell Function(String activityId) cellOf,
  ) {
    final kids = [
      for (final kid in kidsOf[node.id] ?? const <MarkNode>[])
        if (kid.calcIncluded) kid,
    ];

    if (kids.isEmpty) {
      final weight = node.convertsTo ?? node.maxMarks;
      final column = columns.where((col) => col.id == node.id).firstOrNull;

      /*
        No column means no box, so there is nothing to count: either this is a
        graded component — 0192 keeps those out of the total by CHECK, so they
        are kept out here too — or it is a parent whose every child the school
        excluded, which has no mark of its own.

        A component out of nothing is also refused rather than divided by: the
        conversion below would be an infinity on a teacher's screen.
      */
      if (column == null || !column.numeric || node.maxMarks <= 0) {
        return (value: null, weight: weight, keyed: false, allAbsent: false);
      }

      final cell = cellOf(node.id);
      // 0197: absent and malpractice score nothing and STAY in the
      // denominator; exempt, medical and not-applicable come out of it
      // altogether, which is what "not keyed" means here.
      if (cell.presence != 'present' && !examPresenceScoresZero(cell.presence)) {
        return (value: null, weight: weight, keyed: false, allAbsent: false);
      }
      if (examPresenceScoresZero(cell.presence)) {
        return (value: 0, weight: weight, keyed: true, allAbsent: true);
      }
      if (cell.marks == null) {
        return (value: null, weight: weight, keyed: false, allAbsent: false);
      }
      return (
        value: cell.marks! * weight / node.maxMarks,
        weight: weight,
        keyed: true,
        allAbsent: false,
      );
    }

    var value = 0.0;
    var weight = 0.0;
    var counted = 0;
    var absent = 0;
    for (final kid in kids) {
      final score = _score(kid, kidsOf, cellOf);
      if (!score.keyed) continue;
      value += score.value ?? 0;
      weight += score.weight;
      counted++;
      if (score.allAbsent) absent++;
    }

    if (counted == 0 || weight <= 0) {
      return (
        value: null,
        weight: node.convertsTo ?? node.maxMarks,
        keyed: false,
        allAbsent: false,
      );
    }
    if (node.convertsTo != null) {
      return (
        value: value * node.convertsTo! / weight,
        weight: node.convertsTo!,
        keyed: true,
        allAbsent: absent == counted,
      );
    }
    return (value: value, weight: weight, keyed: true, allAbsent: absent == counted);
  }
}

/* -------------------------------------------------------------------------- */
/* Remarks                                                                    */
/* -------------------------------------------------------------------------- */

const examRemarkTypes = ['subject_teacher', 'class_teacher', 'principal'];

const examRemarkTypeLabels = {
  'subject_teacher': "Subject teacher's remark",
  'class_teacher': "Class teacher's remark",
  'principal': "Principal's remark",
};

class RemarkVoice {
  const RemarkVoice({
    required this.key,
    required this.label,
    this.isImage = false,
    this.builtIn = true,
  });

  final String key;
  final String label;

  /// A picture rather than sentences (0367's `image` commentary fields).
  final bool isImage;

  /// True for the three built-in voices, false for the school's own fields.
  final bool builtIn;

  /// A subject teacher's remark is about ONE subject, so it needs a fifth
  /// answer the other voices do not.
  bool get needsSubject => key == 'subject_teacher';
}

class RemarkEntryRow {
  RemarkEntryRow({
    required this.studentId,
    required this.name,
    this.rollNo,
    this.text = '',
    this.version,
    this.url,
  });

  final String studentId;
  final String name;
  final int? rollNo;

  /// The CURRENT version's words. Every save is a new version (0108), so this
  /// is the highest-numbered row and everything under it is the history the
  /// table exists to keep.
  ///
  /// On a PICTURE field this is the stored path rather than a sentence — the
  /// address is what `exam_remarks.text` holds, and what the card substitutes
  /// into an `<img src>` at print time.
  String text;
  final int? version;

  /// A signed link to that picture, good for an hour. Null on a prose voice,
  /// and null on a picture whose object has gone from the bucket.
  ///
  /// Deliberately not stored anywhere: the bucket is private since 0394, so a
  /// link is minted per read and must never be what gets saved.
  String? url;

  String get initials => AppState.initialsOf(name);
}

/// Where a commentary picture is filed — the same bucket a child's photograph
/// and documents already use, so a school clearing out a leaver's record does
/// not have a second place to remember.
const remarkImageBucket = 'student-docs';

/// What the phone refuses to even read. A picture arrives from `image_picker`
/// already capped at 1400px on the long edge and 86% quality — the same
/// bargain `REMARK_IMAGE_COMPRESSION` makes on the web — so anything near
/// this is not a photograph of a drawing.
const remarkImageMaxBytes = 8 * 1024 * 1024;

/* -------------------------------------------------------------------------- */
/* The reads and the writes                                                   */
/* -------------------------------------------------------------------------- */

class ExamEntry {
  ExamEntry._();

  static SupabaseClient? get _c => AppState.I.client;
  static String? get _uid => AppState.I.session?.user.id;

  /// What the caller teaches, and the school's approval policy.
  static Future<ExamScope> loadScope() async {
    final c = _c;
    final app = AppState.I;
    if (c == null || app.session == null) return ExamScope.empty;

    final isAdmin = app.roleKey == 'admin' || app.roleKey == 'super_admin';
    final wholeSchool = isAdmin || app.can('exams', 'approve');

    final taughtAllocations = <String>{};
    final taughtClasses = <String>{};
    final classTeacherSections = <String>{};
    final classTeacherClasses = <String>{};

    try {
      final rows = await c.rpc('exam_my_scope') as List<dynamic>;
      for (final row in rows) {
        final m = (row as Map).cast<String, dynamic>();
        final id = _str(m['id']);
        final classId = _str(m['class_id']);
        if (_str(m['kind']) == 'allocation') {
          taughtAllocations.add(id);
          if (classId.isNotEmpty) taughtClasses.add(classId);
        } else {
          classTeacherSections.add(id);
          if (classId.isNotEmpty) classTeacherClasses.add(classId);
        }
      }
    } catch (e) {
      debugPrint('[exams] own-timetable lookup failed: $e');
    }

    String? staffId;
    try {
      staffId = _strOrNull(await c.rpc('exam_my_staff_id'));
    } catch (e) {
      debugPrint('[exams] own staff id lookup failed: $e');
    }

    // The policy, or the product's own default. A tenant that never opened the
    // control runs `none`, which means the marks a teacher saves are already
    // final and there is no Submit step to draw.
    var mode = 'none';
    var approvers = <String>[];
    try {
      final row = await c
          .from('exam_approval_settings')
          .select('mode, approver_ids')
          .maybeSingle();
      if (row != null) {
        mode = _str(row['mode']).isEmpty ? 'none' : _str(row['mode']);
        approvers = [
          for (final a in (row['approver_ids'] as List? ?? const [])) _str(a),
        ];
      }
    } catch (e) {
      debugPrint('[exams] approval settings read failed: $e');
    }

    return ExamScope(
      staffId: staffId,
      wholeSchool: wholeSchool,
      isAdmin: isAdmin,
      taughtAllocations: taughtAllocations,
      classTeacherSections: classTeacherSections,
      classTeacherClasses: classTeacherClasses,
      taughtClasses: taughtClasses,
      approvalMode: mode,
      approverIds: approvers,
      loaded: true,
    );
  }

  /// The classes this person may key, the year's terms, and its assessments.
  ///
  /// The class list is narrowed by `keyableClasses` HERE rather than on screen,
  /// so a subject teacher of two classes is not asked to find them inside a
  /// list of forty. An administrator's list is the whole school, because for
  /// them it is a real question.
  static Future<
      ({
        List<ExamOpt> classes,
        List<ExamOpt> terms,
        List<AssessmentOpt> exams,
      })> loadPickers(String sessionId, ExamScope scope) async {
    final c = _c;
    if (c == null || sessionId.isEmpty) {
      return (classes: <ExamOpt>[], terms: <ExamOpt>[], exams: <AssessmentOpt>[]);
    }

    final keyable = scope.keyableClasses;

    final classRows = await c
        .from('classes')
        .select('id, name')
        .eq('academic_session_id', sessionId)
        .order('sort_order');

    final termRows = await c
        .from('terms')
        .select('id, name')
        .eq('academic_session_id', sessionId)
        .order('sort_order')
        .order('name');

    final examRows = await c
        .from('exams')
        .select('id, name, code, status, term_id, sort_order, starts_on, remark_types')
        .eq('academic_session_id', sessionId)
        .order('sort_order')
        .order('name');

    return (
      classes: [
        for (final r in classRows)
          if (keyable == null || keyable.contains(_str(r['id'])))
            ExamOpt(_str(r['id']), _str(r['name'])),
      ],
      terms: [for (final r in termRows) ExamOpt(_str(r['id']), _str(r['name']))],
      exams: [
        for (final r in examRows)
          AssessmentOpt(
            id: _str(r['id']),
            name: _str(r['name']),
            status: _str(r['status']),
            termId: _strOrNull(r['term_id']),
            // Null is "not set", which the web reads as all three
            // (`remarkTypes ?? EXAM_REMARK_TYPES`); an EMPTY list is an
            // assessment that collects no remarks, and must stay empty.
            remarkTypes: r['remark_types'] == null
                ? examRemarkTypes
                : [for (final t in (r['remark_types'] as List)) _str(t)],
          ),
      ],
    );
  }

  /// How many subjects each assessment has mapped for the chosen class.
  ///
  /// One query for every assessment at once rather than one per assessment: a
  /// school with fifteen of them would otherwise make fifteen round trips to
  /// draw a picker, every time somebody changes class.
  static Future<Map<String, int>> mappedCounts(
    String classId,
    List<String> examIds,
  ) async {
    final c = _c;
    if (c == null || classId.isEmpty || examIds.isEmpty) return {};
    final counts = <String, int>{};
    try {
      for (final slice in _slices(examIds, 40)) {
        final rows = await c
            .from('exam_subject_maps')
            .select('exam_id')
            .eq('class_id', classId)
            .inFilter('exam_id', slice);
        for (final r in rows) {
          final id = _str(r['exam_id']);
          counts[id] = (counts[id] ?? 0) + 1;
        }
      }
    } catch (e) {
      debugPrint('[exams] mapped-subject counts failed: $e');
    }
    return counts;
  }

  static Future<List<SectionOpt>> sectionsOf(String classId) async {
    final c = _c;
    if (c == null || classId.isEmpty) return [];
    final rows = await c
        .from('sections')
        .select('id, name')
        .eq('class_id', classId)
        .order('sort_order');
    return [for (final r in rows) SectionOpt(_str(r['id']), _str(r['name']))];
  }

  /// Every subject one assessment can be keyed against for one class.
  ///
  /// Deliberately cheap — it draws a picker, and runs before any roll is
  /// loaded. Which of these a person is OFFERED is the screen's decision; see
  /// `keyable`, and the note on the web page about hiding rather than locking.
  static Future<List<SubjectOpt>> loadSubjects({
    required String examId,
    required String classId,
    required String sessionId,
    required ExamScope scope,
  }) async {
    final c = _c;
    if (c == null || examId.isEmpty || classId.isEmpty) return [];

    final subjectRows =
        await c.from('subjects').select('id, name').eq('is_active', true).order('name');
    final subjectName = {
      for (final r in subjectRows) _str(r['id']): _str(r['name']),
    };

    final maps = await c
        .from('exam_subject_maps')
        .select('id, class_subject_id, sort_order')
        .eq('exam_id', examId)
        .eq('class_id', classId)
        .order('sort_order');

    // Filtered by CLASS and session — a class's allocations are the class's,
    // and filtering them by the session alone brings back every other class's.
    final allocations = await c
        .from('class_subjects')
        .select('id, subject_id, section_id, sort_order, max_marks, pass_marks')
        .eq('class_id', classId)
        .eq('academic_session_id', sessionId)
        .order('sort_order');

    final allocationById = {
      for (final r in allocations) _str(r['id']): (r as Map).cast<String, dynamic>(),
    };

    // How many columns each mapping has, so an option can say "no columns set
    // up yet" rather than opening a board with no boxes in it.
    final mapIds = [for (final m in maps) _str(m['id'])];
    final columnCount = <String, int>{};
    if (mapIds.isNotEmpty) {
      for (final slice in _slices(mapIds, 40)) {
        final rows = await c
            .from('exam_activities')
            .select('subject_map_id')
            .inFilter('subject_map_id', slice);
        for (final r in rows) {
          final id = _str(r['subject_map_id']);
          columnCount[id] = (columnCount[id] ?? 0) + 1;
        }
      }
    }

    final options = <SubjectOpt>[];
    final mappedAllocations = <String>{};

    for (final m in maps) {
      final allocationId = _str(m['class_subject_id']);
      final allocation = allocationById[allocationId];
      mappedAllocations.add(allocationId);
      final section = _strOrNull(allocation?['section_id']);
      options.add(SubjectOpt(
        value: 'map:${_str(m['id'])}',
        subjectName: allocation == null
            ? 'Subject'
            : (subjectName[_str(allocation['subject_id'])] ?? 'Subject'),
        kind: 'mapped',
        fixedSectionId: section,
        columns: columnCount[_str(m['id'])] ?? 0,
        keyable: scope.mayKey(allocationId, classId, section),
      ));
    }

    /*
      An allocation the assessment never mapped is still keyable, as one whole
      paper — the lineage every exam in this product used before activities
      existed. One that IS mapped is not offered twice: the same subject under
      two headings is a choice between two things that look identical and write
      to different tables, and nothing on screen would say which.
    */
    for (final a in allocations) {
      final id = _str(a['id']);
      if (mappedAllocations.contains(id)) continue;
      final section = _strOrNull(a['section_id']);
      options.add(SubjectOpt(
        value: 'cs:$id',
        subjectName: subjectName[_str(a['subject_id'])] ?? 'Subject',
        kind: 'legacy',
        fixedSectionId: section,
        columns: 1,
        keyable: scope.mayKey(id, classId, section),
        maxMarks: _numOr(a['max_marks'], 100),
        passMarks: _num(a['pass_marks']),
      ));
    }

    return options;
  }

  /// The children to key marks for.
  ///
  /// ── Why an optional subject has a shorter roll ──────────────────────────
  /// A class of forty may have twelve taking Sanskrit. Offering all forty a
  /// Sanskrit box invites somebody to fill one in for a child who does not
  /// take it — and a mark that exists is a mark that prints.
  /// `student_subjects` (0126) is the single place that question is answered,
  /// so the board, the importer and the web grid get the same roll.
  static Future<List<RollRow>> loadRoll({
    required String classId,
    String? sectionId,
    String? classSubjectId,
  }) async {
    final c = _c;
    if (c == null || classId.isEmpty) return [];

    var q = c
        .from('students')
        .select('id, first_name, last_name, admission_no, roll_no')
        .eq('class_id', classId)
        .eq('status', 'active');
    if (sectionId != null) q = q.eq('section_id', sectionId);

    // The one order students are listed in everywhere — `lib/students/order.ts`.
    // Class and section are dropped from it because this read is already one
    // class and one section; roll number first, blanks last, then the name.
    final rows = await q
        .order('roll_no', ascending: true, nullsFirst: false)
        .order('first_name', ascending: true, nullsFirst: false)
        .order('last_name', ascending: true, nullsFirst: false);

    final students = [
      for (final r in rows)
        RollRow(
          studentId: _str(r['id']),
          name: '${_str(r['first_name'])} ${_str(r['last_name'])}'.trim(),
          rollNo: _int(r['roll_no']),
          admissionNo: _strOrNull(r['admission_no']),
        ),
    ];

    if (classSubjectId == null || students.isEmpty) return students;

    // A subject the whole class takes needs no filtering, and asking would be
    // one query per child for an answer that is always yes.
    final allocation = await c
        .from('class_subjects')
        .select('is_elective')
        .eq('id', classSubjectId)
        .maybeSingle();
    if (allocation?['is_elective'] != true) return students;

    final takes = <String>{};
    for (final slice in _slices([for (final s in students) s.studentId], 60)) {
      final rows = await c
          .from('student_subjects')
          .select('student_id')
          .eq('class_subject_id', classSubjectId)
          .isFilter('ends_on', null)
          .inFilter('student_id', slice);
      for (final r in rows) {
        takes.add(_str(r['student_id']));
      }
    }
    return [
      for (final s in students)
        if (takes.contains(s.studentId)) s,
    ];
  }

  /// One subject's columns, roll and marks — whichever kind of subject it is.
  static Future<SubjectBoard> loadBoard({
    required String examId,
    required String classId,
    required SubjectOpt option,
    String? sectionId,
  }) async {
    // An allocation made for one section is examined for that section only, so
    // its own section wins over the filter above.
    final effective = option.fixedSectionId ?? sectionId;
    return option.mapped
        ? _mappedBoard(
            examId: examId, classId: classId, option: option, sectionId: effective)
        : _legacyBoard(
            examId: examId, classId: classId, option: option, sectionId: effective);
  }

  static Future<SubjectBoard> _mappedBoard({
    required String examId,
    required String classId,
    required SubjectOpt option,
    String? sectionId,
  }) async {
    final c = _c!;
    final mapId = option.id;

    // `calc_method` and its three answers are read because the board draws a
    // live subject total: without them it summed every component as it stood,
    // which is a different figure from the one the engine writes for every
    // school that scales a component or keeps the best two of three.
    final map = await c
        .from('exam_subject_maps')
        .select('id, exam_id, class_id, school_id, class_subject_id, entry_mode, '
            'grade_scale_id, calc_method, best_of_n, custom_formula, custom_out_of')
        .eq('id', mapId)
        .maybeSingle();

    if (map == null) {
      return SubjectBoard(
        option: option,
        columns: const [],
        roll: const [],
        cells: {},
        keyable: false,
        batchStatus: 'draft',
        sectionId: sectionId,
        mapId: mapId,
        examId: examId,
        classId: classId,
      );
    }

    final classSubjectId = _str(map['class_subject_id']);
    final subjectMode = _str(map['entry_mode']).isEmpty ? 'marks' : _str(map['entry_mode']);
    final subjectScale = _strOrNull(map['grade_scale_id']);

    final activityRows = await c
        .from('exam_activities')
        .select('id, name, max_marks, serial_no, converts_to, calc_included, '
            'entry_mode, grade_scale_id, parent_id')
        .eq('subject_map_id', mapId)
        .order('serial_no');

    /*
      0194: marks live on the LEAVES. A parent's mark is the sum of its
      components and is worked out by `exam_activity_score()`, and the database
      refuses one keyed against it — so offering a box for Theory beside boxes
      for its two papers would be offering a box that cannot be saved.
    */
    final hasChildren = <String>{
      for (final r in activityRows)
        if (_strOrNull(r['parent_id']) != null) _str(r['parent_id']),
    };
    final leaves = [
      for (final r in activityRows)
        if (!hasChildren.contains(_str(r['id']))) (r as Map).cast<String, dynamic>(),
    ];

    /// "Theory · Paper 1", so a column headed "Paper 1" says whose paper it is.
    /// Depth is capped at three by 0194's guard, so this cannot run away.
    String pathOf(Map<String, dynamic> row) {
      final parts = <String>[_str(row['name'])];
      var cursor = _strOrNull(row['parent_id']);
      while (cursor != null) {
        final parent = activityRows.firstWhere(
          (candidate) => _str(candidate['id']) == cursor,
          orElse: () => <String, dynamic>{},
        );
        if (parent.isEmpty) break;
        parts.insert(0, _str(parent['name']));
        cursor = _strOrNull(parent['parent_id']);
      }
      return parts.join(' · ');
    }

    bool numericMode(String mode) => mode == 'marks' || mode == 'marks_and_grade';

    String modeOf(Map<String, dynamic> row) {
      final own = _str(row['entry_mode']);
      return own.isEmpty ? subjectMode : own;
    }

    /*
      What a graded component with no scale of its own falls back to. 0338 made
      that a question with an answer above the subject: the assessment's rule,
      then the class's, then the term's, then the school's, and only then the
      scale marked `is_default`. `exam_grade_scale()` is the same resolution the
      results engine uses — asking it here is what stops the board from offering
      A–D while the report card prints A1–E.
    */
    final graded = [
      for (final l in leaves)
        if (!numericMode(modeOf(l))) l,
    ];
    String? defaultScaleId;
    if (subjectScale == null && graded.any((l) => _strOrNull(l['grade_scale_id']) == null)) {
      try {
        defaultScaleId = _strOrNull(await c.rpc('exam_grade_scale', params: {
          'p_exam_id': _str(map['exam_id']),
          'p_class_id': _str(map['class_id']),
        }));
      } catch (e) {
        debugPrint('[exams] grade-scale resolution failed: $e');
      }
      if (defaultScaleId == null) {
        final fallback =
            await c.from('grade_scales').select('id').eq('is_default', true).maybeSingle();
        defaultScaleId = _strOrNull(fallback?['id']);
      }
    }

    String? scaleFor(String? own) => own ?? subjectScale ?? defaultScaleId;

    final wanted = <String>{
      for (final g in graded)
        if (scaleFor(_strOrNull(g['grade_scale_id'])) != null)
          scaleFor(_strOrNull(g['grade_scale_id']))!,
    }.toList();

    final gradesByScale = <String, List<String>>{};
    if (wanted.isNotEmpty) {
      final bands = await c
          .from('grade_bands')
          .select('scale_id, grade, sort_order, min_percent')
          .inFilter('scale_id', wanted);
      for (final scaleId in wanted) {
        final mine = [
          for (final b in bands)
            if (_str(b['scale_id']) == scaleId) (b as Map).cast<String, dynamic>(),
        ];
        // An ordinal scale orders itself by `sort_order`; a percentage one has
        // the best band at the top, which is how every grade key in the
        // product already reads.
        mine.sort((a, b) {
          final bySort = _numOr(a['sort_order'], 0).compareTo(_numOr(b['sort_order'], 0));
          if (bySort != 0) return bySort;
          return _numOr(b['min_percent'], 0).compareTo(_numOr(a['min_percent'], 0));
        });
        gradesByScale[scaleId] = [for (final b in mine) _str(b['grade'])];
      }
    }

    final columns = [
      for (final l in leaves)
        MarkColumn(
          id: _str(l['id']),
          name: _str(l['name']),
          path: pathOf(l),
          maxMarks: _numOr(l['max_marks'], 0),
          entryMode: modeOf(l),
          grades: numericMode(modeOf(l))
              ? const []
              : (gradesByScale[scaleFor(_strOrNull(l['grade_scale_id']))] ?? const []),
        ),
    ];

    final roll = await loadRoll(
      classId: classId,
      sectionId: sectionId,
      classSubjectId: classSubjectId.isEmpty ? null : classSubjectId,
    );

    /*
      One row per child PER COLUMN, which makes this the only read here that can
      overflow: a class of three hundred with fifteen activities is four and a
      half thousand rows, of which a thousand would arrive.
    */
    final cells = <String, Map<String, MarkCell>>{};
    if (roll.isNotEmpty) {
      for (final slice in _slices([for (final r in roll) r.studentId], 40)) {
        final rows = await c
            .from('exam_activity_marks')
            .select('student_id, activity_id, marks_obtained, presence, grade')
            .eq('subject_map_id', mapId)
            .inFilter('student_id', slice);
        for (final r in rows) {
          (cells[_str(r['student_id'])] ??= {})[_str(r['activity_id'])] = MarkCell(
            marks: _num(r['marks_obtained']),
            presence: _str(r['presence']).isEmpty ? 'present' : _str(r['presence']),
            grade: _strOrNull(r['grade']),
          );
        }
      }
    }

    // The batch for this exact section, falling back to a whole-class one.
    var batchStatus = 'draft';
    String? reviewNote;
    try {
      final batches = await c
          .from('exam_mark_batches')
          .select('status, review_note, section_id')
          .eq('subject_map_id', mapId);
      final mine = batches.firstWhere(
        (b) => _strOrNull(b['section_id']) == sectionId,
        orElse: () => batches.firstWhere(
          (b) => _strOrNull(b['section_id']) == null,
          orElse: () => <String, dynamic>{},
        ),
      );
      if (mine.isNotEmpty) {
        batchStatus = _str(mine['status']).isEmpty ? 'draft' : _str(mine['status']);
        reviewNote = _strOrNull(mine['review_note']);
      }
    } catch (e) {
      debugPrint('[exams] batch read failed: $e');
    }

    return SubjectBoard(
      option: option,
      columns: columns,
      roll: roll,
      cells: cells,
      keyable: option.keyable,
      batchStatus: batchStatus,
      reviewNote: reviewNote,
      sectionId: sectionId,
      mapId: mapId,
      classSubjectId: classSubjectId,
      schoolId: _strOrNull(map['school_id']),
      classId: _str(map['class_id']),
      examId: _str(map['exam_id']),
      // The WHOLE tree, parents included — `columns` above is the leaves, and
      // the total is worked out level by level. See `SubjectBoard.totalFor`.
      nodes: [
        for (final r in activityRows)
          MarkNode(
            id: _str(r['id']),
            parentId: _strOrNull(r['parent_id']),
            serialNo: _int(r['serial_no']) ?? 0,
            maxMarks: _numOr(r['max_marks'], 0),
            convertsTo: _num(r['converts_to']),
            // The column is NOT NULL with a default of true, so a null here is
            // a row from before 0194 rather than an exclusion.
            calcIncluded: r['calc_included'] != false,
          ),
      ],
      calcMethod: _str(map['calc_method']).isEmpty ? 'sum' : _str(map['calc_method']),
      bestOfN: _int(map['best_of_n']),
      customFormula: _strOrNull(map['custom_formula']),
      customOutOf: _num(map['custom_out_of']),
    );
  }

  static Future<SubjectBoard> _legacyBoard({
    required String examId,
    required String classId,
    required SubjectOpt option,
    String? sectionId,
  }) async {
    final c = _c!;
    final classSubjectId = option.id;

    final roll = await loadRoll(
      classId: classId,
      sectionId: sectionId,
      classSubjectId: classSubjectId,
    );

    final cells = <String, Map<String, MarkCell>>{};
    if (roll.isNotEmpty) {
      for (final slice in _slices([for (final r in roll) r.studentId], 60)) {
        final rows = await c
            .from('exam_marks')
            .select('student_id, marks_obtained, is_absent')
            .eq('exam_id', examId)
            .eq('class_subject_id', classSubjectId)
            .inFilter('student_id', slice);
        for (final r in rows) {
          cells[_str(r['student_id'])] = {
            'paper': MarkCell(
              marks: _num(r['marks_obtained']),
              presence: r['is_absent'] == true ? 'absent' : 'present',
            ),
          };
        }
      }
    }

    return SubjectBoard(
      option: option,
      columns: [
        MarkColumn(
          id: 'paper',
          name: option.subjectName,
          path: option.subjectName,
          maxMarks: option.maxMarks,
        ),
      ],
      roll: roll,
      cells: cells,
      keyable: option.keyable,
      // A whole paper has no batch of its own: the approval step belongs to a
      // mapped subject, and claiming one here would draw a Submit button that
      // writes to a row no reader looks at.
      batchStatus: 'draft',
      sectionId: sectionId,
      classSubjectId: classSubjectId,
      classId: classId,
      examId: examId,
      schoolId: AppState.I.liveSchoolId,
    );
  }

  /* ---- Writing ---------------------------------------------------------- */

  /// Save one board's worth of cells.
  ///
  /// A blank box with no flag REMOVES whatever was there rather than storing a
  /// nought. Everything else is upserted, which is what makes re-keying a
  /// corrected mark update it instead of adding a second one.
  ///
  /// ── Why it answers with counts and not just `null` ───────────────────────
  /// It returned a nullable sentence, and the screen then toasted the number
  /// of cells the TEACHER had touched: "12 marks saved" for a payload of
  /// twelve, whatever the database did with it. A PostgREST write that matches
  /// no visible row is not an error — a DELETE filtered out by RLS is a
  /// success with an empty body — so a clear the policy refused was counted as
  /// a mark saved. `writeActivityMarks` takes `saved` off `.select('id')` on
  /// the upsert and `cleared` off `.select('id')` on the delete for exactly
  /// this reason, and its comment names counting off the sent array as the
  /// mistake found in three other actions.
  ///
  /// `saved` and `cleared` are therefore rows the database handed back. The
  /// screen reloads the board after a save, so a disagreement was always
  /// VISIBLE; what was not true was the number in the toast, which is the one
  /// number the web module insists must be.
  static Future<({String? error, int saved, int cleared})> saveMarks({
    required SubjectBoard board,
    required Map<String, Map<String, MarkCell>> draft,
  }) async {
    final c = _c;
    if (c == null) {
      return (error: 'This build has no database connection.', saved: 0, cleared: 0);
    }
    final uid = _uid;
    if (uid == null) {
      return (
        error: 'You are signed out — sign in again to save marks.',
        saved: 0,
        cleared: 0,
      );
    }

    final result = board.option.mapped
        ? await _saveMapped(c, board, draft, uid)
        : await _saveLegacy(c, board, draft, uid);

    /*
      The trail.

      `entered_by` still names who keyed a mark, but the school's AUDIT trail —
      what a mark dispute or a board inspection is answered from — had a line
      for a change made in the browser and nothing at all for the same change
      made on the phone. "Who altered this mark and when" had two different
      answers depending on which surface was used, and there is no trigger-side
      substitute: the only triggers on `exam_activity_marks` and `exam_marks`
      are the scope sync, the lock guards, the grade/leaf guards,
      `touch_updated_at` and the recalculation.

      Written through `log_audit` — 0011's definer, granted to `authenticated`,
      which is how [_afterSubmit] and the help desk write theirs. The entity
      type and the wording are `saveActivityMarks`'s, so one trail reads the
      same however the marks were keyed.

      Best-effort, like every other line this file writes: a trail entry that
      would not write must not undo marks that did. The counts come from
      [saveMarks]'s own readback, so the line cannot claim more than landed.
    */
    if (result.error == null && (result.saved > 0 || result.cleared > 0)) {
      try {
        await c.rpc('log_audit', params: {
          'p_action': 'update',
          'p_entity_type': 'exam_marks',
          // A mapped subject is audited against its mapping, which is what the
          // web uses; a whole paper has none, so the allocation is the nearest
          // thing the trail can point at.
          'p_entity_id': board.mapId ?? board.classSubjectId,
          'p_entity_label': board.option.subjectName,
          'p_before': null,
          'p_after': null,
          'p_summary': board.option.mapped
              ? 'Keyed ${result.saved} activity mark(s)'
                  '${result.cleared == 0 ? '' : ', cleared ${result.cleared}'}'
              : 'Keyed ${result.saved} mark(s)'
                  '${result.cleared == 0 ? '' : ', cleared ${result.cleared}'}',
          'p_ip': null,
          'p_user_agent': null,
          // Named for the same reason as in [_afterSubmit]: `log_audit` is
          // overloaded and PostgREST cannot choose between the two candidates.
          'p_school_id': null,
        });
      } catch (e) {
        debugPrint('[exams] the mark audit line was refused: $e');
      }
    }
    return result;
  }

  static Future<({String? error, int saved, int cleared})> _saveMapped(
    SupabaseClient c,
    SubjectBoard board,
    Map<String, Map<String, MarkCell>> draft,
    String uid,
  ) async {
    final byId = {for (final col in board.columns) col.id: col};
    final keep = <Map<String, dynamic>>[];
    final clear = <({String activityId, String studentId})>[];

    for (final entry in draft.entries) {
      for (final cellEntry in entry.value.entries) {
        final col = byId[cellEntry.key];
        // A cell naming a column that is not in this subject is a stale
        // screen, not a mistake to explain. It is simply not saved.
        if (col == null) continue;
        final cell = cellEntry.value;

        /*
          A graded component — 0192. There is no number to hold, so the blank
          that means "not keyed yet" is an unchosen grade rather than an empty
          box. The grade is checked here as well as by 0192's trigger, because
          a save is a whole class at once: the trigger would abort the batch on
          the first bad cell with a message naming no child.
        */
        if (!col.numeric) {
          if (cell.presence == 'present' && (cell.grade ?? '').isEmpty) {
            clear.add((activityId: col.id, studentId: entry.key));
            continue;
          }
          if ((cell.grade ?? '').isNotEmpty && !col.grades.contains(cell.grade)) {
            final help = col.grades.isEmpty
                ? 'That scale has no grades yet — add them in Examination settings.'
                : 'Use one of: ${col.grades.join(', ')}.';
            return (
              error: '“${cell.grade}” is not a grade on ${col.name}’s scale. $help',
              saved: 0,
              cleared: 0,
            );
          }
          keep.add({
            'school_id': board.schoolId,
            'activity_id': col.id,
            'student_id': entry.key,
            'max_marks': col.maxMarks,
            'marks_obtained': null,
            'grade': cell.presence == 'present' ? cell.grade : null,
            'grade_source': cell.presence == 'present' && (cell.grade ?? '').isNotEmpty
                ? 'entered'
                : null,
            'presence': cell.presence,
            'entered_by': uid,
          });
          continue;
        }

        if (cell.presence == 'present' && cell.marks == null) {
          clear.add((activityId: col.id, studentId: entry.key));
          continue;
        }
        if (cell.presence == 'present' && cell.marks != null && cell.marks! > col.maxMarks) {
          return (
            error: '${col.name} is out of ${tidy(col.maxMarks)}. '
                '${tidy(cell.marks!)} is more than the paper.',
            saved: 0,
            cleared: 0,
          );
        }

        keep.add({
          'school_id': board.schoolId,
          'activity_id': col.id,
          'student_id': entry.key,
          'max_marks': col.maxMarks,
          'marks_obtained': cell.presence == 'present' ? cell.marks : null,
          // A component keyed as a number carries no grade of its own; 0192's
          // trigger refuses one, and clearing it here is what lets a school
          // switch a component back to marks without leaving a stale grade
          // printing on the card.
          'grade': null,
          'grade_source': null,
          'presence': cell.presence,
          'entered_by': uid,
        });
      }
    }

    var saved = 0;
    var cleared = 0;
    try {
      if (keep.isNotEmpty) {
        for (final slice in _slices(keep, 200)) {
          // `.select('id')` is what makes the count the DATABASE's. An upsert
          // the policy filtered out returns 204 with an empty body, which is
          // indistinguishable from a successful one unless the rows are asked
          // for — see the note on [saveMarks].
          final landed = await c
              .from('exam_activity_marks')
              .upsert(slice, onConflict: 'activity_id,student_id')
              .select('id') as List<dynamic>;
          saved += landed.length;
        }
      }

      /*
        The blanks, in two round trips instead of N.

        `.in(activity).in(student)` is a CROSS PRODUCT, so as a DELETE it would
        clear marks nobody touched — (Written, Asha) and (Oral, Bhavna) asked
        for would also take (Written, Bhavna). As a READ it is a superset that
        can be narrowed exactly, in memory, to the pairs that were asked for,
        and then deleted by primary key.
      */
      if (clear.isNotEmpty) {
        final wanted = {for (final one in clear) '${one.activityId} ${one.studentId}'};
        final candidates = await c
            .from('exam_activity_marks')
            .select('id, activity_id, student_id')
            .inFilter('activity_id', {for (final one in clear) one.activityId}.toList())
            .inFilter('student_id', {for (final one in clear) one.studentId}.toList());

        final ids = [
          for (final r in candidates)
            if (wanted.contains('${_str(r['activity_id'])} ${_str(r['student_id'])}'))
              _str(r['id']),
        ];
        for (final slice in _slices(ids, 200)) {
          final gone = await c
              .from('exam_activity_marks')
              .delete()
              .inFilter('id', slice)
              .select('id') as List<dynamic>;
          cleared += gone.length;
        }
      }
    } catch (e) {
      return (error: _sentence(e), saved: saved, cleared: cleared);
    }
    return (error: null, saved: saved, cleared: cleared);
  }

  static Future<({String? error, int saved, int cleared})> _saveLegacy(
    SupabaseClient c,
    SubjectBoard board,
    Map<String, Map<String, MarkCell>> draft,
    String uid,
  ) async {
    final col = board.columns.first;
    final keyed = <Map<String, dynamic>>[];
    final blank = <String>[];

    // The allocation carries the class and the section the mark is filed
    // under, and the maxima the save is checked against.
    final allocation = await c
        .from('class_subjects')
        .select('id, class_id, section_id, max_marks, pass_marks')
        .eq('id', board.classSubjectId!)
        .maybeSingle();

    /*
      Nothing came back — and there are two very different reasons why.
      `class_subjects` is gated on the `subjects` key, not on `exams`, and RLS
      reports a refusal as an empty result. Saying "that subject is no longer
      allocated" to somebody who simply may not look sends the school to
      re-map subjects that were never unmapped.
    */
    if (allocation == null) {
      return (
        error: AppState.I.can('subjects')
            ? 'That subject is no longer allocated to this class.'
            : 'You do not have permission to see which subjects this class takes, so '
                'marks cannot be saved. Ask an administrator to give your role the '
                'Subjects screen (view is enough).',
        saved: 0,
        cleared: 0,
      );
    }

    final max = _numOr(allocation['max_marks'], col.maxMarks);

    for (final entry in draft.entries) {
      final cell = entry.value['paper'];
      if (cell == null) continue;

      /*
        A whole paper holds one boolean, and the six statuses are not six
        flavours of absent.

        `exam_marks` has `is_absent` and nothing else; 0201's statuses live on
        `exam_activity_marks`, which is why the web's column grid offers them
        and its whole-paper grid offers a TICK (`features/exams/marks-grid.tsx`
        says so at length). This used to read `presence != 'present'` and send
        that single flag, so a child keyed EX was saved as AB: exempt comes OUT
        of the denominator and absent stays in scoring nothing, so the child
        was filed as having sat the paper and scored nought, and the
        percentage, the pass/fail and the rank all followed that nought.
        Nothing on screen said the difference had been dropped.

        The picker is narrowed to the two this row can hold (`_choosePresence`
        in `exam_entry.dart`), and this is the backstop for a draft keyed
        before that — refused with a sentence rather than collapsed in silence.
      */
      if (cell.presence != 'present' && cell.presence != 'absent') {
        final label = examPresenceLabels[cell.presence] ?? cell.presence;
        return (
          error: '“$label” cannot be recorded against ${col.name}: a whole-paper '
              'subject stores only present or absent. Mark the child absent, or '
              'ask the office to set the subject up with its own components — '
              'exempt, medical and the rest are kept there.',
          saved: 0,
          cleared: 0,
        );
      }

      final absent = cell.presence != 'present';
      if (!absent && cell.marks == null) {
        blank.add(entry.key);
        continue;
      }
      if (!absent && cell.marks != null && cell.marks! > max) {
        return (
          error: 'A mark of ${tidy(cell.marks!)} is above the ${tidy(max)} '
              'this paper is out of.',
          saved: 0,
          cleared: 0,
        );
      }
      keyed.add({
        'school_id': board.schoolId ?? AppState.I.liveSchoolId,
        'exam_id': board.examId,
        'student_id': entry.key,
        'class_subject_id': board.classSubjectId,
        'class_id': _str(allocation['class_id']),
        'section_id': _strOrNull(allocation['section_id']),
        'max_marks': max,
        'pass_marks': _num(allocation['pass_marks']),
        'marks_obtained': absent ? null : cell.marks,
        'is_absent': absent,
        'entered_by': uid,
      });
    }

    var saved = 0;
    var cleared = 0;
    try {
      if (keyed.isNotEmpty) {
        for (final slice in _slices(keyed, 200)) {
          // Counted off the rows that came BACK, not off the slice that went
          // out — see the note on [saveMarks].
          final landed = await c
              .from('exam_marks')
              .upsert(slice, onConflict: 'exam_id,student_id,class_subject_id')
              .select('id') as List<dynamic>;
          saved += landed.length;
        }
      }
      // A box cleared on screen is a mark withdrawn, not a zero.
      if (blank.isNotEmpty) {
        for (final slice in _slices(blank, 200)) {
          final gone = await c
              .from('exam_marks')
              .delete()
              .eq('exam_id', board.examId!)
              .eq('class_subject_id', board.classSubjectId!)
              .inFilter('student_id', slice)
              .select('id') as List<dynamic>;
          cleared += gone.length;
        }
      }
    } catch (e) {
      return (error: _sentence(e), saved: saved, cleared: cleared);
    }
    return (error: null, saved: saved, cleared: cleared);
  }

  /// Send one mapped subject's marks for approval — 0105's batch, moved the
  /// way the web's `submitMarks` moves it.
  ///
  /// `scope` is asked for rather than re-read because the screen already holds
  /// it, and because the school's POLICY decides two things here: whether
  /// there is an approval step at all, and who the batch is now waiting on.
  /// The labels are the bell's words, and only the screen knows them — the
  /// class and section it is filtered to, and the assessment's own name.
  static Future<String?> submitBatch(
    SubjectBoard board, {
    required ExamScope scope,
    required String classLabel,
    required String examName,
  }) async {
    final c = _c;
    if (c == null) return 'This build has no database connection.';
    final uid = _uid;
    if (uid == null) return 'You are signed out — sign in again.';
    if (!board.option.mapped) {
      return 'A whole-paper subject has no approval step — the marks you saved are final.';
    }

    /*
      The school has to be running approval at all — `approvalIsOn` in the
      web's own `submitMarks`, which refuses before it moves anything.

      The board already hides Submit where the mode is `none`, but that is not
      the same check: the office can switch the policy off while this board is
      open, and a batch submitted under `none` waits in a queue no screen
      reads and no approver is told about.
    */
    if (!scope.approvalOn) {
      return 'This school does not use mark approval — the marks you saved are '
          'already final.';
    }

    try {
      final existing = await c
          .from('exam_mark_batches')
          .select('id, section_id')
          .eq('subject_map_id', board.mapId!);

      final mine = existing.firstWhere(
        (b) => _strOrNull(b['section_id']) == board.sectionId,
        orElse: () => <String, dynamic>{},
      );

      final patch = {
        'status': 'submitted',
        'submitted_by': uid,
        'submitted_at': DateTime.now().toUtc().toIso8601String(),
        'review_note': null,
      };

      /*
        `.select()` on the write, and an empty result read as a refusal.

        RLS reports "you may not touch this row" as zero rows affected, not as
        an error — so a save that changed nothing would otherwise toast "Sent
        for review" and leave the batch exactly where it was.
      */
      final String batchId;
      if (mine.isNotEmpty) {
        final written = await c
            .from('exam_mark_batches')
            .update(patch)
            .eq('id', _str(mine['id']))
            .select('id');
        if (written.isEmpty) return _refused;
        batchId = _str(written.first['id']);
      } else {
        final written = await c.from('exam_mark_batches').insert({
          'school_id': board.schoolId,
          'exam_id': board.examId,
          'subject_map_id': board.mapId,
          'class_id': board.classId,
          'section_id': board.sectionId,
          ...patch,
        }).select('id');
        if (written.isEmpty) return _refused;
        batchId = _str(written.first['id']);
      }

      // The batch has moved. Everything after this line is the other half of
      // a submission, and it cannot fail the submission — see below.
      await _afterSubmit(
        c,
        board: board,
        scope: scope,
        batchId: batchId,
        actorId: uid,
        classLabel: classLabel,
        examName: examName,
      );
      return null;
    } catch (e) {
      return _sentence(e);
    }
  }

  static const _refused =
      'Your account may not change this batch. Ask an administrator for the Approve '
      'grant on Examinations — or, if the class is outside your scope, for somebody '
      'who covers it to act instead.';

  /// The other half of a submission: the record of it, and the bell.
  ///
  /// ── Why this exists ──────────────────────────────────────────────────────
  /// `submitBatch` used to change a column and stop. Nothing in the product
  /// reads `exam_mark_batches` except the entry board itself and
  /// `/exams/approvals`, so the only way an approver could learn a subject was
  /// waiting was to open the same class, the same section and the same subject
  /// the teacher had been on and notice the badge. The web's own module puts
  /// it plainly — "a queue nobody can see is not a queue"
  /// (`features/exams/marks-notify.ts`) — and `submitMarks` has written an
  /// audit line and rung the approvers since 0563. The phone toasted
  /// "sent for review" and told nobody at all.
  ///
  /// ── Best-effort, always ──────────────────────────────────────────────────
  /// A bell that failed to ring must never undo a submission that happened.
  /// Every step here swallows its own failure and logs it, and the caller does
  /// not branch on the result: there is no version of "your marks were
  /// submitted but we could not tell anybody" that a teacher can act on. The
  /// queue at `/exams/approvals` is the backstop and never depended on this.
  static Future<void> _afterSubmit(
    SupabaseClient c, {
    required SubjectBoard board,
    required ExamScope scope,
    required String batchId,
    required String actorId,
    required String classLabel,
    required String examName,
  }) async {
    try {
      await c.rpc('log_audit', params: {
        'p_action': 'submit',
        'p_entity_type': 'exam_mark_batch',
        'p_entity_id': board.mapId,
        'p_entity_label': null,
        'p_before': null,
        'p_after': null,
        'p_summary': 'Marks submitted for approval',
        'p_ip': null,
        'p_user_agent': null,
        /*
          Every argument named, this one included, because `log_audit` is
          OVERLOADED: 0147 added the ten-argument form and kept the nine as a
          thin forward, and PostgREST cannot choose between two candidates
          that both accept the names it was given. `p_school_id` is honoured
          for platform operators only, so a teacher's null means "my own
          school" — which is what it would have been anyway.
        */
        'p_school_id': null,
      });
    } catch (e) {
      debugPrint('[exams] the submit audit line was refused: $e');
    }

    try {
      final waiting = await _approversFor(c, board: board, scope: scope);
      final tell = [
        // Not the person who just pressed the button, even when they hold both
        // grants — a small school where one person keys and signs is the
        // common case, and a bell for your own click is noise.
        for (final id in waiting)
          if (id != actorId) id,
      ];
      if (tell.isEmpty) return;

      /*
        Through `notify_users` (0012) rather than an insert: `notifications` is
        gated on the row's own `user_id` being the caller, so a teacher cannot
        ring an approver's bell from their own session. The definer already
        skips anybody outside the caller's school.

        The link is the WEB's route on purpose. A notification is one row read
        by whichever surface the person opens next, and `/exams/approvals` is
        where the decision is actually taken — the phone has no approvals
        screen to send them to.
      */
      await c.rpc('notify_users', params: {
        'p_user_ids': tell,
        'p_title': 'Marks waiting for approval — $classLabel',
        'p_body': '${board.option.subjectName} · $examName',
        'p_kind': 'info',
        'p_category': 'exams',
        'p_link': '/exams/approvals',
        'p_entity_type': 'exam_mark_batches',
        'p_entity_id': batchId,
      });
    } catch (e) {
      debugPrint('[exams] the approvers were not rung: $e');
    }
  }

  /// Who this batch is now waiting on — `approversFor` on the web, mirrored.
  ///
  /// The MODE narrows it and the grant is the floor underneath. Ringing
  /// everybody who could approve is right only for a school that never said
  /// who should: a school on `class_teacher` has eleven people holding the
  /// grant and one of them owns this section, and telling the other ten is how
  /// a bell becomes something people stop reading. Equally, somebody named in
  /// the settings who has since lost `exams:approve` is dropped rather than
  /// told to do something the server will refuse.
  static Future<List<String>> _approversFor(
    SupabaseClient c, {
    required SubjectBoard board,
    required ExamScope scope,
  }) async {
    final schoolId = board.schoolId ?? AppState.I.liveSchoolId;
    if (schoolId == null || schoolId.isEmpty) return const [];

    // `approval_candidates` (0087) is the same list the approver picker
    // offers — admins by bypass, everybody else by their role's matrix — so
    // "who gets told" and "who may act" cannot become two different sets.
    final granted = <String>{};
    try {
      final rows = await c.rpc('approval_candidates', params: {
        'p_school_id': schoolId,
        'p_page_key': 'exams',
      }) as List<dynamic>;
      for (final row in rows) {
        granted.add(_str((row as Map)['id']));
      }
    } catch (e) {
      debugPrint('[exams] approver lookup failed: $e');
      return const [];
    }
    if (granted.isEmpty) return const [];

    if (scope.approvalMode == 'named_staff') {
      return [
        for (final id in scope.approverIds)
          if (granted.contains(id)) id,
      ];
    }

    if (scope.approvalMode == 'class_teacher') {
      // The sections in play: the one being keyed, or every section of the
      // class when the board is the whole class together.
      final sectionIds = <String>[];
      if (board.sectionId != null) {
        sectionIds.add(board.sectionId!);
      } else if (board.classId != null) {
        final rows =
            await c.from('sections').select('id').eq('class_id', board.classId!);
        sectionIds.addAll([for (final r in rows) _str(r['id'])]);
      }
      if (sectionIds.isEmpty) return const [];

      // 0565's definer rather than a read of `sections.class_teacher_id`,
      // which answers to the `staff` page key and comes back empty for the
      // teacher who is usually the one submitting.
      final signers = await c.rpc('exam_section_signers', params: {
        'p_section_ids': sectionIds,
      }) as List<dynamic>;
      final staffIds = <String>{
        for (final row in signers) _str((row as Map)['staff_id']),
      }..removeWhere((id) => id.isEmpty);
      if (staffIds.isEmpty) return const [];

      /*
        Staff → login, and this one read IS of `staff` on purpose. A submitter
        who cannot resolve the approver's profile rings no bell rather than
        ringing the wrong one; `notify_users` would have skipped anybody
        outside the school anyway, and the queue is still there to be opened.
      */
      final staff =
          await c.from('staff').select('profile_id').inFilter('id', staffIds.toList());
      return [
        for (final row in staff)
          if (granted.contains(_str(row['profile_id']))) _str(row['profile_id']),
      ];
    }

    return const [];
  }

  /* ---- Remarks ---------------------------------------------------------- */

  /// Which voices an assessment collects (0323), plus the school's own
  /// commentary fields (0367).
  ///
  /// Only the voices the assessment ASKS for: the database refuses a remark
  /// for one that was not chosen, so offering it would be a tab that always
  /// fails on save.
  static Future<List<RemarkVoice>> loadVoices(List<String> remarkTypes) async {
    final c = _c;
    // Exactly what the assessment asks for. An empty list offered all three
    // here, and every save then failed with "This assessment does not
    // collect a … remark" (0370). The "not set" case is resolved where the
    // row is read (`AssessmentOpt.remarkTypes`).
    final asked = remarkTypes;
    final voices = <RemarkVoice>[
      for (final key in examRemarkTypes)
        if (asked.contains(key))
          RemarkVoice(key: key, label: examRemarkTypeLabels[key] ?? key),
    ];
    if (c == null) return voices;

    try {
      final fields = await c
          .from('report_card_comment_fields')
          .select('field_key, label, field_type')
          .eq('is_active', true)
          .order('sort_order')
          .order('label');
      for (final f in fields) {
        voices.add(RemarkVoice(
          key: _str(f['field_key']),
          label: _str(f['label']),
          isImage: _str(f['field_type']) == 'image',
          builtIn: false,
        ));
      }
    } catch (e) {
      debugPrint('[exams] commentary fields read failed: $e');
    }
    return voices;
  }

  /// The roll, and the current version of one voice against each child.
  ///
  /// Narrowed to ONE voice in the query, which the web cannot do because it
  /// draws every voice's count at once. A phone writes one voice at a time, so
  /// the read that multiplies by version is divided by three before it starts.
  static Future<List<RemarkEntryRow>> loadRemarks({
    required String examId,
    required String classId,
    required String voiceKey,
    String? sectionId,
    String? subjectMapId,
    bool isImage = false,
  }) async {
    final c = _c;
    if (c == null || examId.isEmpty || classId.isEmpty || voiceKey.isEmpty) return [];

    final roll = await loadRoll(classId: classId, sectionId: sectionId);
    if (roll.isEmpty) return [];

    final current = <String, ({String text, int version})>{};
    for (final slice in _slices([for (final r in roll) r.studentId], 40)) {
      var q = c
          .from('exam_remarks')
          .select('student_id, subject_map_id, text, version')
          .eq('exam_id', examId)
          .eq('remark_type', voiceKey)
          .inFilter('student_id', slice);
      // A subject teacher's remark is about ONE subject; the others are
      // another teacher's words about the same child.
      if (voiceKey == 'subject_teacher' && subjectMapId != null) {
        q = q.eq('subject_map_id', subjectMapId);
      }

      // Student first so a page boundary cannot fall between one child's
      // versions; highest version first, so the first row of each child is the
      // current one and everything after it is the history.
      final rows = await q.order('student_id').order('version', ascending: false);

      for (final r in rows) {
        final id = _str(r['student_id']);
        if (current.containsKey(id)) continue;
        current[id] = (text: _str(r['text']), version: _int(r['version']) ?? 1);
      }
    }

    /*
      A picture's "text" is its ADDRESS, and the bucket is private since 0394 —
      so the board is handed signed links. One call for the whole class rather
      than one per child: a roll is forty pictures.

      Only where the voice IS a picture. Signing every voice would send forty
      sentences to the Storage API as object paths — "A good term. More care
      over written presentation…" asked for as a file name — which signs
      nothing and costs a round trip to find that out.
    */
    final signed = <String, String>{};
    if (isImage) {
      final paths = <String>{
        for (final entry in current.values)
          if (entry.text.trim().isNotEmpty) entry.text.trim(),
      }.toList();
      if (paths.isNotEmpty) {
        try {
          final results = await c.storage
              .from(remarkImageBucket)
              .createSignedUrlsResult(paths, 60 * 60);
          for (final result in results) {
            // A path whose object has gone from the bucket comes back as a
            // failure rather than throwing, and is left unsigned — the row
            // then shows "the picture is missing" instead of a broken frame.
            if (result is SignedUrlSuccess) signed[result.path] = result.signedUrl;
          }
        } catch (e) {
          debugPrint('[exams] signing remark pictures failed: $e');
        }
      }
    }

    return [
      for (final r in roll)
        RemarkEntryRow(
          studentId: r.studentId,
          name: r.name,
          rollNo: r.rollNo,
          text: current[r.studentId]?.text ?? '',
          version: current[r.studentId]?.version,
          url: isImage ? signed[(current[r.studentId]?.text ?? '').trim()] : null,
        ),
    ];
  }

  /// File one child's picture against a commentary field — 0367's `image`
  /// fields, one child at a time.
  ///
  /// ── Why the checks are here and not only on the server ──────────────────
  /// On the web this is `saveRemarkImage`, a server action that re-reads the
  /// field and refuses a path filed under a prose voice or outside the
  /// school's own folder. The phone has no server action: it calls
  /// `exam_save_remark` directly, and that function does **not** type-check
  /// the field — verified against the live project on 2026-11-20, where it
  /// cheerfully accepted a path under a `text` field. So the three checks the
  /// action makes are made here, or they are not made at all:
  ///
  ///   1. the field must be one this school DEFINED, and still active;
  ///   2. it must be of type `image` — a path filed under a prose voice would
  ///      print the address of a JPEG where the card expects a sentence;
  ///   3. the address must sit inside this school's own folder, which is what
  ///      the first path segment says.
  ///
  /// 0571's `exam_may_remark()` is inside the RPC and still decides whether
  /// this class is theirs to write about. That part is not re-implemented.
  static Future<({String? error, String? url, String? path})> uploadRemarkImage({
    required String examId,
    required String studentId,
    required RemarkVoice voice,
    required Uint8List bytes,
  }) async {
    /*
      The pure refusals first, before any round trip.

      Not merely tidier: these three are the ones that stand in for the web's
      server action, and putting them ahead of the client means they hold in a
      test with no database behind it — which is the only place they are
      actually exercised.
    */

    // A picture belongs to one of the school's own commentary fields. The
    // three built-in voices are sentences, and a card printing the address of
    // a JPEG where it expects prose is the failure this refuses.
    if (voice.builtIn || examRemarkTypes.contains(voice.key)) {
      return (
        error: 'A picture belongs to one of your school’s own commentary fields, '
            'not to ${voice.label}.',
        url: null,
        path: null,
      );
    }
    if (bytes.isEmpty) {
      return (error: 'That picture came back empty.', url: null, path: null);
    }
    if (bytes.length > remarkImageMaxBytes) {
      final mb = (bytes.length / 1024 / 1024).toStringAsFixed(1);
      return (error: '$mb MB — too large to send.', url: null, path: null);
    }

    final c = _c;
    if (c == null) return (error: 'This build has no database connection.', url: null, path: null);

    final schoolId = AppState.I.liveSchoolId;
    if (schoolId == null || schoolId.isEmpty) {
      return (
        error: 'This session has not resolved a school yet — reopen the screen and try again.',
        url: null,
        path: null,
      );
    }

    // Asked of the table rather than trusted from the picker, because this is
    // the only place the check happens at all.
    try {
      final field = await c
          .from('report_card_comment_fields')
          .select('field_key, field_type')
          .eq('field_key', voice.key)
          .eq('is_active', true)
          .maybeSingle();
      if (field == null) {
        return (
          error: 'That commentary field is not one this school has set up.',
          url: null,
          path: null,
        );
      }
      if (_str(field['field_type']) != 'image') {
        return (
          error: '“${voice.label}” is written as words, not as a picture.',
          url: null,
          path: null,
        );
      }
    } catch (e) {
      return (error: _sentence(e), url: null, path: null);
    }

    /*
      A fresh path every time, never an overwrite.

      The previous version of the remark still points at the old address, which
      is the whole point of keeping versions — a replaced drawing must not
      silently change what an already-printed card referred to.
    */
    final stamp = '${DateTime.now().millisecondsSinceEpoch}'
        '-${Random().nextInt(1 << 32).toRadixString(36)}';
    final path = '$schoolId/$studentId/commentary-${voice.key}-$stamp.jpg';

    /*
      Named for the STEP, because the two failures below read identically and
      mean opposite things: "row-level security" from the bucket is a session
      that cannot upload, and the same words from the save are a remark the
      assessment will not accept.
    */
    try {
      await c.storage.from(remarkImageBucket).uploadBinary(
            path,
            bytes,
            fileOptions: const FileOptions(contentType: 'image/jpeg'),
          );
    } catch (e) {
      return (error: 'the picture could not be stored — ${_sentence(e)}', url: null, path: null);
    }

    try {
      await c.rpc('exam_save_remark', params: {
        'p_exam_id': examId,
        'p_student_id': studentId,
        'p_remark_type': voice.key,
        'p_text': path,
        'p_subject_map_id': null,
      });
    } catch (e) {
      /*
        The file is in the bucket and nothing points at it. Harmless — an
        unreferenced object costs storage and nothing else — and far better
        than deleting it and then failing to say why the upload did not stick.
      */
      return (
        error: 'the picture uploaded but was not filed — ${_sentence(e)}',
        url: null,
        path: null,
      );
    }

    // Shown the moment it lands, so it needs something that can be fetched —
    // and the bucket is private. Signed under the uploader's own session: the
    // policy that just accepted the write is the policy that grants the read.
    String? url;
    try {
      url = await c.storage.from(remarkImageBucket).createSignedUrl(path, 60 * 60);
    } catch (e) {
      debugPrint('[exams] signing the new picture failed: $e');
    }

    return (error: null, url: url, path: path);
  }

  /// What a teacher writing THIS roll in THIS voice should be offered — 0569.
  ///
  /// Both scopes are optional and null means "not narrowed", so a phrase is
  /// offered when its class is this class OR null, and its voice is this voice
  /// OR null. The class's own phrases come first: a school that keeps a primary
  /// bank and a school-wide one wants the primary one at the top when it is a
  /// primary class on screen.
  static Future<List<String>> loadPhrases({
    required String? classId,
    required String? remarkType,
  }) async {
    final c = _c;
    if (c == null) return [];
    if (classId == null && remarkType == null) return [];

    try {
      var q = c
          .from('exam_remark_phrases')
          .select('text, class_id, remark_type, sort_order')
          .eq('is_active', true);

      // `or` with `is.null` rather than two reads: PostgREST cannot express
      // "class_id = X or class_id is null" as two `eq` filters.
      if (classId != null) {
        q = q.or('class_id.eq.$classId,class_id.is.null');
      } else {
        q = q.isFilter('class_id', null);
      }
      if (remarkType != null) {
        q = q.or('remark_type.eq.$remarkType,remark_type.is.null');
      } else {
        q = q.isFilter('remark_type', null);
      }

      final rows = await q.order('sort_order').order('text');
      final ordered = [
        for (final r in rows)
          if (_strOrNull(r['class_id']) != null) r,
        for (final r in rows)
          if (_strOrNull(r['class_id']) == null) r,
      ];

      final seen = <String>{};
      final unique = <String>[];
      for (final r in ordered) {
        final text = _str(r['text']);
        final key = text.trim().toLowerCase();
        if (key.isEmpty || seen.contains(key)) continue;
        seen.add(key);
        unique.add(text);
      }
      return unique;
    } catch (e) {
      debugPrint('[exams] remark phrases read failed: $e');
      return [];
    }
  }

  /// One remark, saved as a new version.
  ///
  /// Through `exam_save_remark` (0108) rather than an insert: the next version
  /// number has to be read and written in one statement, or two teachers
  /// saving at the same moment both read version 1, both write version 2, and
  /// one of them gets a message about a unique index. 0571's
  /// `exam_may_remark()` is inside it and refuses a class that is not theirs.
  static Future<String?> saveRemark({
    required String examId,
    required String studentId,
    required String remarkType,
    required String text,
    String? subjectMapId,
  }) async {
    final c = _c;
    if (c == null) return 'This build has no database connection.';
    final trimmed = text.trim();
    // The database caps this at 600 and refuses a blank; both are restated so
    // the box can be marked rather than failing with a constraint name.
    if (trimmed.isEmpty) return 'A remark cannot be empty.';
    if (trimmed.length > 600) {
      return 'A remark is capped at 600 characters — this one is ${trimmed.length}.';
    }
    try {
      await c.rpc('exam_save_remark', params: {
        'p_exam_id': examId,
        'p_student_id': studentId,
        'p_remark_type': remarkType,
        'p_text': trimmed,
        'p_subject_map_id': subjectMapId,
      });

      // The trail — `saveRemark`'s own entity type, id and wording, for the
      // reason given on [saveMarks]: a remark rewritten on the phone used to
      // leave no audit row at all, so the trail answered "who changed this"
      // only for the browser. Best-effort: a refused line must not report a
      // saved remark as unsaved.
      try {
        await c.rpc('log_audit', params: {
          'p_action': 'update',
          'p_entity_type': 'exam_remark',
          'p_entity_id': studentId,
          'p_entity_label': null,
          'p_before': null,
          'p_after': null,
          'p_summary': '${remarkType.replaceAll('_', ' ')} remark saved',
          'p_ip': null,
          'p_user_agent': null,
          'p_school_id': null,
        });
      } catch (e) {
        debugPrint('[exams] the remark audit line was refused: $e');
      }
      return null;
    } catch (e) {
      return _sentence(e);
    }
  }

  /* ---- Saying what went wrong ------------------------------------------- */

  /// A number without a pointless `.0` — "out of 20", not "out of 20.0".
  static String tidy(double value) =>
      value == value.roundToDouble() ? value.round().toString() : value.toString();

  /// The database's own sentence, which is usually the right one.
  ///
  /// Every guard in the examination module RAISEs a sentence written for a
  /// teacher — "Marks for this subject have been approved and can no longer be
  /// changed" — and swallowing it for a generic "Could not save" is what makes
  /// a refusal look like a bug. Recorded in memory as `rpc-messages-are-
  /// swallowed`: the toast is the only thing most people ever see.
  static String _sentence(Object error) {
    if (error is PostgrestException) {
      final message = error.message.trim();
      if (message.isNotEmpty) return message;
      return 'The database refused that (${error.code ?? 'no code'}).';
    }
    return error.toString();
  }
}
