import 'server-only';

import type { StoredSubject } from '@/features/exams/exam-structure-editor';
import type { ExamEntryMode } from '@/features/exams/masters-schema';
import { ACTIVITY_COLUMNS, buildStoredColumns } from '@/features/exams/stored-columns';
import type { CardOption } from '@/features/exams/wizard-card-step';
import type { Allocation } from '@/features/exams/wizard-draft';
import { selectAll } from '@/lib/supabase/select-all';
import { createClient } from '@/lib/supabase/server';
import type { SubjectType } from '@/types/database';

/**
 * Everything the three setup steps read, loaded against a saved assessment.
 *
 * ── Why one loader for three steps ────────────────────────────────────────
 * They ask overlapping questions — the class list, the subject pool, what is
 * already mapped — and three loaders would answer them three slightly different
 * ways. The one that always drifts is "what is already mapped", which is the
 * number the review step reports and the number the subjects step edits; a
 * school reading two different totals for the same class has no way to know
 * which screen is lying.
 *
 * ── Why the review step reads every class and the others read one ─────────
 * The subjects step edits one class at a time, so loading forty classes' maps
 * and activities to draw one table is forty times the query for nothing. The
 * review step's whole job is the comparison, so it pays that cost once,
 * deliberately, and only when somebody asks for it.
 */

export interface SubjectSummary {
  name: string;
  outOf: number | null;
  countsToTotal: boolean;
  entryMode: ExamEntryMode;
  columns: number;
  passMarks: string | null;
}

export interface ClassSummary {
  classId: string;
  className: string;
  subjects: SubjectSummary[];
  /** What the class is examined out of, counting only what feeds the total. */
  total: number | null;
}

export interface BuildWorkspace {
  classes: { id: string; name: string }[];
  currentClass: { id: string; name: string } | null;
  /** The current class's sections, for the add-subject dialog. */
  sections: { id: string; name: string }[];
  pool: Allocation[];
  existing: StoredSubject[];
  scales: { id: string; name: string }[];
  /**
   * How many subjects each class already has on this assessment.
   *
   * ── Why this is its own query ─────────────────────────────────────────
   * The subjects step loads one class at a time on purpose — every class's
   * activities and mark counts is the review step's bill, and step 1 does not
   * need it. But the one thing step 1 could not say was the thing a person
   * setting up seven classes most needs: which of the seven are done. This is
   * a single narrow column over one exam — classes × subjects, so seventy rows
   * for a primary — and it turns the class rail from a list of names into a
   * worklist.
   */
  builtPerClass: Record<string, number>;
  summary: ClassSummary[];
  cardOptions: CardOption[];
  suggestedCardName: string;
  /**
   * Every assessment of the session, with whether it already carries a card
   * of its own.
   *
   * For the dialog that makes a copy: the one being set up is ticked, and a
   * school printing the same design for all three unit tests ticks the other
   * two rather than running this step three times. One already pinned is
   * listed and disabled — `attachReportCardToExam` returns the existing card
   * rather than making a second, so offering it would be offering a no-op.
   */
  assessments: { id: string; name: string; hasOwnCard: boolean }[];
}

export async function loadBuildWorkspace(input: {
  examId: string;
  academicSessionId: string;
  classId?: string;
  allClasses: boolean;
}): Promise<BuildWorkspace> {
  const supabase = await createClient();

  const [{ data: classes }, { data: sections }, { data: scales }] = await Promise.all([
    supabase
      .from('classes')
      .select('id, name')
      .eq('academic_session_id', input.academicSessionId)
      .order('sort_order'),
    supabase.from('sections').select('id, class_id, name').order('name'),
    supabase.from('grade_scales').select('id, name').eq('is_active', true).order('name'),
  ]);

  const classList = classes ?? [];
  if (classList.length === 0) {
    return {
      classes: [],
      currentClass: null,
      sections: [],
      pool: [],
      existing: [],
      scales: [],
      builtPerClass: {},
      summary: [],
      cardOptions: [],
      suggestedCardName: 'Report Card',
      assessments: [],
    };
  }

  const currentClass = classList.find((row) => row.id === input.classId) ?? classList[0];

  /**
   * What each class is timetabled to take.
   *
   * Scoped by the session's CLASSES rather than by `class_subjects`'s own
   * session stamp: a class exists in exactly one session, so the stamp is
   * redundant when they agree and wrong when they do not — and on real data
   * they disagree often enough that filtering on it returns an empty picker for
   * a class that plainly has subjects (0325).
   */
  const { data: allocations } = await supabase
    .from('class_subjects')
    .select('id, class_id, section_id, subject_id, sort_order, is_elective')
    .in(
      'class_id',
      classList.map((row) => row.id),
    )
    .order('sort_order');

  const allocationRows = allocations ?? [];
  const { data: subjects } = allocationRows.length
    ? await supabase
        .from('subjects')
        .select('id, name, code, subject_type')
        .in(
          'id',
          allocationRows.map((row) => row.subject_id),
        )
    : { data: [] };

  const subjectById = new Map((subjects ?? []).map((row) => [row.id, row]));
  const sectionById = new Map((sections ?? []).map((row) => [row.id, row]));

  /** §9's three headings, from the ONE subject list. */
  const groupOf = (type: SubjectType | undefined): Allocation['group'] =>
    type === 'co_scholastic' || type === 'non_scholastic' ? type : 'scholastic';

  const pool: Allocation[] = allocationRows.map((row) => {
    const subject = subjectById.get(row.subject_id);
    return {
      id: row.id,
      classId: row.class_id,
      sectionId: row.section_id,
      sectionName: row.section_id ? (sectionById.get(row.section_id)?.name ?? null) : null,
      name: subject?.name ?? 'Subject',
      code: subject?.code ?? null,
      group: groupOf(subject?.subject_type),
      isElective: row.is_elective,
      sortOrder: row.sort_order ?? 0,
    };
  });

  /* ---- What the assessment currently says --------------------------------- */

  const wantedClasses = input.allClasses ? classList.map((row) => row.id) : [currentClass.id];

  const { data: maps } = await supabase
    .from('exam_subject_maps')
    .select(
      'id, class_id, class_subject_id, counts_to_total, entry_mode, grade_scale_id, pass_marks, sort_order',
    )
    .eq('exam_id', input.examId)
    .in('class_id', wantedClasses)
    .order('sort_order');

  const mapRows = maps ?? [];
  const mapIds = mapRows.map((row) => row.id);

  const { data: activities } = mapIds.length
    ? await supabase
        .from('exam_activities')
        .select(ACTIVITY_COLUMNS)
        .in('subject_map_id', mapIds)
        .order('serial_no')
    : { data: [] };

  const activityRows = activities ?? [];

  /**
   * Which rows a teacher has already keyed into.
   *
   * 0327 makes the database refuse to delete a marked column, so the counts
   * come down with the rows and the screen simply does not offer the button.
   * Counted per activity AND per subject, because a subject can be marked
   * either way: column by column, or as one whole paper into `exam_marks`.
   */
  /*
   * Both reads are "has anybody entered anything here", across every subject of
   * the class at once — so they are one row per child PER ACTIVITY and per
   * subject. Truncated at a thousand, a subject a teacher has already filled in
   * reports as EMPTY, and the builder offers to change something it should be
   * refusing to touch.
   */
  const [activityMarks, paperMarks] = await Promise.all([
    mapIds.length
      ? selectAll<{ activity_id: string }>(
          () =>
            supabase.from('exam_activity_marks').select('activity_id').in('subject_map_id', mapIds),
          { label: 'exam_activity_marks/build-data' },
        )
      : Promise.resolve([] as { activity_id: string }[]),
    mapIds.length
      ? selectAll<{ subject_map_id: string | null }>(
          () => supabase.from('exam_marks').select('subject_map_id').in('subject_map_id', mapIds),
          { label: 'exam_marks/build-data' },
        )
      : Promise.resolve([] as { subject_map_id: string | null }[]),
  ]);

  const markedActivities = new Map<string, number>();
  for (const row of activityMarks ?? []) {
    markedActivities.set(row.activity_id, (markedActivities.get(row.activity_id) ?? 0) + 1);
  }

  const markedSubjects = new Map<string, number>();
  for (const row of paperMarks ?? []) {
    if (!row.subject_map_id) continue;
    markedSubjects.set(row.subject_map_id, (markedSubjects.get(row.subject_map_id) ?? 0) + 1);
  }
  for (const activity of activityRows) {
    const count = markedActivities.get(activity.id) ?? 0;
    if (count === 0) continue;
    markedSubjects.set(
      activity.subject_map_id,
      (markedSubjects.get(activity.subject_map_id) ?? 0) + count,
    );
  }

  const columnsFor = (mapId: string) =>
    activityRows.filter((activity) => activity.subject_map_id === mapId);

  const existing: StoredSubject[] = mapRows
    .filter((row) => row.class_id === currentClass.id)
    .map((row) => ({
      mapId: row.id,
      allocationId: row.class_subject_id,
      countsToTotal: row.counts_to_total,
      entryMode: (row.entry_mode ?? 'marks') as ExamEntryMode,
      gradeScaleId: row.grade_scale_id ?? '',
      passMarks: row.pass_marks === null ? '' : String(row.pass_marks),
      markCount: markedSubjects.get(row.id) ?? 0,
      /* A tree, not a list — see `stored-columns.ts` for what reading it flat
         used to delete. */
      columns: buildStoredColumns(activityRows, row.id, (id) => markedActivities.get(id) ?? 0),
    }));

  /* ---- The review's comparison ------------------------------------------- */

  const allocationName = new Map(pool.map((row) => [row.id, row.name]));
  const className = new Map(classList.map((row) => [row.id, row.name]));

  /* Every class, always — `mapRows` above is scoped to what this step asked
     for, which on the subjects step is one class. */
  const { data: builtRows } = await supabase
    .from('exam_subject_maps')
    .select('class_id')
    .eq('exam_id', input.examId);

  const builtPerClass: Record<string, number> = {};
  for (const row of builtRows ?? []) {
    if (!row.class_id) continue;
    builtPerClass[row.class_id] = (builtPerClass[row.class_id] ?? 0) + 1;
  }

  const summary: ClassSummary[] = input.allClasses
    ? classList
        .map((klass) => {
          const rows = mapRows.filter((row) => row.class_id === klass.id);
          const subjectRows: SubjectSummary[] = rows.map((row) => {
            const columns = columnsFor(row.id);
            /**
             * What the subject is out of.
             *
             * A converted column contributes what it CONVERTS to, not what it
             * was written out of — a paper out of 100 that lands on the card as
             * 20 adds 20. Getting this wrong is the mistake that prints "out of
             * 300" on a card the school marks out of 100, so the arithmetic is
             * the same rule the engine uses.
             */
            const included = columns.filter((column) => column.calc_included);
            const outOf = included.length
              ? included.reduce(
                  (sum, column) =>
                    sum + Number(column.converts_to ?? column.max_marks),
                  0,
                )
              : null;
            return {
              name: allocationName.get(row.class_subject_id) ?? 'Subject',
              outOf,
              countsToTotal: row.counts_to_total,
              entryMode: (row.entry_mode ?? 'marks') as ExamEntryMode,
              columns: columns.length,
              passMarks: row.pass_marks === null ? null : String(row.pass_marks),
            };
          });

          const counted = subjectRows.filter(
            (row) => row.countsToTotal && row.outOf !== null,
          );

          return {
            classId: klass.id,
            className: className.get(klass.id) ?? 'Class',
            subjects: subjectRows,
            total: counted.length
              ? counted.reduce((sum, row) => sum + (row.outOf ?? 0), 0)
              : null,
          };
        })
        .filter((row) => row.subjects.length > 0)
    : [];

  /* ---- The report cards this assessment could print on -------------------- */

  const { data: cards } = await supabase
    .from('document_templates')
    .select(
      /* `page_size` rides along for the gallery: a thumbnail has to be drawn
         at the sheet the design is laid out for, or an A5 card is rendered on
         an A4 page and the picture is a third header over two thirds white. */
      'id, name, html, page_size, exam_id, term_id, design_blocks, show_marks, show_grade, show_rank, show_result',
    )
    .eq('kind', 'report_card')
    .eq('is_active', true)
    .order('name');

  // An undesigned row is not a card a school can print on, so offering it would
  // be offering a blank page.
  const designed = (cards ?? []).filter((row) => (row.html ?? '').trim().length > 0);

  const { data: pinnedExams } = designed.some((row) => row.exam_id !== null)
    ? await supabase
        .from('exams')
        .select('id, name')
        .in(
          'id',
          designed.filter((row) => row.exam_id !== null).map((row) => row.exam_id as string),
        )
    : { data: [] };

  const examNameById = new Map((pinnedExams ?? []).map((row) => [row.id, row.name]));

  /* The session's assessments, for the copy dialog's "and these ones too".
     Read whole rather than joined off the cards: the useful entries are the
     ones with NO card, which by definition no card names. */
  const { data: sessionExams } = await supabase
    .from('exams')
    .select('id, name, sort_order, term_id')
    .eq('academic_session_id', input.academicSessionId)
    .order('sort_order')
    .order('name');

  /* The terms, for the suggested card name — see `suggestedCardName`. */
  const termIds = [
    ...new Set((sessionExams ?? []).map((row) => row.term_id).filter(Boolean) as string[]),
  ];
  const { data: termRows } = termIds.length
    ? await supabase.from('terms').select('id, name').in('id', termIds)
    : { data: [] as { id: string; name: string }[] };
  const termNameById = new Map((termRows ?? []).map((row) => [row.id, row.name]));

  const pinnedExamIds = new Set(
    designed.filter((row) => row.exam_id !== null).map((row) => row.exam_id as string),
  );

  const assessments = (sessionExams ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    hasOwnCard: pinnedExamIds.has(row.id),
  }));

  /**
   * Which classes each design covers — `document_template_classes` (0007).
   *
   * No row at all means every class, which is what "Mapped 0 classes" has
   * always meant on the designer and what `loadReportTemplate` reads. That is
   * why the map holds an absent key rather than an empty array: they are two
   * different answers, and flattening them would turn "everyone" into "nobody".
   */
  const { data: designClasses } = designed.length
    ? await supabase
        .from('document_template_classes')
        .select('template_id, class_id')
        .in(
          'template_id',
          designed.map((row) => row.id),
        )
    : { data: [] as { template_id: string; class_id: string }[] };

  const classesByTemplate = new Map<string, string[]>();
  for (const row of designClasses ?? []) {
    const bucket = classesByTemplate.get(row.template_id);
    if (bucket) bucket.push(row.class_id);
    else classesByTemplate.set(row.template_id, [row.class_id]);
  }

  const cardOptions: CardOption[] = designed.map((row) => ({
    id: row.id,
    name: row.name,
    examId: row.exam_id,
    pinnedTo: row.exam_id ? (examNameById.get(row.exam_id) ?? 'another assessment') : null,
    blockBuilt: Array.isArray(row.design_blocks),
    wouldBeUsed: false,
    /* 0113's four switches. Which columns the subject table prints is the
       difference a school actually cares about between two cards that look
       alike in a list of names. */
    shows: {
      marks: row.show_marks,
      grade: row.show_grade,
      rank: row.show_rank,
      result: row.show_result,
    },
    classIds: classesByTemplate.get(row.id) ?? [],
    /* The design itself, so the step can SHOW it rather than name it. Already
       fetched — `designed` is filtered on `html` being non-empty — so the
       gallery costs this loader nothing it was not already paying. */
    html: row.html,
    pageSize: row.page_size,
  }));

  /**
   * The best general match is the one this assessment would fall back to.
   *
   * Only an UNPINNED card can be: `loadReportTemplate` scores another exam's
   * card at -1 and drops it, so labelling one "would be used anyway" would be
   * labelling it with something that cannot happen.
   */
  const general = cardOptions.filter((option) => option.examId === null);
  const fallback =
    general.find((option) => designed.find((row) => row.id === option.id && row.term_id !== null)) ??
    general[0];
  if (fallback) fallback.wouldBeUsed = true;

  /**
   * What to call a card made for this assessment.
   *
   * ── Why it is named after the ASSESSMENT and not its classes ─────────────
   * It was `Report Card — ${every class name}`, which for a primary school is
   * "Report Card — LKG, UKG, Grade 1, Grade 2, Grade 3, Grade 4, Grade 5": 62
   * characters, most of them repeated from the card beside it, and every one
   * of them wrong the moment a class is added to the assessment. The gallery
   * then lists four cards whose names differ only in which classes they
   * happened to cover on the day they were made.
   *
   * The assessment names it instead — the thing the card is pinned to and the
   * only thing about it that cannot drift: its name, the term it sits in, and
   * its number within that term. "Unit Test III — Term II 1" is short, stable,
   * and sorts next to its siblings in Settings › Report Cards.
   *
   * Each part is dropped when it is missing rather than printed empty: an
   * assessment filed under no term is ordinary while a year is being set up,
   * and "Unit Test III —  0" is not a name anybody typed.
   */
  const thisExam = (sessionExams ?? []).find((row) => row.id === input.examId);
  /* The term and its number are ONE phrase — "Term II 1" — so the name reads
     with a single dash in it. Joining all three on a dash gave "Unit Test III
     — Term II — 1", which looks like three names rather than one. */
  const place = [
    thisExam?.term_id ? termNameById.get(thisExam.term_id) : null,
    thisExam && thisExam.sort_order > 0 ? String(thisExam.sort_order) : null,
  ]
    .filter(Boolean)
    .join(' ');
  const suggestedCardName =
    [thisExam?.name, place].filter(Boolean).join(' — ') || 'Report Card';

  return {
    classes: classList,
    currentClass,
    sections: (sections ?? [])
      .filter((row) => row.class_id === currentClass.id)
      .map((row) => ({ id: row.id, name: row.name })),
    pool,
    existing,
    scales: (scales ?? []).map((row) => ({ id: row.id, name: row.name })),
    builtPerClass,
    summary,
    cardOptions,
    suggestedCardName,
    assessments,
  };
}
