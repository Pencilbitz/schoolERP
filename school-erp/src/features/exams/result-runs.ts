import 'server-only';

import type { ExamResultRunStatus } from '@/types/database';
import { createClient } from '@/lib/supabase/server';

/**
 * The result runs a school has built, and what it takes to start another.
 *
 * ── Why the list is not filtered to one assessment ────────────────────────
 * The screen it feeds is the office's worklist, not an assessment's detail
 * page. "What have we got out, and what is still sitting unbuilt" is a question
 * about the week, and answering it per-exam would mean picking an assessment
 * before being allowed to see whether anything needs doing. The row names its
 * own assessment, so the list reads without one.
 */

export interface ResultRunListRow {
  id: string;
  examId: string;
  examName: string;
  examStatus: string;
  classId: string;
  className: string;
  sectionId: string | null;
  sectionName: string | null;
  /** "6 B" or "6" — what the row is called. */
  label: string;
  /** The term the assessment sits under. The list filters on it. */
  termId: string | null;
  termName: string | null;
  status: ExamResultRunStatus;
  releaseFrom: string | null;
  releaseUntil: string | null;
  cardCount: number;
  rollCount: number;
  generatedAt: string | null;
  /** Whether bytes actually exist. The download button reads this, not status. */
  hasFile: boolean;
  fileSize: number | null;
  error: string | null;
  publishedAt: string | null;
  createdByName: string | null;
  createdAt: string;
  /** The design these cards were laid out in. Null until they are built. */
  templateName: string | null;
  /** When the families were told, off the publication this run created. */
  notifiedAt: string | null;
  /**
   * The most recent mark change anywhere in this assessment.
   *
   * Assessment-wide rather than this class's own marks, and that is a
   * deliberate limit rather than an oversight: narrowing it to the class would
   * mean resolving every changed mark's student to a class on every page load,
   * and the question the banner answers — "is this PDF older than the marks
   * behind it" — is answered honestly at the assessment level. The row says
   * "marks in this assessment changed", which is what is actually known.
   */
  marksChangedAt: string | null;
  /**
   * When the design these cards were laid out in was last touched.
   *
   * `document_templates.updated_at`, read for the run's OWN `template_id` —
   * the design that was actually fetched at build time, not whichever one
   * would win today. A `touch_updated_at` trigger (0007) bumps it on every
   * update, so this catches an edit in the block designer, a page size, one of
   * the four show-switches, and a change of class/term/assessment mapping —
   * all four of which change what a rebuild would produce.
   *
   * A pure RENAME bumps it too and changes nothing that prints. That is the
   * one false positive, and it is the right side to err on: the cost is an
   * unnecessary rebuild, and the cost of the other error is a family holding a
   * card drawn to a layout the school has replaced.
   */
  designChangedAt: string | null;
  /** Marks moved after these cards were built. */
  staleMarks: boolean;
  /** The design moved after these cards were built. */
  staleDesign: boolean;
  /** Either of the two — the file on record is behind what it claims. */
  stale: boolean;
}

export interface ResultRunWorkspace {
  runs: ResultRunListRow[];
  exams: {
    id: string;
    name: string;
    status: string;
    termId: string | null;
    termName: string | null;
  }[];
  terms: { id: string; name: string }[];
  classes: { id: string; name: string }[];
  sections: { id: string; classId: string; name: string }[];
  /** Class ids each assessment actually examines — the form narrows to these. */
  examinedBy: Record<string, string[]>;
}

/** How many runs the list shows before it stops. A term's worth of work. */
export const RUN_LIMIT = 60;

export async function loadResultRuns(
  academicSessionId: string,
): Promise<ResultRunWorkspace> {
  const supabase = await createClient();

  const [{ data: runs }, { data: exams }, { data: classes }, { data: sections }, { data: terms }] =
    await Promise.all([
      supabase
        .from('exam_result_runs')
        // One literal, deliberately: the client infers the row type from this
        // string, and a concatenation infers nothing — every column comes back
        // as `any` and the mapping below stops being checked at all.
        .select(
          'id, exam_id, class_id, section_id, status, release_from, release_until, card_count, roll_count, generated_at, file_path, file_size, error, published_at, created_by_name, created_at, template_id, publication_id',
        )
        .eq('academic_session_id', academicSessionId)
        .order('created_at', { ascending: false })
        .limit(RUN_LIMIT),
      supabase
        .from('exams')
        .select('id, name, status, term_id, sort_order, starts_on')
        .eq('academic_session_id', academicSessionId)
        .order('sort_order')
        .order('starts_on', { nullsFirst: false })
        .order('name'),
      supabase
        .from('classes')
        .select('id, name')
        .eq('academic_session_id', academicSessionId)
        .order('sort_order'),
      supabase.from('sections').select('id, class_id, name').order('sort_order'),
      supabase
        .from('terms')
        .select('id, name')
        .eq('academic_session_id', academicSessionId)
        .order('sort_order')
        .order('name'),
    ]);

  const examList = exams ?? [];
  const classList = classes ?? [];
  const sectionList = sections ?? [];
  const termName = new Map((terms ?? []).map((row) => [row.id, row.name]));
  const className = new Map(classList.map((row) => [row.id, row.name]));
  const sectionName = new Map(sectionList.map((row) => [row.id, row.name]));
  const examById = new Map(examList.map((row) => [row.id, row]));

  /**
   * Which classes each assessment examines.
   *
   * One query for every assessment at once rather than one per assessment: a
   * school with fifteen of them would otherwise make fifteen round trips just
   * to draw the class picker. Offering a class the assessment does not examine
   * would let somebody build a run over an empty roll and only find out at
   * generate time.
   */
  const { data: maps } = examList.length
    ? await supabase
        .from('exam_subject_maps')
        .select('exam_id, class_id')
        .in(
          'exam_id',
          examList.map((row) => row.id),
        )
    : { data: [] };

  const examinedBy: Record<string, string[]> = {};
  for (const row of maps ?? []) {
    const list = (examinedBy[row.exam_id] ??= []);
    if (!list.includes(row.class_id)) list.push(row.class_id);
  }

  const runRows = runs ?? [];

  /**
   * Three things a row shows that are not columns on it.
   *
   * The design's NAME, because "which card did this go out on" is a question
   * the office asks in words and `template_id` answers in a uuid. When the
   * families were told, which lives on the publication the run created — a run
   * that has released and a run that has told the parents are two different
   * states and the list flattened them into one. And the latest mark change in
   * the assessment, which is the only way a built PDF can be silently behind
   * the marks it claims to print.
   *
   * All three are looked up by id off rows already fetched, so a school with
   * no runs makes none of these queries.
   */
  const templateIds = [
    ...new Set(runRows.map((row) => row.template_id).filter((id): id is string => Boolean(id))),
  ];
  const publicationIds = [
    ...new Set(runRows.map((row) => row.publication_id).filter((id): id is string => Boolean(id))),
  ];
  /** Only an assessment something was actually built from can be behind. */
  const builtExamIds = [
    ...new Set(runRows.filter((row) => row.generated_at).map((row) => row.exam_id)),
  ];

  const designName = new Map<string, string>();
  /* `updated_at` rides along on a query that was already being made — see
     `ResultRunListRow.designChangedAt` for what it does and does not catch. */
  const designChanged = new Map<string, string>();
  if (templateIds.length) {
    const { data } = await supabase
      .from('document_templates')
      .select('id, name, updated_at')
      .in('id', templateIds);
    for (const row of data ?? []) {
      designName.set(row.id, row.name);
      if (row.updated_at) designChanged.set(row.id, row.updated_at);
    }
  }

  const toldAt = new Map<string, string | null>();
  if (publicationIds.length) {
    const { data } = await supabase
      .from('exam_publications')
      .select('id, notified_at')
      .in('id', publicationIds);
    for (const row of data ?? []) toldAt.set(row.id, row.notified_at);
  }

  /**
   * One row per assessment, not one per mark: the newest `updated_at` is the
   * whole answer, so the query reads a single row however many marks a school
   * keyed that morning.
   */
  const markChanged = new Map<string, string>();
  await Promise.all(
    builtExamIds.map(async (id) => {
      const { data } = await supabase
        .from('exam_marks')
        .select('updated_at')
        .eq('exam_id', id)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (data?.updated_at) markChanged.set(id, data.updated_at);
    }),
  );

  const list: ResultRunListRow[] = runRows.map((row) => {
    const exam = examById.get(row.exam_id);
    const cls = className.get(row.class_id) ?? 'Class';
    const section = row.section_id ? (sectionName.get(row.section_id) ?? null) : null;
    const marksChangedAt = markChanged.get(row.exam_id) ?? null;
    const designChangedAt = row.template_id
      ? (designChanged.get(row.template_id) ?? null)
      : null;
    /* Both read the same way: something the cards were built FROM moved after
       they were built. Nothing is stale until there is a `generated_at` to be
       later than — an unbuilt run is not behind, it is unbuilt. */
    const after = (moment: string | null) =>
      Boolean(row.generated_at && moment && Date.parse(moment) > Date.parse(row.generated_at));
    const staleMarks = after(marksChangedAt);
    const staleDesign = after(designChangedAt);
    return {
      id: row.id,
      examId: row.exam_id,
      examName: exam?.name ?? 'That assessment',
      examStatus: exam?.status ?? 'draft',
      classId: row.class_id,
      className: cls,
      sectionId: row.section_id,
      sectionName: section,
      label: section ? `${cls} ${section}` : cls,
      termId: exam?.term_id ?? null,
      termName: exam?.term_id ? (termName.get(exam.term_id) ?? null) : null,
      status: row.status,
      releaseFrom: row.release_from,
      releaseUntil: row.release_until,
      cardCount: row.card_count,
      rollCount: row.roll_count,
      generatedAt: row.generated_at,
      hasFile: Boolean(row.file_path),
      fileSize: row.file_size,
      error: row.error,
      publishedAt: row.published_at,
      createdByName: row.created_by_name,
      createdAt: row.created_at,
      templateName: row.template_id ? (designName.get(row.template_id) ?? null) : null,
      notifiedAt: row.publication_id ? (toldAt.get(row.publication_id) ?? null) : null,
      marksChangedAt,
      designChangedAt,
      staleMarks,
      staleDesign,
      stale: staleMarks || staleDesign,
    };
  });

  return {
    runs: list,
    exams: examList.map((row) => ({
      id: row.id,
      name: row.name,
      status: row.status,
      termId: row.term_id ?? null,
      termName: row.term_id ? (termName.get(row.term_id) ?? null) : null,
    })),
    terms: (terms ?? []).map((row) => ({ id: row.id, name: row.name })),
    classes: classList,
    sections: sectionList.map((row) => ({
      id: row.id,
      classId: row.class_id,
      name: row.name,
    })),
    examinedBy,
  };
}

/**
 * One run's file, read back for the download route.
 *
 * The row is fetched first and by id, so the run's own RLS decides whether this
 * caller may have it. The object path is never taken from the request — a
 * request that could name its own path could name another school's.
 */
export async function readRunFile(
  id: string,
): Promise<{ buffer: Buffer; fileName: string } | null> {
  const supabase = await createClient();

  const { data: run } = await supabase
    .from('exam_result_runs')
    .select('file_name, file_path, status')
    .eq('id', id)
    .maybeSingle();

  if (!run?.file_path) return null;

  const { data, error } = await supabase.storage.from(RUN_BUCKET).download(run.file_path);
  if (error || !data) return null;

  return {
    buffer: Buffer.from(await data.arrayBuffer()),
    fileName: safeName(run.file_name || 'report-cards.pdf'),
  };
}

export const RUN_BUCKET = 'exam-result-cards';

/** A filename that survives a Content-Disposition header and a Windows folder. */
export function safeName(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9._ -]/g, '-').trim();
  return cleaned.slice(0, 120) || 'report-cards.pdf';
}
