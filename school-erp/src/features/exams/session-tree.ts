import 'server-only';

import type { ExamClass, ExamListRow, ExamTerm } from '@/features/exams/exam-manager';
import { getAcademicYear } from '@/lib/academic-year';
import { selectAll } from '@/lib/supabase/select-all';
import { createClient } from '@/lib/supabase/server';
import type { ExamAssessmentType, ExamStatus } from '@/types/database';

/**
 * One session's examination tree — its terms, its assessments, and what each
 * assessment examines.
 *
 * ── Why this is not inline in the page ────────────────────────────────────
 * Two screens read the same shape now: the list files it under its terms, the
 * hierarchy draws it as a tree. They must not disagree about what "the classes
 * this assessment examines" means — a class filter finding an assessment the
 * tree does not draw under that class is worse than either screen lacking the
 * feature. One loader, one answer.
 */
export interface ExamSession {
  ready: boolean;
  sessionName: string;
  sessionStart: string | null;
  sessionEnd: string | null;
  exams: ExamListRow[];
  terms: ExamTerm[];
  classes: ExamClass[];
  /** Every session, so an assessment can be copied into next year. §55. */
  sessions: { id: string; name: string }[];
  currentSessionId: string;
}

const EMPTY: ExamSession = {
  ready: false,
  sessionName: '',
  sessionStart: null,
  sessionEnd: null,
  exams: [],
  terms: [],
  classes: [],
  sessions: [],
  currentSessionId: '',
};

/**
 * Every subject map of these assessments, in pages.
 *
 * ── Why this cannot be one select ─────────────────────────────────────────
 * PostgREST caps an unranged select at a thousand rows, and this table is
 * assessments × classes × subjects: a secondary running eight assessments over
 * twelve classes of ten subjects is 960 rows, and the ninth assessment silently
 * falls off the end. It does not fail — it returns a thousand rows and a page
 * that says an assessment examines no classes at all, which is a state the list
 * draws in words ("No classes mapped yet") and a reader would believe.
 *
 * The same cap is what 0356 moved the mark tallies into the database to escape.
 * These rows are the structure rather than the marks, so they stay proportional
 * to the timetable and paging them is enough.
 */
async function readAllSubjectMaps(
  supabase: Awaited<ReturnType<typeof createClient>>,
  examIds: string[],
): Promise<{ data: { exam_id: string; class_id: string | null }[] }> {
  const PAGE = 1000;
  const rows: { exam_id: string; class_id: string | null }[] = [];

  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('exam_subject_maps')
      .select('exam_id, class_id')
      .in('exam_id', examIds)
      // Paging an unordered select can hand back the same row twice and skip
      // another, which here would miscount what an assessment was built for.
      .order('id')
      .range(from, from + PAGE - 1);

    if (error || !data) break;
    rows.push(...data);
    if (data.length < PAGE) break;
  }

  return { data: rows };
}

export async function loadExamSession(): Promise<ExamSession> {
  const year = await getAcademicYear();
  if (!year.selected) return EMPTY;

  const supabase = await createClient();

  const [{ data: exams }, { data: terms }, { data: classes }] = await Promise.all([
    supabase
      .from('exams')
      .select(
        'id, name, code, starts_on, ends_on, weightage, status, published_on, term_id, assessment_type, sort_order, remark_types, default_entry_mode, default_grade_scale_id',
      )
      .eq('academic_session_id', year.selected.id)
      .order('starts_on', { nullsFirst: false })
      .order('name'),
    supabase
      .from('terms')
      .select('id, name, code, start_date, end_date, weightage, is_active, sort_order')
      .eq('academic_session_id', year.selected.id)
      .order('sort_order')
      .order('start_date', { nullsFirst: false })
      .order('name'),
    supabase
      .from('classes')
      .select('id, name')
      .eq('academic_session_id', year.selected.id)
      .order('sort_order')
      .order('name'),
  ]);

  const ids = (exams ?? []).map((row) => row.id);
  const [{ data: tallies }, { data: maps }] = ids.length
    ? await Promise.all([
        /**
         * How much is keyed against each assessment, counted in the database.
         *
         * ── Why not read the marks and count them here ────────────────────
         * That is what this did, and PostgREST caps an unranged select at a
         * thousand rows — so DEMO's third assessment reported 280 of its 360
         * marks and nobody could tell from the screen. Paging would fix the
         * number and stream a secondary's whole year into Node to draw a list
         * of five rows. `exam_session_mark_counts` (0356) returns one row per
         * assessment per class instead, which is proportional to the
         * timetable. It is SECURITY INVOKER, so a class teacher's figures
         * describe their own classes, exactly as before.
         */
        supabase.rpc('exam_session_mark_counts', { p_session_id: year.selected.id }),
        /**
         * Which classes each assessment examines.
         *
         * `exam_subject_maps` is the structure — the classes it was BUILT for —
         * and it is the answer for every assessment set up through the wizard.
         * It is not the whole answer: a paper marked as one whole paper writes
         * `exam_marks.class_subject_id` and no map row at all. A class filter
         * that read only the structure would miss those, so the tallies' own
         * class column is unioned in below.
         */
        readAllSubjectMaps(supabase, ids),
      ])
    : [{ data: [] }, { data: [] }];

  const counted = new Map<string, { marks: number; subjects: number }>();
  for (const row of tallies ?? []) {
    const entry = counted.get(row.exam_id) ?? { marks: 0, subjects: 0 };
    entry.marks += Number(row.marks);
    // A subject map belongs to one class, so the per-class distincts add up.
    entry.subjects += Number(row.subjects);
    counted.set(row.exam_id, entry);
  }

  /**
   * How many subject-classes the assessment was BUILT to examine.
   *
   * The denominator the list had been missing. "8 subjects entered" is a figure
   * nobody can act on without knowing whether the assessment has eight subjects
   * or eighteen — and "not built yet" and "built and untouched" are the two
   * states an exam cell most needs to tell apart in September, and they looked
   * identical while the only number on the row was the one that is zero in both.
   *
   * One map row is one subject in one class, which is the same unit the tally's
   * `subjects` counts, so the two divide.
   */
  const planned = new Map<string, number>();
  for (const row of maps ?? []) planned.set(row.exam_id, (planned.get(row.exam_id) ?? 0) + 1);

  const classesOfExam = new Map<string, Set<string>>();
  const noteClass = (examId: string, classId: string | null | undefined) => {
    if (!classId) return;
    const bucket = classesOfExam.get(examId) ?? new Set<string>();
    bucket.add(classId);
    classesOfExam.set(examId, bucket);
  };
  for (const row of maps ?? []) noteClass(row.exam_id, row.class_id);
  for (const row of tallies ?? []) noteClass(row.exam_id, row.class_id);

  const termList: ExamTerm[] = (terms ?? []).map((row, index) => ({
    id: row.id,
    name: row.name,
    code: row.code,
    startDate: row.start_date,
    endDate: row.end_date,
    weightage: Number(row.weightage),
    isActive: row.is_active,
    order: index,
  }));

  const termById = new Map(termList.map((term) => [term.id, term]));
  const classList: ExamClass[] = (classes ?? []).map((row) => ({ id: row.id, name: row.name }));
  const classOrder = new Map(classList.map((row, index) => [row.id, index]));

  const rows: ExamListRow[] = (exams ?? []).map((exam) => ({
    id: exam.id,
    name: exam.name,
    code: exam.code,
    startsOn: exam.starts_on,
    endsOn: exam.ends_on,
    weightage: Number(exam.weightage),
    status: exam.status as ExamStatus,
    publishedOn: exam.published_on,
    termId: exam.term_id,
    /* A term id that resolves to nothing is not a case this session can
       produce — `term_id` is non-null and scoped to the same session — but the
       screens have to draw SOMETHING for a row they cannot file, so they say so
       rather than dropping the assessment out of sight. */
    termName: termById.get(exam.term_id)?.name ?? 'Unfiled',
    termIsActive: termById.get(exam.term_id)?.isActive ?? true,
    assessmentType: (exam.assessment_type as ExamAssessmentType | null) ?? null,
    sortOrder: exam.sort_order ?? 0,
    remarkTypes: exam.remark_types ?? [],
    defaultEntryMode: exam.default_entry_mode,
    defaultGradeScaleId: exam.default_grade_scale_id,
    classIds: [...(classesOfExam.get(exam.id) ?? [])].sort(
      (a, b) => (classOrder.get(a) ?? 999) - (classOrder.get(b) ?? 999),
    ),
    subjectsEntered: counted.get(exam.id)?.subjects ?? 0,
    /* A subject marked as one whole paper leaves marks and no map row, so what
       is keyed can genuinely exceed what was built. The larger of the two is
       the only honest denominator — a bar reading 11/8 is a bug on the face of
       it, and the reader loses nothing by seeing 11/11. */
    subjectsPlanned: Math.max(planned.get(exam.id) ?? 0, counted.get(exam.id)?.subjects ?? 0),
    marks: counted.get(exam.id)?.marks ?? 0,
  }));

  return {
    ready: true,
    sessionName: year.selected.name,
    sessionStart: year.selected.start_date,
    sessionEnd: year.selected.end_date,
    exams: rows,
    terms: termList,
    classes: classList,
    sessions: year.years.map((option) => ({ id: option.id, name: option.name })),
    currentSessionId: year.selected.id,
  };
}

/* -------------------------------------------------------------------------- */
/* The fourth level — what one class is actually examined on                  */
/* -------------------------------------------------------------------------- */

/**
 * One subject under one assessment, for one class.
 *
 * `outOf` and `columns` are the rubric: what the paper is marked out of and,
 * where the assessment is split, what each piece is worth. A subject that is
 * one whole paper has no columns and takes its total from the marks themselves.
 */
/**
 * One column of a subject — an `exam_activities` row.
 *
 * Carried whole because the panel edits it in place, and `examActivitySchema`
 * validates the WHOLE row: a form that posted only the two fields it shows
 * would blank a component's pass mark the first time anybody renamed it.
 */
export interface SubjectColumn {
  id: string;
  name: string;
  serialNo: number;
  maxMarks: number;
  minPassMarks: number | null;
  convertsTo: number | null;
  entryMode: string | null;
  gradeScaleId: string | null;
  calcIncluded: boolean;
  /** 0327 again, one level down: a marked column cannot be deleted. */
  markCount: number;
}

export interface SubjectLeaf {
  examId: string;
  key: string;
  /** The `exam_subject_maps` row, when there is one. Null means marks-only. */
  mapId: string | null;
  allocationId: string;
  /**
   * Where it sits in THIS assessment — `exam_subject_maps.sort_order`, which is
   * what the sequence controls write and `exam_reorder_subject_maps` renumbers.
   *
   * Not the class's subject order, which is what this list was first sorted by:
   * the two agree until somebody presses Move up, and then the write lands, the
   * RPC renumbers, the page refreshes — and nothing moves, because the sort was
   * reading a column the button never touches. Null for a marks-only subject,
   * which has no row to carry a position.
   */
  sortOrder: number | null;
  name: string;
  code: string | null;
  entryMode: string | null;
  passMarks: number | null;
  outOf: number | null;
  countsToTotal: boolean;
  gradeScaleId: string | null;
  /**
   * The rest of the calculation rule, carried so the edit panel can send it
   * back untouched. `subjectMapSchema` validates the WHOLE row, so a form that
   * posted only the two fields it shows would silently blank a school's
   * best-of-3 rule the first time anybody changed a grading scale.
   */
  calcMethod: string;
  bestOfN: number | null;
  customFormula: string | null;
  customOutOf: number | null;
  columns: SubjectColumn[];
  /**
   * How many marks stand against this subject.
   *
   * The number that decides whether it may be removed. 0327 makes the database
   * refuse to delete a marked row, so a screen that offers the button anyway is
   * a screen whose buttons fail — the count comes down with the row and the UI
   * simply does not offer it.
   */
  markCount: number;
  /**
   * Where this subject is known from.
   *
   * `structure` is an `exam_subject_maps` row — the assessment was built to
   * examine it. `marks` is a subject that has marks against it and no map row
   * at all, which is what a paper keyed as one whole paper leaves behind. Both
   * are real; only the first can say what its columns are, and only the first
   * can be edited here.
   */
  source: 'structure' | 'marks';
}

/** A subject the class takes that this assessment does not yet examine. */
export interface UnmappedSubject {
  allocationId: string;
  name: string;
  code: string | null;
}

export interface ClassSubjects {
  subjects: Record<string, SubjectLeaf[]>;
  unmapped: Record<string, UnmappedSubject[]>;
}

/**
 * What one class sits, under every assessment of the session.
 *
 * ── Why this is a second query and not part of `loadExamSession` ──────────
 * The tree's first three levels are the session: a dozen terms and a hundred
 * assessments at the very outside. This level is assessments × classes ×
 * subjects, which for a secondary school running eight assessments across
 * twelve classes of ten subjects is a thousand rows to draw six of. Scoping it
 * to the one class the reader asked for is what keeps it a page and not a
 * report — and it is why the class lives in the URL rather than in component
 * state: the server has to know it before it queries.
 */
export async function loadClassSubjects(
  sessionId: string,
  classId: string,
  examIds: string[],
): Promise<ClassSubjects> {
  const empty: ClassSubjects = { subjects: {}, unmapped: {} };
  if (!classId || examIds.length === 0) return empty;

  const supabase = await createClient();

  const { data: allocations } = await supabase
    .from('class_subjects')
    .select('id, subject_id, sort_order')
    .eq('class_id', classId)
    .order('sort_order');

  const allocationRows = allocations ?? [];
  if (allocationRows.length === 0) return empty;

  const [{ data: maps }, marks, { data: subjects }] = await Promise.all([
    supabase
      .from('exam_subject_maps')
      .select(
        'id, exam_id, class_subject_id, entry_mode, pass_marks, sort_order, counts_to_total, grade_scale_id, calc_method, best_of_n, custom_formula, custom_out_of',
      )
      .in('exam_id', examIds)
      .eq('class_id', classId)
      .order('sort_order'),
    /*
     * Every mark across every assessment in the session — students × subjects ×
     * exams. This feeds the tree's "is anything entered here" counts, so a
     * truncated read does not shorten a list: it reports a subject as EMPTY
     * that a teacher has already filled in.
     */
    selectAll<{
      exam_id: string;
      class_subject_id: string | null;
      subject_map_id: string | null;
      max_marks: number;
    }>(
      () =>
        supabase
          .from('exam_marks')
          .select('exam_id, class_subject_id, subject_map_id, max_marks')
          .in('exam_id', examIds)
          .in(
            'class_subject_id',
            allocationRows.map((row) => row.id),
          ),
      { label: 'exam_marks/session-tree' },
    ),
    supabase
      .from('subjects')
      .select('id, name, code')
      .in('id', [...new Set(allocationRows.map((row) => row.subject_id))]),
  ]);

  const mapRows = maps ?? [];
  const mapIds = mapRows.map((row) => row.id);

  /**
   * A subject can be marked either way — column by column into
   * `exam_activity_marks`, or as one whole paper into `exam_marks` — and both
   * make it undeletable. Counting only one of them would offer a Remove button
   * that the database then refuses.
   */
  const [{ data: activities }, activityMarks] = mapIds.length
    ? await Promise.all([
        supabase
          .from('exam_activities')
          .select(
            'id, subject_map_id, name, serial_no, max_marks, min_pass_marks, converts_to, entry_mode, grade_scale_id, calc_included',
          )
          .in('subject_map_id', mapIds)
          .order('serial_no'),
        selectAll<{ subject_map_id: string; activity_id: string }>(
          () =>
            supabase
              .from('exam_activity_marks')
              .select('subject_map_id, activity_id')
              .in('subject_map_id', mapIds),
          { label: 'exam_activity_marks/session-tree' },
        ),
      ])
    : [{ data: [] }, []];

  const subjectById = new Map((subjects ?? []).map((row) => [row.id, row]));
  const allocationById = new Map(allocationRows.map((row) => [row.id, row]));

  const marksOfActivity = new Map<string, number>();
  const marksOfMap = new Map<string, number>();
  for (const row of activityMarks ?? []) {
    marksOfMap.set(row.subject_map_id, (marksOfMap.get(row.subject_map_id) ?? 0) + 1);
    if (row.activity_id) {
      marksOfActivity.set(row.activity_id, (marksOfActivity.get(row.activity_id) ?? 0) + 1);
    }
  }

  const columnsOfMap = new Map<string, SubjectColumn[]>();
  for (const row of activities ?? []) {
    const bucket = columnsOfMap.get(row.subject_map_id) ?? [];
    bucket.push({
      id: row.id,
      name: row.name,
      serialNo: row.serial_no,
      maxMarks: Number(row.max_marks),
      minPassMarks: row.min_pass_marks === null ? null : Number(row.min_pass_marks),
      convertsTo: row.converts_to === null ? null : Number(row.converts_to),
      entryMode: row.entry_mode,
      gradeScaleId: row.grade_scale_id,
      calcIncluded: row.calc_included,
      markCount: marksOfActivity.get(row.id) ?? 0,
    });
    columnsOfMap.set(row.subject_map_id, bucket);
  }

  const paperMarks = new Map<string, { count: number; outOf: number | null }>();
  for (const row of marks ?? []) {
    if (!row.class_subject_id) continue;
    const key = `${row.exam_id}:${row.class_subject_id}`;
    const entry = paperMarks.get(key) ?? { count: 0, outOf: null };
    entry.count += 1;
    if (entry.outOf === null && row.max_marks !== null) entry.outOf = Number(row.max_marks);
    paperMarks.set(key, entry);
  }

  const subjectsOut: Record<string, SubjectLeaf[]> = {};
  /* Keyed on exam AND allocation so the union below cannot list a subject
     twice — an assessment can have both a map row and whole-paper marks. */
  const seen = new Set<string>();
  const mappedByExam = new Map<string, Set<string>>();

  const push = (
    examId: string,
    allocationId: string,
    leaf: Omit<SubjectLeaf, 'examId' | 'key' | 'allocationId'>,
  ) => {
    const key = `${examId}:${allocationId}`;
    if (seen.has(key)) return;
    seen.add(key);
    (subjectsOut[examId] ??= []).push({ ...leaf, examId, key, allocationId });
  };

  for (const row of mapRows) {
    const allocation = allocationById.get(row.class_subject_id);
    const subject = allocation ? subjectById.get(allocation.subject_id) : undefined;
    const columns = columnsOfMap.get(row.id) ?? [];
    const paper = paperMarks.get(`${row.exam_id}:${row.class_subject_id}`);

    const bucket = mappedByExam.get(row.exam_id) ?? new Set<string>();
    bucket.add(row.class_subject_id);
    mappedByExam.set(row.exam_id, bucket);

    push(row.exam_id, row.class_subject_id, {
      mapId: row.id,
      sortOrder: row.sort_order ?? 0,
      name: subject?.name ?? 'Subject',
      code: subject?.code ?? null,
      entryMode: row.entry_mode,
      passMarks: row.pass_marks === null ? null : Number(row.pass_marks),
      // What the subject is out of is the sum of what its columns convert to,
      // falling back to what they are marked out of — the same rule the
      // recalculation uses when it totals a split subject.
      outOf: columns.length
        ? columns.reduce((total, column) => total + (column.convertsTo ?? column.maxMarks), 0)
        : (paper?.outOf ?? null),
      countsToTotal: row.counts_to_total,
      gradeScaleId: row.grade_scale_id,
      calcMethod: row.calc_method,
      bestOfN: row.best_of_n === null ? null : Number(row.best_of_n),
      customFormula: row.custom_formula,
      customOutOf: row.custom_out_of === null ? null : Number(row.custom_out_of),
      columns,
      markCount: (marksOfMap.get(row.id) ?? 0) + (paper?.count ?? 0),
      source: 'structure',
    });
  }

  for (const row of marks ?? []) {
    if (!row.class_subject_id) continue;
    const allocation = allocationById.get(row.class_subject_id);
    const subject = allocation ? subjectById.get(allocation.subject_id) : undefined;
    const paper = paperMarks.get(`${row.exam_id}:${row.class_subject_id}`);
    push(row.exam_id, row.class_subject_id, {
      mapId: null,
      sortOrder: null,
      name: subject?.name ?? 'Subject',
      code: subject?.code ?? null,
      entryMode: null,
      passMarks: null,
      outOf: paper?.outOf ?? null,
      countsToTotal: true,
      gradeScaleId: null,
      calcMethod: 'sum',
      bestOfN: null,
      customFormula: null,
      customOutOf: null,
      columns: [],
      markCount: paper?.count ?? 0,
      source: 'marks',
    });
  }

  /* The assessment's own order first — that is what the sequence controls
     write. The class's subject order is the tie-break, and the only thing a
     marks-only subject has. */
  const order = new Map(allocationRows.map((row, index) => [row.id, index]));
  for (const examId of Object.keys(subjectsOut)) {
    subjectsOut[examId].sort(
      (a, b) =>
        (a.sortOrder ?? Number.MAX_SAFE_INTEGER) - (b.sortOrder ?? Number.MAX_SAFE_INTEGER) ||
        (order.get(a.allocationId) ?? 999) - (order.get(b.allocationId) ?? 999) ||
        a.name.localeCompare(b.name),
    );
  }

  /* What the class takes and this assessment does not examine — the list the
     "Add a subject" door offers, per assessment because each has its own. */
  const unmapped: Record<string, UnmappedSubject[]> = {};
  for (const examId of examIds) {
    const already = mappedByExam.get(examId) ?? new Set<string>();
    const free = allocationRows
      .filter((row) => !already.has(row.id))
      .map((row) => ({
        allocationId: row.id,
        name: subjectById.get(row.subject_id)?.name ?? 'Subject',
        code: subjectById.get(row.subject_id)?.code ?? null,
      }));
    if (free.length > 0) unmapped[examId] = free;
  }

  return { subjects: subjectsOut, unmapped };
}
