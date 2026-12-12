import 'server-only';

import type {
  ExamScholasticType,
  ExamTotalMethod,
  HierarchyLevel,
} from '@/features/exams/hierarchy-schema';
import { getAcademicYear } from '@/lib/academic-year';
import { createClient } from '@/lib/supabase/server';

/**
 * One term of the examination year, whole — every level under it, in three
 * round trips.
 *
 * ── Why the whole term and not one generation at a time ───────────────────
 * The first build of this asked for exactly what was on screen: the open term's
 * assessments, then the open assessment's subjects, then that subject's
 * components. It was the right instinct and the wrong trade. Every click became
 * a server navigation — sixteen sequential queries to a database ~100ms away,
 * so ~1.5s of round trips before Next had even begun to render, and in
 * development a Turbopack compile on top of that. Walking five levels down cost
 * five of those, and the screen read as hung.
 *
 * A term, for ONE class, is small: a dozen assessments, a few hundred subject
 * rows, a few hundred components. That is one page of data, not a report — so
 * it is fetched once and the client drills through it without touching the
 * server at all. Only changing the CLASS or the TERM costs a navigation,
 * because only those change what has to be read.
 *
 * ── Why three rounds and not five ─────────────────────────────────────────
 * It was five, and on 2026-10-22 that measured 490ms against DEMO to return
 * sixty rows — five times the ~95ms to Mumbai and back, with the queries
 * themselves costing essentially nothing. The loader was not reading too
 * much, it was ASKING too many times, and a class change is a navigation, so
 * a school clicking down its class list paid it every click.
 *
 * Six of those queries were in later rounds only because they carried a
 * filter built from the round before — group members by their group ids,
 * assessment groups by the chosen term, subject names by the chosen class's
 * allocations. Each is a handful of rows per school, so each is now read
 * whole in round one and narrowed in JavaScript. What is left are the two
 * reads with a real data dependency: you cannot ask for a component without
 * a subject-map id, nor for a statement without a component id.
 *
 * Round one also reads the class named in `?class=` speculatively. The canvas
 * writes that parameter on every navigation it makes, so it is set on
 * everything but a cold first visit — and when it is wrong, round two asks
 * again, which is what every load used to do anyway.
 *
 * The caps below are deliberate: PostgREST truncates an unranged select at a
 * thousand rows and would do it silently, which here would mean a subject whose
 * components simply were not drawn. Each level says what it will take, and
 * `truncated` says so out loud when it hits the ceiling.
 */

/* -------------------------------------------------------------------------- */
/* What a card is                                                             */
/* -------------------------------------------------------------------------- */

export interface HierarchyCard {
  id: string;
  level: HierarchyLevel;
  /** The card in the lane above this one hangs from. Null for a term. */
  parentId: string | null;
  name: string;
  shortName: string | null;
  /**
   * The ORDER COLUMN, verbatim — `sort_order` or `serial_no`.
   *
   * It used to be `row.sort_order || index + 1`, which was written to cover a
   * row that had never been ordered and instead replaced a legitimate **0**
   * with a position in whatever array the loader happened to build.
   * `exam_subject_maps` numbers from zero, so the FIRST subject of every
   * assessment in every school carried a fabricated number — and the panel
   * seeds its "Sequence no." box from this and writes it back on save, so
   * opening the first subject and pressing Save renumbered it. Measured on
   * DEMO 2026-10-21: English sat at 0, the box offered 1, the save wrote 1,
   * and English and Numbers both became 1.
   *
   * So this is the stored value and nothing else. What the CARD prints is
   * `position`.
   */
  sequence: number;
  /**
   * Where this card comes in its lane, counting from one.
   *
   * What the card's badge shows, and the number a report card addresses it by:
   * `{{subject_3_marks}}` and `$!s3_om` mean "the third subject the card
   * lists", which is a position in a sorted list and not the order column that
   * produced the sort. The two agree whenever a school numbers from one with
   * no gaps, and they are the same question only then.
   */
  position: number;
  /** The figure under the name. Null draws nothing rather than a nought. */
  maxMarks: number | null;
  scholastic: ExamScholasticType;
  isMandatory: boolean;
  /**
   * A combining card — 0346's assessment group or 0372's term group. It holds
   * no marks of its own; it is a reading of its siblings.
   */
  isGroup: boolean;
  /**
   * Switched off — a closed term (0126), or a group the school has stopped
   * using. Both are still DRAWN, because a term you closed is part of the
   * shape of the year; what changes is that nothing new may be filed under
   * one and nothing it is missing is worth fixing.
   */
  isActive: boolean;
  /** Only a group has these, and only a group's panel offers them. */
  memberIds: string[];
  /** How many cards the next lane draws for it. */
  childCount: number;
  /**
   * What this node has not been told, in the school's words. The
   * "Missing configuration" count is every card's list added up, and Validate
   * is a reader for the same list.
   */
  missing: string[];
}

/** Everything one level's panel needs that a card does not carry. */
export interface HierarchyDetail {
  /* Term */
  startDate?: string | null;
  endDate?: string | null;
  weightage?: number;
  attendanceStartsOn?: string | null;
  attendanceEndsOn?: string | null;
  /* Assessment */
  isSummative?: boolean;
  status?: string;
  /* Subject and activity */
  entryMode?: string | null;
  passMarks?: number | null;
  countsToTotal?: boolean;
  addDistinction?: boolean;
  calcMethod?: string;
  bestOfN?: number | null;
  convertsTo?: number | null;
  calcIncluded?: boolean;
  /* Everywhere */
  cutOffPercent?: number | null;
  gradeScaleId?: string | null;
  hyphenForAbsentees?: boolean;
  /* Group */
  rounding?: string;
  decimals?: number;
  isSessionLevel?: boolean;
  /** How many marks stand against this node. A marked node is not deletable. */
  markCount?: number;
}

export type HierarchyNode = HierarchyCard & { detail: HierarchyDetail };

/**
 * One drawn row of the canvas.
 *
 * Built in the browser by filtering the flat lists above on `parentId` — it is
 * never returned by the loader. It lives here rather than in the canvas because
 * the panel and the wizard both read it, and importing it from the component
 * that builds it would be a cycle.
 */
export interface Lane {
  level: HierarchyLevel;
  /** The card above these hang from. Null for the terms lane. */
  parentId: string | null;
  cards: HierarchyNode[];
  selectedId: string | null;
  /**
   * The card the lane BELOW is drawn from — the same as `selectedId` except
   * when a group is open. A group combines its siblings and has no children of
   * its own, so drawing from it would empty every lane beneath the moment
   * somebody opened its settings.
   */
  laneParentId: string | null;
}

export interface HierarchyScale {
  id: string;
  name: string;
  isDefault: boolean;
}

/** A subject the class takes, so the client can work out what is unmapped. */
export interface ClassAllocation {
  id: string;
  name: string;
  code: string | null;
}

/**
 * An assessment anywhere in the year, named — the places a structure can be
 * copied to.
 *
 * Deliberately NOT a `HierarchyNode`. The canvas only ever draws one term, so
 * `assessments` holds that term's and nothing else; copying is the one job
 * that spans the whole year, and it needs a name and a stage for each
 * candidate rather than a card. It costs no extra query — round one already
 * reads every exam of the session to count what sits under each term.
 */
export interface AssessmentDestination {
  id: string;
  termId: string;
  name: string;
  code: string | null;
  status: string;
}

export interface HierarchyTree {
  ready: boolean;
  sessionId: string;
  sessionName: string;
  sessionStart: string | null;
  sessionEnd: string | null;
  classes: { id: string; name: string }[];
  classId: string;
  className: string;
  scales: HierarchyScale[];
  totalMethod: ExamTotalMethod;
  /**
   * Where that answer came from — so the bar can say "this class's own" rather
   * than implying a class has chosen when it is inheriting the school's.
   */
  totalMethodScope: 'class' | 'school' | 'default';

  /** Which term everything below was loaded for. */
  termId: string;

  /* The five levels, flat. The client files them by `parentId`. */
  terms: HierarchyNode[];
  assessments: HierarchyNode[];
  subjects: HierarchyNode[];
  activities: HierarchyNode[];
  rubrics: HierarchyNode[];

  /** Every subject the class takes — the candidates for mapping. */
  allocations: ClassAllocation[];

  /**
   * Every assessment of the YEAR, not just the open term's — what the copy
   * dialog offers as a destination. `assessments` above is one term's cards.
   */
  everyAssessment: AssessmentDestination[];

  /**
   * A level that hit its ceiling, named so the screen can say so. Empty is the
   * ordinary case; anything in it means a card somewhere is not being drawn.
   */
  truncated: string[];
}

const EMPTY: HierarchyTree = {
  ready: false,
  sessionId: '',
  sessionName: '',
  sessionStart: null,
  sessionEnd: null,
  classes: [],
  classId: '',
  className: '',
  scales: [],
  totalMethod: 'horizontal',
  totalMethodScope: 'default',
  termId: '',
  terms: [],
  assessments: [],
  subjects: [],
  activities: [],
  rubrics: [],
  allocations: [],
  everyAssessment: [],
  truncated: [],
};

/** What each level will read before it says it ran out of room. */
const CAP = {
  subjects: 900,
  activities: 900,
  rubrics: 900,
  /**
   * The ceiling on the SESSION-wide read of a class's subject maps.
   *
   * Higher than `subjects` because that one counts a term's worth and this
   * one a year's — the same rows, read before the term is known so that
   * choosing one costs no round trip. A class sitting a dozen assessments on
   * fifteen subjects is 180 rows; four thousand is far past any real school
   * and still one page of data.
   */
  sessionSubjects: 4000,
} as const;

/* -------------------------------------------------------------------------- */
/* The loader                                                                 */
/* -------------------------------------------------------------------------- */

export async function loadHierarchy(params: {
  classId?: string;
  termId?: string;
}): Promise<HierarchyTree> {
  const year = await getAcademicYear();
  if (!year.selected) return EMPTY;

  const supabase = await createClient();
  const sessionId = year.selected.id;
  const truncated: string[] = [];

  /**
   * ── Round 1: everything that does not depend on a choice ────────────────
   *
   * "Does not depend on a choice" used to mean "is keyed on the session", and
   * six more queries sat in later rounds only because they were written with
   * a filter they did not need. `exam_term_group_members` was filtered by the
   * group ids from THIS round; the assessment groups by the chosen term; the
   * subject names by the chosen class's allocations. Every one of those is a
   * handful of rows per school, and every one of those filters cost a whole
   * extra round trip to apply.
   *
   * ── Why that mattered more than the row counts suggest ──────────────────
   * Measured on DEMO, 2026-10-22: the five rounds returned 60 rows in total
   * and took 490ms, of which essentially all was five × the ~95ms to Mumbai
   * and back. The loader was not reading too much; it was asking too many
   * times. A class change is a navigation, so a school clicking down its
   * class list paid that on every click.
   *
   * So the rule here is now: if a query CAN be keyed on the school or the
   * session, it belongs in this round and is narrowed in JavaScript. Only a
   * genuine data dependency — you cannot ask for a component without a
   * subject map id — earns a round of its own.
   */

  /**
   * What the URL asked for, used to read this class's rows a round early.
   *
   * The canvas writes `?class=` on every navigation it makes, so this is set
   * on everything except a cold first visit. When it resolves to a real class
   * the speculative reads below are the ones that are wanted; when it does
   * not — a stale link, a class from another year — they are discarded and
   * round 2 asks again, which is exactly what the old code always did.
   */
  const classHint = params.classId ?? '';

  const [
    { data: classRows },
    { data: scaleRows },
    { data: methodRows },
    { data: termRows },
    { data: termConfigs },
    { data: termGroups },
    { data: examCounts },
    { data: termGroupMembers },
    { data: groupRows },
    { data: groupMembers },
    { data: subjectRows },
    { data: hintedAllocations },
    { data: hintedMaps },
  ] = await Promise.all([
    supabase
      .from('classes')
      .select('id, name')
      .eq('academic_session_id', sessionId)
      .order('sort_order')
      .order('name'),
    supabase
      .from('grade_scales')
      .select('id, name, is_default')
      .eq('is_active', true)
      .order('name'),
    supabase
      .from('exam_total_methods')
      .select('class_id, method')
      .eq('academic_session_id', sessionId),
    supabase
      .from('terms')
      .select('id, name, code, start_date, end_date, weightage, is_active, sort_order')
      .eq('academic_session_id', sessionId)
      .order('sort_order')
      .order('start_date', { nullsFirst: false })
      .order('name'),
    supabase
      .from('exam_term_configs')
      .select(
        'term_id, attendance_starts_on, attendance_ends_on, is_mandatory, hyphen_for_absentees, max_marks, cut_off_percent, grade_scale_id',
      ),
    supabase
      .from('exam_term_groups')
      .select(
        'id, name, short_name, converts_to, calc_method, best_of_n, rounding, decimals, cut_off_percent, grade_scale_id, is_session_level, sort_order, is_active',
      )
      .eq('academic_session_id', sessionId)
      .order('sort_order')
      .order('name'),
    /*
      Every assessment of the year, read once and used twice.

      It was `select('id, term_id')` — the count under each term, which is the
      tick on the connector and the difference between "empty term" and "term
      you have not opened". The copy dialog needs the same rows NAMED, because
      the place a structure is copied to is very often in another term and the
      canvas only ever loads one. Widening a select that already runs is free;
      a second query for the same table would not be.
    */
    /*
      Every column, not just the ones the counts need. The chosen term's
      assessments used to be a second query in round 2; a session holds a
      dozen exams, so reading all of their columns here and filtering by term
      in JavaScript costs nothing and removes a round trip.
    */
    supabase
      .from('exams')
      .select(
        'id, term_id, name, code, starts_on, ends_on, weightage, status, sort_order, assessment_type, scholastic_type, is_mandatory, max_marks, cut_off_percent, hyphen_for_absentees, default_grade_scale_id',
      )
      .eq('academic_session_id', sessionId)
      .order('sort_order')
      .order('name'),

    /* The next three were filtered by ids this round produces. RLS already
       scopes them to the school and each is a handful of rows, so they are
       read whole and matched up below. */
    supabase
      .from('exam_term_group_members')
      .select('group_id, term_id, sort_order')
      .order('sort_order'),
    supabase
      .from('exam_assessment_groups')
      .select(
        'id, term_id, name, short_name, converts_to, calc_method, best_of_n, rounding, decimals, cut_off_percent, grade_scale_id, sort_order, is_active',
      )
      .order('sort_order')
      .order('name'),
    supabase
      .from('exam_assessment_group_members')
      .select('group_id, exam_id, sort_order')
      .order('sort_order'),

    /* The school's subject master — thirty-odd rows. It was read by id from
       the chosen class's allocations, which is a filter worth one round trip
       to apply to a list this size. */
    supabase.from('subjects').select('id, name, code, subject_type'),

    /* ---- Speculative, on the class the URL named ---------------------- */
    classHint
      ? supabase
          .from('class_subjects')
          .select('id, subject_id, max_marks, pass_marks, sort_order')
          .eq('class_id', classHint)
          .order('sort_order')
      : Promise.resolve({ data: null }),
    /*
      No `exam_id` filter: a class's maps only exist for assessments of its
      own year, so the class alone is a sufficient key, and the chosen term's
      are picked out below. That is what lets this be asked before the term
      is known. The cap is the session's worth rather than the term's.
    */
    classHint
      ? supabase
          .from('exam_subject_maps')
          .select(
            'id, exam_id, class_subject_id, entry_mode, pass_marks, sort_order, counts_to_total, grade_scale_id, calc_method, best_of_n, max_marks, cut_off_percent, is_mandatory, add_distinction, hyphen_for_absentees',
          )
          .eq('class_id', classHint)
          .order('sort_order')
          .limit(CAP.sessionSubjects)
      : Promise.resolve({ data: null }),
  ]);

  const classes = (classRows ?? []).map((row) => ({ id: row.id, name: row.name }));
  const scales: HierarchyScale[] = (scaleRows ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    isDefault: Boolean(row.is_default),
  }));
  const hasDefaultScale = scales.some((scale) => scale.isDefault);

  /* A class id from another year — or a stale link — resolves to nothing and
     falls back to the first class, rather than drawing four empty lanes. */
  const chosenClass = classes.find((row) => row.id === params.classId) ?? classes[0] ?? null;

  /* The class's own answer wins; the school-wide row is the fallback; and
     horizontal is what every school did before there was a row to read. */
  const classMethod = (methodRows ?? []).find((row) => row.class_id === chosenClass?.id);
  const schoolMethod = (methodRows ?? []).find((row) => row.class_id === null);
  const totalMethod = (classMethod?.method ??
    schoolMethod?.method ??
    'horizontal') as ExamTotalMethod;

  const configByTerm = new Map((termConfigs ?? []).map((row) => [row.term_id, row]));
  const examsByTerm = new Map<string, number>();
  for (const row of examCounts ?? []) {
    examsByTerm.set(row.term_id, (examsByTerm.get(row.term_id) ?? 0) + 1);
  }

  const everyAssessment: AssessmentDestination[] = (examCounts ?? []).map((row) => ({
    id: row.id,
    termId: row.term_id,
    name: row.name,
    code: row.code,
    status: row.status,
  }));

  const termCards: HierarchyNode[] = (termRows ?? []).map((row, index) => {
    const config = configByTerm.get(row.id);
    const missing: string[] = [];
    /* A closed term is counted by nothing — see the refusal in
       `create-actions.ts` — so what it has not been told is not a job. Listing
       it would put permanent work on a screen that cannot be cleared. */
    if (row.is_active) {
      if (!row.start_date || !row.end_date) missing.push('No dates');
      if (!config?.grade_scale_id && !hasDefaultScale) missing.push('No grade system');
      if ((examsByTerm.get(row.id) ?? 0) === 0) missing.push('Nothing under it');
    }

    return {
      id: row.id,
      level: 'term' as const,
      parentId: null,
      name: row.name,
      shortName: row.code,
      sequence: row.sort_order ?? 0,
      position: index + 1,
      maxMarks: config?.max_marks == null ? null : Number(config.max_marks),
      scholastic: 'scholastic' as const,
      isMandatory: Boolean(config?.is_mandatory),
      isGroup: false,
      isActive: row.is_active !== false,
      memberIds: [],
      childCount: examsByTerm.get(row.id) ?? 0,
      missing,
      detail: {
        startDate: row.start_date,
        endDate: row.end_date,
        weightage: Number(row.weightage),
        attendanceStartsOn: config?.attendance_starts_on ?? null,
        attendanceEndsOn: config?.attendance_ends_on ?? null,
        cutOffPercent: config?.cut_off_percent == null ? null : Number(config.cut_off_percent),
        gradeScaleId: config?.grade_scale_id ?? null,
        hyphenForAbsentees: Boolean(config?.hyphen_for_absentees),
      },
    };
  });

  /* The term the rest is loaded for. A group has no assessments beneath it, so
     landing on one would draw an empty second lane — the first ordinary term
     is what the lanes below hang from instead. */
  const chosenTerm =
    termCards.find((card) => card.id === params.termId) ?? termCards[0] ?? null;

  if (!chosenTerm || !chosenClass) {
    return {
      ...EMPTY,
      ready: true,
      sessionId,
      sessionName: year.selected.name,
      sessionStart: year.selected.start_date,
      sessionEnd: year.selected.end_date,
      classes,
      classId: chosenClass?.id ?? '',
      className: chosenClass?.name ?? '',
      scales,
      totalMethod,
      totalMethodScope: classMethod ? 'class' : schoolMethod ? 'school' : 'default',
      terms: [...termCards, ...termGroupCards(termGroups ?? [], [], hasDefaultScale)],
      termId: chosenTerm?.id ?? '',
      everyAssessment,
    };
  }

  /* ---- Narrowing what round 1 read whole -------------------------------- */

  /**
   * The chosen term's assessments, and the groups that sit on it.
   *
   * Three `.filter()` calls where there used to be three queries. Round 1
   * read the session's exams and the school's groups in full precisely so
   * that choosing a term costs nothing.
   */
  const examRows = (examCounts ?? []).filter((row) => row.term_id === chosenTerm.id);
  const termGroupScoped = termGroupMembers ?? [];
  const groupScoped = (groupRows ?? []).filter((row) => row.term_id === chosenTerm.id);
  const groupMemberScoped = groupMembers ?? [];

  /* ---- Round 2: this class's subjects, if the URL did not name it ------- */

  /**
   * The speculative reads are used when — and only when — the class the URL
   * named is the class that was chosen.
   *
   * A stale `?class=` from another year falls back to the first class, and
   * reusing rows read for the id in the URL would describe a class nobody is
   * looking at. The cost of being wrong is one round trip, which is what
   * every load used to pay.
   */
  const usedHint = Boolean(classHint) && chosenClass.id === classHint;

  const [allocations, sessionMaps] = usedHint
    ? [hintedAllocations ?? [], hintedMaps ?? []]
    : await Promise.all([
        supabase
          .from('class_subjects')
          .select('id, subject_id, max_marks, pass_marks, sort_order')
          .eq('class_id', chosenClass.id)
          .order('sort_order')
          .then((result) => result.data ?? []),
        supabase
          .from('exam_subject_maps')
          .select(
            'id, exam_id, class_subject_id, entry_mode, pass_marks, sort_order, counts_to_total, grade_scale_id, calc_method, best_of_n, max_marks, cut_off_percent, is_mandatory, add_distinction, hyphen_for_absentees',
          )
          .eq('class_id', chosenClass.id)
          .order('sort_order')
          .limit(CAP.sessionSubjects)
          .then((result) => result.data ?? []),
      ]);

  /* The year's worth, narrowed to the term on screen. */
  const termExamIds = new Set(examRows.map((row) => row.id));
  const maps = sessionMaps.filter((row) => termExamIds.has(row.exam_id));

  if (maps.length >= CAP.subjects) truncated.push('subjects');

  const mapIds = maps.map((row) => row.id);

  /* ---- Round 3: the components inside those subjects -------------------- */

  /**
   * The first read that genuinely has to wait.
   *
   * `exam_activities` carries a subject-map id and nothing else that
   * identifies a class or an assessment, so there is no key to ask by until
   * the maps are known. Unlike the five filters removed above, this one is
   * the data model and not a habit.
   */
  const { data: activityRows } = mapIds.length
    ? await supabase
        .from('exam_activities')
        .select(
          'id, subject_map_id, parent_id, name, serial_no, max_marks, min_pass_marks, converts_to, grade_scale_id, entry_mode, calc_included, is_mandatory, cut_off_percent',
        )
        .in('subject_map_id', mapIds)
        .is('parent_id', null)
        .order('serial_no')
        .limit(CAP.activities)
    : { data: [] as never[] };

  if ((activityRows ?? []).length >= CAP.activities) truncated.push('components');

  const activityIds = (activityRows ?? []).map((row) => row.id);

  /* ---- Round 4: the rubrics. Only schools running a holistic card have any,
         so this is usually an empty read rather than a skipped one. -------- */

  const { data: rubricRows } = activityIds.length
    ? await supabase
        .from('exam_rubrics')
        .select('id, activity_id, name, serial_no')
        .in('activity_id', activityIds)
        .order('serial_no')
        .limit(CAP.rubrics)
    : { data: [] as never[] };

  if ((rubricRows ?? []).length >= CAP.rubrics) truncated.push('rubrics');

  /* ---- Shape it ---------------------------------------------------------- */

  const termMembersByGroup = new Map<string, string[]>();
  for (const row of termGroupScoped) {
    termMembersByGroup.set(row.group_id, [
      ...(termMembersByGroup.get(row.group_id) ?? []),
      row.term_id,
    ]);
  }

  const membersByGroup = new Map<string, string[]>();
  for (const row of groupMemberScoped) {
    membersByGroup.set(row.group_id, [...(membersByGroup.get(row.group_id) ?? []), row.exam_id]);
  }

  const mapsByExam = new Map<string, number>();
  for (const row of maps) mapsByExam.set(row.exam_id, (mapsByExam.get(row.exam_id) ?? 0) + 1);

  const activitiesByMap = new Map<string, number>();
  for (const row of activityRows ?? []) {
    activitiesByMap.set(row.subject_map_id, (activitiesByMap.get(row.subject_map_id) ?? 0) + 1);
  }

  const rubricsByActivity = new Map<string, number>();
  for (const row of rubricRows ?? []) {
    rubricsByActivity.set(row.activity_id, (rubricsByActivity.get(row.activity_id) ?? 0) + 1);
  }

  const subjectById = new Map((subjectRows ?? []).map((row) => [row.id, row]));
  const allocationById = new Map(allocations.map((row) => [row.id, row]));

  const examCards: HierarchyNode[] = examRows.map((row, index) => {
    const mapped = mapsByExam.get(row.id) ?? 0;
    const missing: string[] = [];
    if (!row.default_grade_scale_id && !hasDefaultScale) missing.push('No grade system');
    if (mapped === 0) missing.push('No subjects for this class');
    if (row.max_marks == null && mapped === 0) missing.push('Nothing says what it is out of');

    return {
      id: row.id,
      level: 'assessment' as const,
      parentId: chosenTerm.id,
      name: row.name,
      shortName: row.code,
      sequence: row.sort_order ?? 0,
      position: index + 1,
      maxMarks: row.max_marks == null ? null : Number(row.max_marks),
      scholastic: (row.scholastic_type ?? 'scholastic') as ExamScholasticType,
      isMandatory: Boolean(row.is_mandatory),
      isGroup: false,
      isActive: true,
      memberIds: [],
      childCount: mapped,
      missing,
      detail: {
        startDate: row.starts_on,
        endDate: row.ends_on,
        weightage: Number(row.weightage),
        status: row.status,
        isSummative: row.assessment_type === 'summative',
        cutOffPercent: row.cut_off_percent == null ? null : Number(row.cut_off_percent),
        gradeScaleId: row.default_grade_scale_id,
        hyphenForAbsentees: Boolean(row.hyphen_for_absentees),
      },
    };
  });

  const assessmentGroupCards: HierarchyNode[] = groupScoped.map((row, index) => {
    const members = membersByGroup.get(row.id) ?? [];
    const live = row.is_active !== false;
    return {
      id: row.id,
      level: 'assessment' as const,
      parentId: chosenTerm.id,
      name: row.name,
      shortName: row.short_name,
      sequence: row.sort_order ?? 0,
      position: index + 1,
      maxMarks: Number(row.converts_to),
      scholastic: 'scholastic' as const,
      isMandatory: false,
      isGroup: true,
      isActive: live,
      memberIds: members,
      childCount: members.length,
      /* `report-card-print.ts` drops an inactive group before it converts a
         single mark, so a switched-off group combines nothing and cannot be
         short of members. Warning about one is work nobody owes. */
      missing: live && members.length < 2 ? ['Fewer than two assessments combined'] : [],
      detail: {
        calcMethod: row.calc_method,
        bestOfN: row.best_of_n,
        rounding: row.rounding,
        decimals: row.decimals,
        cutOffPercent: row.cut_off_percent == null ? null : Number(row.cut_off_percent),
        gradeScaleId: row.grade_scale_id,
      },
    };
  });

  /**
   * How far along its own parent each card is — the number a report card
   * addresses it by.
   *
   * Counted here and not from the index of the loop, because all three of
   * these arrays span SEVERAL parents: `maps` holds every assessment's
   * subjects, `activityRows` every subject's components, `rubricRows` every
   * component's statements. Each is already in the order the card reads
   * (`sort_order`, then `serial_no`), so a running count per parent is the
   * position — which is what `{{subject_3_marks}}` and `$!s3_om` mean.
   */
  const positionIn = (seen: Map<string, number>, parentId: string) => {
    const next = (seen.get(parentId) ?? 0) + 1;
    seen.set(parentId, next);
    return next;
  };

  const subjectPlace = new Map<string, number>();
  const activityPlace = new Map<string, number>();
  const rubricPlace = new Map<string, number>();

  const subjectCards: HierarchyNode[] = maps.map((row) => {
    const allocation = allocationById.get(row.class_subject_id);
    const subject = allocation ? subjectById.get(allocation.subject_id) : undefined;
    /* The map's own maximum wins; the class allocation is the fallback, which
       is what every row meant before 0372 gave the map a column of its own. */
    const outOf =
      row.max_marks == null
        ? allocation?.max_marks == null
          ? null
          : Number(allocation.max_marks)
        : Number(row.max_marks);

    const missing: string[] = [];
    if (row.entry_mode !== 'marks' && !row.grade_scale_id && !hasDefaultScale) {
      missing.push('No grade system');
    }
    if (outOf == null || outOf <= 0) missing.push('Not out of anything');

    return {
      id: row.id,
      level: 'subject' as const,
      parentId: row.exam_id,
      name: subject?.name ?? 'Subject',
      shortName: subject?.code ?? null,
      sequence: row.sort_order ?? 0,
      position: positionIn(subjectPlace, row.exam_id),
      maxMarks: outOf,
      scholastic: (subject?.subject_type === 'co_scholastic'
        ? 'co_scholastic'
        : 'scholastic') as ExamScholasticType,
      isMandatory: Boolean(row.is_mandatory),
      isGroup: false,
      isActive: true,
      memberIds: [],
      childCount: activitiesByMap.get(row.id) ?? 0,
      missing,
      detail: {
        entryMode: row.entry_mode,
        passMarks:
          row.pass_marks == null
            ? allocation?.pass_marks == null
              ? null
              : Number(allocation.pass_marks)
            : Number(row.pass_marks),
        countsToTotal: row.counts_to_total,
        addDistinction: Boolean(row.add_distinction),
        calcMethod: row.calc_method,
        bestOfN: row.best_of_n,
        cutOffPercent: row.cut_off_percent == null ? null : Number(row.cut_off_percent),
        gradeScaleId: row.grade_scale_id,
        hyphenForAbsentees: Boolean(row.hyphen_for_absentees),
      },
    };
  });

  const scholasticOfMap = new Map(subjectCards.map((card) => [card.id, card.scholastic]));

  const activityCards: HierarchyNode[] = (activityRows ?? []).map((row) => ({
    id: row.id,
    level: 'activity' as const,
    parentId: row.subject_map_id,
    name: row.name,
    shortName: null,
    sequence: row.serial_no,
    position: positionIn(activityPlace, row.subject_map_id),
    maxMarks: Number(row.max_marks),
    scholastic: scholasticOfMap.get(row.subject_map_id) ?? 'scholastic',
    isMandatory: Boolean(row.is_mandatory),
    isGroup: false,
    isActive: true,
    memberIds: [],
    childCount: rubricsByActivity.get(row.id) ?? 0,
    missing: Number(row.max_marks) <= 0 && row.calc_included ? ['Out of nothing'] : [],
    detail: {
      entryMode: row.entry_mode,
      passMarks: row.min_pass_marks == null ? null : Number(row.min_pass_marks),
      convertsTo: row.converts_to == null ? null : Number(row.converts_to),
      calcIncluded: row.calc_included,
      cutOffPercent: row.cut_off_percent == null ? null : Number(row.cut_off_percent),
      gradeScaleId: row.grade_scale_id,
    },
  }));

  const scholasticOfActivity = new Map(
    activityCards.map((card) => [card.id, card.scholastic]),
  );

  const rubricCards: HierarchyNode[] = (rubricRows ?? []).map((row) => ({
    id: row.id,
    level: 'rubric' as const,
    parentId: row.activity_id,
    name: row.name,
    shortName: null,
    sequence: row.serial_no,
    position: positionIn(rubricPlace, row.activity_id),
    maxMarks: null,
    scholastic: scholasticOfActivity.get(row.activity_id) ?? 'scholastic',
    isMandatory: false,
    isGroup: false,
    isActive: true,
    memberIds: [],
    childCount: 0,
    missing: [],
    detail: {},
  }));

  return {
    ready: true,
    sessionId,
    sessionName: year.selected.name,
    sessionStart: year.selected.start_date,
    sessionEnd: year.selected.end_date,
    classes,
    classId: chosenClass.id,
    className: chosenClass.name,
    scales,
    totalMethod,
    totalMethodScope: classMethod ? 'class' : schoolMethod ? 'school' : 'default',
    termId: chosenTerm.id,
    terms: [
      ...termCards,
      ...termGroupCards(termGroups ?? [], [...termMembersByGroup], hasDefaultScale),
    ].sort(bySequence),
    assessments: [...examCards, ...assessmentGroupCards].sort(bySequence),
    subjects: subjectCards,
    activities: activityCards,
    rubrics: rubricCards,
    allocations: allocations.map((row) => ({
      id: row.id,
      name: subjectById.get(row.subject_id)?.name ?? 'Subject',
      code: subjectById.get(row.subject_id)?.code ?? null,
    })),
    everyAssessment,
    truncated,
  };
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

type TermGroupRow = {
  id: string;
  name: string;
  short_name: string | null;
  converts_to: number;
  calc_method: string;
  best_of_n: number | null;
  rounding: string;
  decimals: number;
  cut_off_percent: number | null;
  grade_scale_id: string | null;
  is_session_level: boolean;
  sort_order: number;
  is_active: boolean;
};

function termGroupCards(
  rows: TermGroupRow[],
  members: [string, string[]][],
  hasDefaultScale: boolean,
): HierarchyNode[] {
  const byGroup = new Map(members);

  return rows.map((row, index) => {
    const held = byGroup.get(row.id) ?? [];
    const live = row.is_active !== false;
    const missing: string[] = [];
    if (live) {
      if (held.length < 2) missing.push('Fewer than two terms combined');
      if (!row.grade_scale_id && !hasDefaultScale) missing.push('No grade system');
    }

    return {
      id: row.id,
      level: 'term' as const,
      parentId: null,
      name: row.name,
      shortName: row.short_name,
      sequence: row.sort_order ?? 0,
      position: index + 1,
      maxMarks: Number(row.converts_to),
      scholastic: 'scholastic' as const,
      isMandatory: false,
      isGroup: true,
      isActive: live,
      memberIds: held,
      childCount: held.length,
      missing,
      detail: {
        calcMethod: row.calc_method,
        bestOfN: row.best_of_n,
        rounding: row.rounding,
        decimals: row.decimals,
        cutOffPercent: row.cut_off_percent == null ? null : Number(row.cut_off_percent),
        gradeScaleId: row.grade_scale_id,
        isSessionLevel: row.is_session_level,
      },
    };
  });
}

/**
 * Cards sort by the number printed on them.
 *
 * A group and an assessment can hold the same sequence — they are different
 * tables and neither knows about the other — so the name breaks the tie and the
 * lane never reorders itself between two renders of the same data.
 */
const bySequence = (a: HierarchyCard, b: HierarchyCard) =>
  a.sequence - b.sequence || a.name.localeCompare(b.name);
