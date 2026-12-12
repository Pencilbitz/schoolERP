import { allocationResolver } from '@/features/exams/mark-subject';
import { createClient } from '@/lib/supabase/server';
import type { ExamStatus } from '@/types/database';

/**
 * What the exams dashboard knows beyond `exams_dashboard()`.
 *
 * The RPC answers how much has been entered and what it averages to. Both are
 * single numbers, and a single number is the wrong shape for the two questions a
 * head actually asks of a result: *how are the marks spread* and *which subject
 * is the problem*. A cohort averaging 62% with everybody between 58 and 66 and a
 * cohort averaging 62% split between 90s and 30s are the same figure and
 * completely different schools.
 *
 * So this adds the distribution and the per-subject cut, computed in TypeScript
 * from rows the caller can already see — a subject teacher gets their own
 * subjects, not the school's.
 *
 * ── The same two rules as the page ──────────────────────────────────────────
 * Percentages, never raw marks: `max_marks` is copied onto each row precisely
 * because it varies, so a mean of the marks column is a mean of unlike things.
 * And an absent row is excluded rather than counted as nought — a child who was
 * ill did not score nothing.
 */

/** PostgREST's `max_rows`. A whole session's marks exceed it comfortably. */
const PAGE = 1000;

async function readPaged<Row>(
  read: (from: number, to: number) => PromiseLike<{ data: Row[] | null }>,
  maxPages: number,
): Promise<{ rows: Row[]; capped: boolean }> {
  const rows: Row[] = [];

  for (let page = 0; page < maxPages; page += 1) {
    const { data } = await read(page * PAGE, page * PAGE + PAGE - 1);
    const batch = data ?? [];
    rows.push(...batch);
    if (batch.length < PAGE) return { rows, capped: false };
  }

  return { rows, capped: true };
}

/**
 * The bands the distribution is cut into. Chosen to match how Indian schools
 * actually talk about a result — a first class, a distinction — rather than as
 * even tenths, which put the boundary in the middle of the grades everybody
 * cares about.
 */
const BANDS: { label: string; from: number; to: number }[] = [
  { label: 'Below 33%', from: 0, to: 32.999 },
  { label: '33–49%', from: 33, to: 49.999 },
  { label: '50–59%', from: 50, to: 59.999 },
  { label: '60–74%', from: 60, to: 74.999 },
  { label: '75–89%', from: 75, to: 89.999 },
  { label: '90% and above', from: 90, to: 1000 },
];

export interface ExamsDashboardAnalytics {
  /** Marks by percentage band, weakest first. */
  distribution: { label: string; value: number; hint: string }[];
  /** Average percent per subject, weakest first — the one worth acting on. */
  bySubject: { name: string; value: number; entries: number }[];
  /** The share of entered marks that were absences, per exam. */
  absences: { name: string; value: number }[];
  /** Marks entered per day over the window, oldest first. */
  entryFlow: { label: string; value: number }[];
  /** Exams whose window has closed with nothing entered against them. */
  stalled: { id: string; name: string; status: ExamStatus; endedOn: string | null }[];
  /** Median of every non-absent mark, which a skewed cohort moves and the mean does not. */
  median: number | null;
  capped: boolean;
}

const EMPTY: ExamsDashboardAnalytics = {
  distribution: [],
  bySubject: [],
  absences: [],
  entryFlow: [],
  stalled: [],
  median: null,
  capped: false,
};

/** How far back the mark-entry trend looks. */
export const ENTRY_WINDOW_DAYS = 30;

export async function loadExamsDashboardAnalytics(
  sessionId: string,
): Promise<ExamsDashboardAnalytics> {
  const supabase = await createClient();

  const { data: exams } = await supabase
    .from('exams')
    .select('id, name, status, ends_on')
    .eq('academic_session_id', sessionId)
    .order('sort_order');

  const examRows = exams ?? [];
  if (examRows.length === 0) return EMPTY;

  const examIds = examRows.map((exam) => exam.id);
  const examName = new Map(examRows.map((exam) => [exam.id, exam.name]));

  const marks = await readPaged<{
    exam_id: string;
    class_subject_id: string | null;
    subject_map_id: string | null;
    max_marks: number;
    marks_obtained: number | null;
    is_absent: boolean;
    created_at: string;
  }>(
    (from, to) =>
      supabase
        .from('exam_marks')
        .select(
          'exam_id, class_subject_id, subject_map_id, max_marks, marks_obtained, is_absent, created_at',
        )
        .in('exam_id', examIds)
        .order('created_at', { ascending: false })
        .range(from, to),
    8,
  );

  const rows = marks.rows;

  /* ---- Subject names ------------------------------------------------------ */

  /*
    Which allocation each mark belongs to, however it was keyed — the rule lives
    in `mark-subject.ts` and is shared with `graph-data`, which used to spell it
    with the operands the other way round. Reading only `class_subject_id` left
    "Weakest subjects" showing its empty state on a school with a full year of
    marks, which is what 0351 fixed on the SQL side of this same page.
  */
  const { allocationOf, allocationIds: subjectIds } = await allocationResolver(rows);

  // Two flat reads and a map rather than a PostgREST embed: `class_subjects`
  // declares no relationship to `subjects` in the generated contract, so the
  // embedded form does not typecheck — and the house style here is the pair
  // anyway (see `teacher-mapping-queries`).
  const subjectName = new Map<string, string>();
  if (subjectIds.length > 0) {
    const { data: classSubjects } = await supabase
      .from('class_subjects')
      .select('id, subject_id')
      .in('id', subjectIds.slice(0, PAGE));

    const wanted = [...new Set((classSubjects ?? []).map((row) => row.subject_id))];
    const { data: subjectRows } = wanted.length
      ? await supabase.from('subjects').select('id, name').in('id', wanted)
      : { data: [] as { id: string; name: string }[] };

    const nameById = new Map((subjectRows ?? []).map((row) => [row.id, row.name]));
    for (const row of classSubjects ?? []) {
      const name = nameById.get(row.subject_id);
      if (name) subjectName.set(row.id, name);
    }
  }

  /* ---- The distribution --------------------------------------------------- */

  // An absent row and a row on a paper marked out of nothing are both excluded:
  // the first did not score, and the second cannot be turned into a percentage.
  const scored = rows.filter(
    (row) => !row.is_absent && row.marks_obtained !== null && row.max_marks > 0,
  );

  const percents = scored.map((row) => (row.marks_obtained! / row.max_marks) * 100);
  const total = percents.length;

  const distribution = BANDS.map((band) => {
    const n = percents.filter((percent) => percent >= band.from && percent <= band.to).length;
    return {
      label: band.label,
      value: n,
      hint: total > 0 ? `${((n / total) * 100).toFixed(1)}% of marks entered` : '',
    };
  });

  const sorted = [...percents].sort((a, b) => a - b);
  const median =
    sorted.length === 0
      ? null
      : sorted.length % 2 === 1
        ? sorted[(sorted.length - 1) / 2]
        : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;

  /* ---- By subject --------------------------------------------------------- */

  const subjects = new Map<string, { sum: number; n: number }>();
  for (const row of scored) {
    const allocation = allocationOf(row);
    const name = allocation ? subjectName.get(allocation) : undefined;
    if (!name) continue;
    const bucket = subjects.get(name) ?? { sum: 0, n: 0 };
    bucket.sum += (row.marks_obtained! / row.max_marks) * 100;
    bucket.n += 1;
    subjects.set(name, bucket);
  }

  // Weakest first: a ranked list of one's own subjects is worth having when the
  // top of it is the one that needs a conversation.
  const bySubject = [...subjects.entries()]
    .map(([name, bucket]) => ({ name, value: bucket.sum / bucket.n, entries: bucket.n }))
    .sort((a, b) => a.value - b.value)
    .slice(0, 10);

  /* ---- Absences ----------------------------------------------------------- */

  const absenceByExam = new Map<string, { absent: number; total: number }>();
  for (const row of rows) {
    const bucket = absenceByExam.get(row.exam_id) ?? { absent: 0, total: 0 };
    bucket.total += 1;
    if (row.is_absent) bucket.absent += 1;
    absenceByExam.set(row.exam_id, bucket);
  }

  const absences = [...absenceByExam.entries()]
    .filter(([, bucket]) => bucket.absent > 0)
    .map(([id, bucket]) => ({
      name: examName.get(id) ?? 'Unnamed exam',
      value: (bucket.absent / bucket.total) * 100,
    }))
    .sort((a, b) => b.value - a.value);

  /* ---- Entry over time ---------------------------------------------------- */

  const days = new Map<string, number>();
  for (let i = ENTRY_WINDOW_DAYS - 1; i >= 0; i -= 1) {
    days.set(new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10), 0);
  }
  for (const row of rows) {
    const key = row.created_at.slice(0, 10);
    if (days.has(key)) days.set(key, (days.get(key) ?? 0) + 1);
  }

  const entryFlow = [...days.entries()].map(([day, value]) => ({
    label: new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      timeZone: 'UTC',
    }),
    value,
  }));

  /* ---- Stalled ------------------------------------------------------------ */

  // An exam whose last paper is behind us with no mark against it. Not an error
  // — entry may simply be late — but it is the thing that quietly delays a whole
  // set of report cards, and nothing else on the page would say so.
  const today = new Date().toISOString().slice(0, 10);
  const entered = new Set(rows.map((row) => row.exam_id));
  const stalled = examRows
    .filter(
      (exam) =>
        exam.status !== 'published' &&
        exam.ends_on !== null &&
        exam.ends_on < today &&
        !entered.has(exam.id),
    )
    .map((exam) => ({
      id: exam.id,
      name: exam.name,
      status: exam.status as ExamStatus,
      endedOn: exam.ends_on,
    }));

  return { distribution, bySubject, absences, entryFlow, stalled, median, capped: marks.capped };
}
