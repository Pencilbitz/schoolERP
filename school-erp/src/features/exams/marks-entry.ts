import { cache } from 'react';

import { fullName } from '@/lib/format';
import { signOn } from '@/lib/storage/signed';
import { applyStudentOrder } from '@/lib/students/order';
import { createClient } from '@/lib/supabase/server';
import { selectAll, selectAllIn } from '@/lib/supabase/select-all';
import type { ExamApprovalMode, ExamBatchStatus } from '@/types/database';

import type {
  GridActivity,
  GridCell,
  GridNode,
  GridRow,
} from '@/features/exams/activity-marks-grid';
import { loadExamEntryScope, mayKey } from '@/features/exams/entry-scope';
import { loadMarkContext } from '@/features/exams/marks-write';
import type { MarkRow } from '@/features/exams/marks-grid';

/**
 * Everything a marks-entry screen needs, loaded once, for either door.
 *
 * ── Why this is a module and not the page it grew in ──────────────────────
 * There are two ways into the same grid now. `/exams/<id>` is the exam-first
 * one — you already know which assessment, and you are choosing a class and a
 * subject within it. `/exams/marks` is the class-first one — a teacher who
 * knows the class in front of them and has to find which assessment it is for.
 *
 * They differ ONLY in what they ask before this point. What they load, what
 * they hand the grid, which roll a child appears on and which marks come back
 * are identical, and had to stay identical: two copies of "who takes this
 * elective" or "which batch is this section's" is two answers to a question
 * that has one, and the one that is wrong is the one nobody is looking at.
 *
 * So the pages are pickers and this is the loader.
 */

export interface MappedOption {
  /** `map:<subjectMapId>:<sectionId>` — what the picker puts in the URL. */
  value: string;
  label: string;
  mapId: string;
  classSubjectId: string;
  classId: string;
  sectionId: string | null;
  calcMethod: string;
  /** How many components count, when `calcMethod` is `best_of`. */
  bestOfN: number | null;
  /** 0194's formula and its range — set only when `calcMethod` is `custom`. */
  customFormula: string | null;
  customOutOf: number | null;
  subjectName: string;
  /** 0563 — whether this person may key it, or is only reading it. */
  keyable: boolean;
}

export interface LegacyOption {
  /** The bare `class_subjects` id, which is what the old links contain. */
  value: string;
  label: string;
  classId: string;
  sectionId: string | null;
  subjectName: string;
  maxMarks: number;
  passMarks: number | null;
  /** 0563 — whether this person may key it, or is only reading it. */
  keyable: boolean;
}

export interface MarksEntryData {
  mappedOptions: MappedOption[];
  legacyOptions: LegacyOption[];
  chosenMapped: MappedOption | null;
  chosenLegacy: LegacyOption | null;
  /** Filled only when a mapped subject is chosen. */
  activities: GridActivity[];
  activityNodes: GridNode[];
  activityRows: GridRow[];
  batchStatus: ExamBatchStatus;
  reviewNote: string | null;
  /** Filled only when a whole-paper subject is chosen. */
  legacyRows: MarkRow[];
  /** 0563 — whether the chosen subject is this person's to key. */
  keyable: boolean;
  /** The school's approval policy, so the grid draws the right buttons. */
  approvalMode: ExamApprovalMode;
}

/**
 * A class's active roll, with a usable photograph for each child, read once
 * per request.
 *
 * ── Why the faces, and why cached ─────────────────────────────────────────
 * The tile view keys marks against a face, as the attendance register does,
 * because a face is the fastest way to match a script to a child. But signing
 * photographs is a storage round trip, and the board opens up to eight
 * subjects for the SAME class and section, each of which used to read this
 * roll for itself. `cache` makes it one read and one signing per page load,
 * however many tabs are open. The per-subject narrowing below stays per
 * subject, because that part genuinely differs.
 */
const classRoll = cache(async (classId: string, sectionId: string | null) => {
  const supabase = await createClient();

  let roll = supabase
    .from('students')
    .select('id, first_name, last_name, admission_no, roll_no, photo_url')
    .eq('class_id', classId)
    .eq('status', 'active');
  if (sectionId) roll = roll.eq('section_id', sectionId);
  const { data } = await applyStudentOrder(roll);

  return signOn('student-docs', data ?? [], 'photo_url');
});

/**
 * The children to key marks for.
 *
 * ── Why an optional subject has a shorter roll ────────────────────────────
 * A class of forty may have twelve taking Sanskrit. Offering all forty a
 * Sanskrit box invites somebody to fill one in for a child who does not take
 * it — and a mark that exists is a mark that prints. `student_subjects` (0126)
 * is the single place that question is answered, so the grid, the importer and
 * the entry-status report all get the same roll.
 */
async function rollFor(classId: string, sectionId: string | null, classSubjectId?: string) {
  const supabase = await createClient();

  const students = await classRoll(classId, sectionId);
  if (!classSubjectId || students.length === 0) return students;

  const { data: allocation } = await supabase
    .from('class_subjects')
    .select('is_elective')
    .eq('id', classSubjectId)
    .maybeSingle();

  // A subject the whole class takes needs no filtering, and asking would be
  // one query per child for an answer that is always yes.
  if (!allocation?.is_elective) return students;

  const { data: enrolled } = await supabase
    .from('student_subjects')
    .select('student_id')
    .eq('class_subject_id', classSubjectId)
    .is('ends_on', null)
    .in('student_id', students.map((row) => row.id));

  const takes = new Set((enrolled ?? []).map((row) => row.student_id));
  return students.filter((row) => takes.has(row.id));
}

/**
 * The subjects one assessment can be keyed against, and the roll for whichever
 * one was picked.
 *
 * ── Why two kinds of subject are offered ──────────────────────────────────
 * A subject mapped into this assessment (0104) is keyed activity by activity
 * and totalled by the engine. A subject that was never mapped is keyed as one
 * whole paper against its timetable allocation, which is what every exam in
 * this product did before the examination module grew activities. Both are
 * offered, and which one a school sees is decided by whether they set the
 * assessment up — not by a migration that took the old screen away.
 *
 * `classId` narrows the list to one class, which is what the class-first door
 * needs and the exam-first one leaves undefined.
 */
export async function loadMarksEntry({
  examId,
  academicSessionId,
  subjectParam,
  classId,
}: {
  examId: string;
  academicSessionId: string;
  subjectParam?: string;
  classId?: string;
}): Promise<MarksEntryData> {
  const supabase = await createClient();
  const scope = await loadExamEntryScope();

  const [{ data: classes }, { data: sections }, { data: subjects }] = await Promise.all([
    supabase.from('classes').select('id, name').order('sort_order'),
    supabase.from('sections').select('id, class_id, name').order('sort_order'),
    supabase.from('subjects').select('id, name, is_graded').eq('is_active', true).order('name'),
  ]);

  const className = new Map((classes ?? []).map((row) => [row.id, row.name]));
  const sectionName = new Map((sections ?? []).map((row) => [row.id, row.name]));
  const subjectName = new Map((subjects ?? []).map((row) => [row.id, row.name]));

  /* ---- Mapped subjects, keyed activity by activity ----------------------- */

  let mapQuery = supabase
    .from('exam_subject_maps')
    .select('id, class_subject_id, class_id, calc_method, custom_formula, custom_out_of, best_of_n, sort_order')
    .eq('exam_id', examId)
    .order('sort_order');
  if (classId) mapQuery = mapQuery.eq('class_id', classId);

  const { data: maps } = await mapQuery;

  /**
   * The subject's name comes through the class-subject allocation to the ONE
   * subject list (0126). A mapping names an allocation, so the class and the
   * section travel with it and cannot disagree with the timetable.
   */
  const { data: mappedAllocations } = (maps ?? []).length
    ? await supabase
        .from('class_subjects')
        .select('id, subject_id, section_id')
        .in('id', (maps ?? []).map((row) => row.class_subject_id))
    : { data: [] };

  const allocationById = new Map((mappedAllocations ?? []).map((row) => [row.id, row]));

  const mappedOptions: MappedOption[] = [];
  for (const map of maps ?? []) {
    const allocation = allocationById.get(map.class_subject_id);
    const subject = allocation ? (subjectName.get(allocation.subject_id) ?? 'Subject') : 'Subject';

    // An allocation made for one section is examined for that section only;
    // a class-wide one offers every section the class has.
    const classSections = allocation?.section_id
      ? (sections ?? []).filter((row) => row.id === allocation.section_id)
      : (sections ?? []).filter((row) => row.class_id === map.class_id);
    const targets = classSections.length > 0 ? classSections : [null];

    for (const section of targets) {
      mappedOptions.push({
        value: `map:${map.id}:${section?.id ?? ''}`,
        label: [className.get(map.class_id) ?? 'Class', section?.name, '·', subject]
          .filter(Boolean)
          .join(' '),
        mapId: map.id,
        classSubjectId: map.class_subject_id,
        classId: map.class_id,
        sectionId: section?.id ?? null,
        calcMethod: map.calc_method,
        bestOfN: map.best_of_n ?? null,
        customFormula: map.custom_formula,
        customOutOf: map.custom_out_of === null ? null : Number(map.custom_out_of),
        subjectName: subject,
        keyable: mayKey(scope, map.class_subject_id, map.class_id, section?.id ?? null),
      });
    }
  }

  /* ---- Timetable allocations, keyed as one whole paper ------------------- */

  let allocationQuery = supabase
    .from('class_subjects')
    .select('id, class_id, section_id, subject_id, max_marks, pass_marks')
    .eq('academic_session_id', academicSessionId)
    .order('sort_order');
  if (classId) allocationQuery = allocationQuery.eq('class_id', classId);

  const { data: allocations } = await allocationQuery;

  const legacyOptions: LegacyOption[] = (allocations ?? []).map((row) => ({
    value: row.id,
    label: [
      className.get(row.class_id) ?? 'Class',
      row.section_id ? sectionName.get(row.section_id) : null,
      '·',
      subjectName.get(row.subject_id) ?? 'Subject',
    ]
      .filter(Boolean)
      .join(' '),
    classId: row.class_id,
    sectionId: row.section_id,
    subjectName: subjectName.get(row.subject_id) ?? 'Subject',
    maxMarks: Number(row.max_marks),
    passMarks: row.pass_marks === null ? null : Number(row.pass_marks),
    keyable: mayKey(scope, row.id, row.class_id, row.section_id),
  }));

  const chosenMapped = mappedOptions.find((row) => row.value === subjectParam) ?? null;
  const chosenLegacy = chosenMapped
    ? null
    : (legacyOptions.find((row) => row.value === subjectParam) ?? null);

  /* ---- The roll, and whatever is already keyed against it ---------------- */

  const mapped = chosenMapped
    ? await loadMappedGrid({
        mapId: chosenMapped.mapId,
        classId: chosenMapped.classId,
        sectionId: chosenMapped.sectionId,
        classSubjectId: chosenMapped.classSubjectId,
      })
    : null;

  const legacyRows = chosenLegacy
    ? await loadLegacyGrid({
        examId,
        classSubjectId: chosenLegacy.value,
        classId: chosenLegacy.classId,
        sectionId: chosenLegacy.sectionId,
      })
    : [];

  return {
    mappedOptions,
    legacyOptions,
    chosenMapped,
    chosenLegacy,
    activities: mapped?.activities ?? [],
    activityNodes: mapped?.nodes ?? [],
    activityRows: mapped?.rows ?? [],
    batchStatus: mapped?.batchStatus ?? 'draft',
    reviewNote: mapped?.reviewNote ?? null,
    legacyRows,
    keyable: chosenMapped?.keyable ?? chosenLegacy?.keyable ?? false,
    approvalMode: scope.approval.mode,
  };
}

/* -------------------------------------------------------------------------- */
/* One subject's grid — the part both doors and every tab share               */
/* -------------------------------------------------------------------------- */

export interface MappedGrid {
  activities: GridActivity[];
  nodes: GridNode[];
  rows: GridRow[];
  batchStatus: ExamBatchStatus;
  reviewNote: string | null;
}

/**
 * The columns, the roll and the marks for one mapped subject.
 *
 * Extracted so the single-subject doors and each of the board's tabs load a
 * subject the same way. There is exactly one answer to "which children take
 * this, what may be keyed against it, and what is already there", and this is
 * where it is given.
 */
export async function loadMappedGrid({
  mapId,
  classId,
  sectionId,
  classSubjectId,
}: {
  mapId: string;
  classId: string;
  sectionId: string | null;
  classSubjectId: string;
}): Promise<MappedGrid> {
  const supabase = await createClient();

  /**
   * Read through `loadMarkContext` rather than querying `exam_activities`
   * here, because 0192 made "what may be entered against this component" more
   * than a max mark: it is an entry mode plus the grades of whichever scale the
   * component resolves to. The grid must offer exactly what `writeActivityMarks`
   * will accept, and one function answering for both is the only way that stays
   * true.
   */
  const [context, students] = await Promise.all([
    loadMarkContext(mapId),
    rollFor(classId, sectionId, classSubjectId),
  ]);

  const nodes: GridNode[] = (context?.nodes ?? []).map((node) => ({
    id: node.id,
    parentId: node.parent_id,
    serialNo: node.serial_no,
    maxMarks: node.max_marks,
    convertsTo: node.converts_to,
    calcIncluded: node.calc_included,
  }));

  const activities: GridActivity[] = (context?.activities ?? []).map((row) => ({
    id: row.id,
    path: row.path,
    name: row.name,
    serialNo: row.serial_no,
    maxMarks: row.max_marks,
    convertsTo: row.converts_to,
    calcIncluded: row.calc_included,
    entryMode: row.entry_mode,
    grades: row.grades,
  }));

  const studentIds = students.map((row) => row.id);
  /**
   * One row per child PER ACTIVITY, which is what makes this the only read in
   * this file that can overflow.
   *
   * The roster reads and the plain `exam_marks` read are one row per child and
   * stay well inside the thousand-row ceiling. This one multiplies: a class of
   * three hundred with fifteen activities is four and a half thousand rows, of
   * which a thousand would arrive — and the grid would show blank cells for
   * every child after the cut, which a teacher would read as "not entered yet"
   * and enter again.
   */
  const keyed = await selectAllIn(
    studentIds,
    (chunk) =>
      supabase
        .from('exam_activity_marks')
        .select('student_id, activity_id, marks_obtained, presence, grade')
        .eq('subject_map_id', mapId)
        .in('student_id', chunk),
    { label: 'exam_activity_marks/mapped-grid' },
  );

  const byStudent = new Map<string, Record<string, GridCell>>();
  for (const row of keyed ?? []) {
    const cells = byStudent.get(row.student_id) ?? {};
    cells[row.activity_id] = {
      marks: row.marks_obtained === null ? null : Number(row.marks_obtained),
      presence: row.presence,
      grade: row.grade,
    };
    byStudent.set(row.student_id, cells);
  }

  const rows: GridRow[] = students.map((student) => ({
    studentId: student.id,
    name: fullName(student.first_name, student.last_name),
    rollNo: student.roll_no,
    admissionNo: student.admission_no,
    photoUrl: student.photo_url,
    cells: byStudent.get(student.id) ?? {},
  }));

  // The batch for this exact section, falling back to a whole-class one.
  const { data: batches } = await supabase
    .from('exam_mark_batches')
    .select('status, review_note, section_id')
    .eq('subject_map_id', mapId);

  const batch =
    (batches ?? []).find((row) => row.section_id === sectionId) ??
    (batches ?? []).find((row) => row.section_id === null) ??
    null;

  return {
    activities,
    nodes,
    rows,
    batchStatus: batch?.status ?? 'draft',
    reviewNote: batch?.review_note ?? null,
  };
}

/** The roll and the one mark each for a subject keyed as a whole paper. */
export async function loadLegacyGrid({
  examId,
  classSubjectId,
  classId,
  sectionId,
}: {
  examId: string;
  classSubjectId: string;
  classId: string;
  sectionId: string | null;
}): Promise<MarkRow[]> {
  const supabase = await createClient();
  const students = await rollFor(classId, sectionId, classSubjectId);

  /*
   * One row per student taking this subject in this class, so the ceiling is a
   * class of a thousand — reachable in a large school where a grade is not split
   * into sections, and nowhere near it in the fixtures here.
   *
   * Paged anyway, because of what the failure looks like rather than how likely
   * it is. `byStudent` below turns a missing row into a BLANK BOX beside a child
   * whose mark is already saved, so the mark is either keyed a second time or
   * the blank is saved over the real one. This ceiling costs marks, not
   * milliseconds — and under it, `selectAll` returns on the first short page and
   * costs a single round trip.
   *
   * (Measured 2026-09-18: the largest `exam_marks` group in this database is 360
   * rows, but those carry `class_subject_id = null` and so cannot come back from
   * this query at all — see the NULL subject-map problem. They are not evidence
   * about this read either way.)
   */
  const marks = await selectAll<{
    student_id: string;
    marks_obtained: number | string | null;
    is_absent: boolean | null;
  }>(
    () =>
      supabase
        .from('exam_marks')
        .select('student_id, marks_obtained, is_absent')
        .eq('exam_id', examId)
        .eq('class_subject_id', classSubjectId),
    { orderBy: 'student_id', label: 'exams.marksGrid' },
  );

  const byStudent = new Map(marks.map((row) => [row.student_id, row]));
  return students.map((student) => {
    const mark = byStudent.get(student.id);
    return {
      studentId: student.id,
      name: fullName(student.first_name, student.last_name),
      rollNo: student.roll_no,
      admissionNo: student.admission_no,
      photoUrl: student.photo_url,
      marks: mark && mark.marks_obtained !== null ? Number(mark.marks_obtained) : null,
      isAbsent: mark?.is_absent ?? false,
    };
  });
}

/* -------------------------------------------------------------------------- */
/* The class-first board: one class, one section, several subjects            */
/* -------------------------------------------------------------------------- */

/**
 * A subject offered to the multi-select on `/exams/marks`.
 *
 * ── Why the section is no longer part of the value ────────────────────────
 * `loadMarksEntry` fans a mapping out into one option per section, so
 * "6 B · Mathematics" and "6 C · Mathematics" are separate entries in one list
 * and the person choosing answers two questions through one control. The board
 * asks the section ONCE, above the subject list, which is how a teacher holds
 * it: the scripts in front of them are 6B's, and 6B is true of every subject on
 * the pile.
 *
 * An allocation made for a single section (0126) is the exception that has to
 * survive: its section is a property of the subject, not a choice, so it is
 * carried on the option and the filter above only decides whether it is
 * offered at all.
 */
export interface BoardOption {
  /** `map:<subjectMapId>` or `cs:<classSubjectId>` — what the URL carries. */
  value: string;
  subjectName: string;
  /** Set when the allocation belongs to one section rather than the class. */
  fixedSectionId: string | null;
  kind: 'mapped' | 'legacy';
  /** Whether the assessment has any columns set up for it yet. */
  columns: number;
  /**
   * 0563 — whether THIS person may key it. Offered either way, because a
   * subject teacher checking whether the class teacher has done Maths yet is a
   * reasonable thing to want, and a subject that simply vanishes reads as a
   * setup problem. The grid opens read-only instead.
   */
  keyable: boolean;
}

export interface BoardSection {
  id: string;
  name: string;
}

/**
 * Every subject one assessment can be keyed against for one class, and the
 * sections that class has.
 *
 * Deliberately cheap: it is what the filter bar needs to draw itself, and it
 * runs on every view of the screen whether or not a subject has been picked.
 * The rolls and the marks are `loadMarksBoard`'s job, and only for the subjects
 * actually chosen.
 */
export async function listBoardSubjects({
  examId,
  classId,
  academicSessionId,
}: {
  examId: string;
  classId: string;
  academicSessionId: string;
}): Promise<{ options: BoardOption[]; sections: BoardSection[] }> {
  const supabase = await createClient();
  const scope = await loadExamEntryScope();

  const [{ data: sections }, { data: subjects }, { data: maps }] = await Promise.all([
    supabase.from('sections').select('id, name').eq('class_id', classId).order('sort_order'),
    supabase.from('subjects').select('id, name').eq('is_active', true).order('name'),
    supabase
      .from('exam_subject_maps')
      .select('id, class_subject_id, sort_order')
      .eq('exam_id', examId)
      .eq('class_id', classId)
      .order('sort_order'),
  ]);

  const subjectName = new Map((subjects ?? []).map((row) => [row.id, row.name]));

  /**
   * The allocations for this class.
   *
   * Filtered by CLASS and session — a class's allocations are the class's, and
   * filtering them by the session alone brought back every other class's too.
   */
  const { data: allocations } = await supabase
    .from('class_subjects')
    .select('id, subject_id, section_id, sort_order')
    .eq('class_id', classId)
    .eq('academic_session_id', academicSessionId)
    .order('sort_order');

  const allocationById = new Map((allocations ?? []).map((row) => [row.id, row]));

  /**
   * How many columns each mapping has, so an option can say "not set up yet"
   * rather than opening a tab with no boxes in it. One query for every mapping
   * at once — a school with twelve subjects would otherwise make twelve round
   * trips to draw a list.
   */
  const { data: columnRows } = (maps ?? []).length
    ? await supabase
        .from('exam_activities')
        .select('subject_map_id')
        .in('subject_map_id', (maps ?? []).map((row) => row.id))
    : { data: [] };

  const columnCount = new Map<string, number>();
  for (const row of columnRows ?? []) {
    columnCount.set(row.subject_map_id, (columnCount.get(row.subject_map_id) ?? 0) + 1);
  }

  const options: BoardOption[] = [];
  const mappedAllocations = new Set<string>();

  for (const map of maps ?? []) {
    const allocation = allocationById.get(map.class_subject_id);
    mappedAllocations.add(map.class_subject_id);
    options.push({
      value: `map:${map.id}`,
      subjectName: allocation ? (subjectName.get(allocation.subject_id) ?? 'Subject') : 'Subject',
      fixedSectionId: allocation?.section_id ?? null,
      kind: 'mapped',
      columns: columnCount.get(map.id) ?? 0,
      keyable: mayKey(scope, map.class_subject_id, classId, allocation?.section_id ?? null),
    });
  }

  /*
    An allocation the assessment never mapped is still keyable, as one whole
    paper — the lineage every exam in this product used before activities
    existed. One that IS mapped is not offered twice: the same subject under two
    headings is a choice between two things that look identical and write to
    different tables, and nothing on screen would say which.
  */
  for (const allocation of allocations ?? []) {
    if (mappedAllocations.has(allocation.id)) continue;
    options.push({
      value: `cs:${allocation.id}`,
      subjectName: subjectName.get(allocation.subject_id) ?? 'Subject',
      fixedSectionId: allocation.section_id,
      kind: 'legacy',
      columns: 1,
      keyable: mayKey(scope, allocation.id, classId, allocation.section_id),
    });
  }

  return { options, sections: sections ?? [] };
}

export interface BoardSubject {
  value: string;
  kind: 'mapped' | 'legacy';
  subjectName: string;
  /** The section this one is actually keyed for — the filter, or its own. */
  sectionId: string | null;
  /** Mapped subjects only; empty string on a legacy one. */
  mapId: string;
  calcMethod: string;
  /** How many components count, when `calcMethod` is `best_of`. */
  bestOfN: number | null;
  /** 0194's formula and its range — set only when `calcMethod` is `custom`. */
  customFormula: string | null;
  customOutOf: number | null;
  activities: GridActivity[];
  nodes: GridNode[];
  rows: GridRow[];
  batchStatus: ExamBatchStatus;
  reviewNote: string | null;
  /** Legacy subjects only; empty string on a mapped one. */
  classSubjectId: string;
  maxMarks: number;
  passMarks: number | null;
  legacyRows: MarkRow[];
  /** How many children on this roll already have something against them. */
  keyed: number;
  total: number;
  /** 0563 — whether this person may key it, or is only reading it. */
  keyable: boolean;
}

/** How many tabs may be open at once — see `loadMarksBoard`. */
export const BOARD_SUBJECT_LIMIT = 8;

/**
 * The chosen subjects, each with its roll and whatever is already keyed.
 *
 * ── Why every chosen subject is loaded, not just the open tab ──────────────
 * The tabs hold unsaved work. A teacher keys 6B's English, taps Maths, keys
 * half of it, then goes back to correct an English mark — and if a tab were a
 * navigation, the first two would be gone. So the tabs are one screen: every
 * grid is mounted, one is shown, and each keeps its own draft and its own Save.
 * That is also what lets an inactive tab carry a count of what is unsaved
 * inside it, which is the only warning anyone gets before closing the page.
 *
 * The cost is real and bounded — one subject's context and roll per tab — so
 * the picker stops at `BOARD_SUBJECT_LIMIT` rather than letting somebody choose
 * twenty and wait for all of them.
 */
export async function loadMarksBoard({
  examId,
  classId,
  sectionId,
  chosen,
}: {
  examId: string;
  classId: string;
  sectionId: string | null;
  chosen: BoardOption[];
}): Promise<BoardSubject[]> {
  if (chosen.length === 0) return [];

  const supabase = await createClient();

  const mapIds = chosen
    .filter((option) => option.kind === 'mapped')
    .map((option) => option.value.slice(4));

  const allocationIds = chosen
    .filter((option) => option.kind === 'legacy')
    .map((option) => option.value.slice(3));

  const [{ data: maps }, { data: allocations }] = await Promise.all([
    mapIds.length
      ? supabase
          .from('exam_subject_maps')
          .select('id, class_subject_id, class_id, calc_method, custom_formula, custom_out_of, best_of_n')
          .in('id', mapIds)
      : Promise.resolve({
          data: [] as {
            id: string;
            class_subject_id: string;
            class_id: string;
            calc_method: string;
            custom_formula: string | null;
            custom_out_of: number | null;
            best_of_n: number | null;
          }[],
        }),
    allocationIds.length
      ? supabase
          .from('class_subjects')
          .select('id, class_id, section_id, max_marks, pass_marks')
          .in('id', allocationIds)
      : Promise.resolve({ data: [] as { id: string; class_id: string; section_id: string | null; max_marks: number; pass_marks: number | null }[] }),
  ]);

  /*
    Keyed by id, and only for rows belonging to the class that was asked for.
    The page already narrows the options to this class, so a mapping from
    another one can only arrive through a hand-edited `subjects` parameter —
    and the grid it would render carries the right heading over the wrong roll,
    which is the one failure on this screen nobody would catch by looking.
  */
  const mapById = new Map(
    (maps ?? []).filter((row) => row.class_id === classId).map((row) => [row.id, row]),
  );
  const allocationById = new Map(
    (allocations ?? []).filter((row) => row.class_id === classId).map((row) => [row.id, row]),
  );

  /*
    The tabs load together rather than one after another. Eight subjects loaded
    in sequence is eight round trips of latency stacked end to end, and the
    person is looking at a spinner for all of it — they are independent
    questions and are asked as such.
  */
  const loaded = await Promise.all(
    chosen.map(async (option): Promise<BoardSubject | null> => {
      // A section-bound allocation is keyed for ITS section whatever the filter
      // above says; a class-wide one follows the filter.
      const effectiveSection = option.fixedSectionId ?? sectionId;

      if (option.kind === 'mapped') {
        const map = mapById.get(option.value.slice(4));
        if (!map) return null;

        const grid = await loadMappedGrid({
          mapId: map.id,
          classId: map.class_id,
          sectionId: effectiveSection,
          classSubjectId: map.class_subject_id,
        });

        const keyed = grid.rows.filter((row) =>
          grid.activities.some((activity) => {
            const cell = row.cells[activity.id];
            return cell && (cell.presence !== 'present' || cell.marks !== null || cell.grade !== null);
          }),
        ).length;

        return {
          value: option.value,
          kind: 'mapped',
          subjectName: option.subjectName,
          sectionId: effectiveSection,
          mapId: map.id,
          calcMethod: map.calc_method,
          bestOfN: map.best_of_n ?? null,
          customFormula: map.custom_formula,
          customOutOf: map.custom_out_of === null ? null : Number(map.custom_out_of),
          activities: grid.activities,
          nodes: grid.nodes,
          rows: grid.rows,
          batchStatus: grid.batchStatus,
          reviewNote: grid.reviewNote,
          classSubjectId: map.class_subject_id,
          maxMarks: 0,
          passMarks: null,
          legacyRows: [],
          keyed,
          total: grid.rows.length,
          keyable: option.keyable,
        };
      }

      const allocation = allocationById.get(option.value.slice(3));
      if (!allocation) return null;

      const legacyRows = await loadLegacyGrid({
        examId,
        classSubjectId: allocation.id,
        classId: allocation.class_id,
        sectionId: effectiveSection,
      });

      return {
        value: option.value,
        kind: 'legacy',
        subjectName: option.subjectName,
        sectionId: effectiveSection,
        mapId: '',
        calcMethod: 'total',
        bestOfN: null,
        customFormula: null,
        customOutOf: null,
        activities: [],
        nodes: [],
        rows: [],
        batchStatus: 'draft',
        reviewNote: null,
        classSubjectId: allocation.id,
        maxMarks: Number(allocation.max_marks),
        passMarks: allocation.pass_marks === null ? null : Number(allocation.pass_marks),
        legacyRows,
        keyed: legacyRows.filter((row) => row.isAbsent || row.marks !== null).length,
        total: legacyRows.length,
        keyable: option.keyable,
      };
    }),
  );

  return loaded.filter((row): row is BoardSubject => row !== null);
}
