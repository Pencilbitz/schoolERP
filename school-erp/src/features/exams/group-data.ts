import 'server-only';

import { selectAll } from '@/lib/supabase/select-all';
import { createClient } from '@/lib/supabase/server';
import type { GroupCalcMethod, GroupRounding } from '@/features/exams/group-schema';

/** One group as the panel needs it — its settings and what it combines. */
export interface AssessmentGroup {
  id: string;
  termId: string;
  name: string;
  shortName: string | null;
  convertsTo: number;
  calcMethod: GroupCalcMethod;
  bestOfN: number | null;
  rounding: GroupRounding;
  decimals: number;
  cutOffPercent: number | null;
  gradeScaleId: string | null;
  sortOrder: number;
  isActive: boolean;
  /** The assessments it combines, in the order the school listed them. */
  examIds: string[];
}

/**
 * Every group of the session's terms, with its members.
 *
 * Two queries rather than an embedded select: the membership rows carry an
 * order that decides how the group reads back, and a nested PostgREST select
 * gives no way to order the embedded rows independently of the parent.
 */
export async function loadAssessmentGroups(termIds: string[]): Promise<AssessmentGroup[]> {
  if (termIds.length === 0) return [];

  const supabase = await createClient();

  const { data: groups } = await supabase
    .from('exam_assessment_groups')
    .select(
      'id, term_id, name, short_name, converts_to, calc_method, best_of_n, rounding, decimals, cut_off_percent, grade_scale_id, sort_order, is_active',
    )
    .in('term_id', termIds)
    .order('sort_order')
    .order('name');

  const rows = groups ?? [];
  if (rows.length === 0) return [];

  const { data: members } = await supabase
    .from('exam_assessment_group_members')
    .select('group_id, exam_id, sort_order')
    .in(
      'group_id',
      rows.map((row) => row.id),
    )
    .order('sort_order');

  const byGroup = new Map<string, string[]>();
  for (const row of members ?? []) {
    const bucket = byGroup.get(row.group_id);
    if (bucket) bucket.push(row.exam_id);
    else byGroup.set(row.group_id, [row.exam_id]);
  }

  return rows.map((row) => ({
    id: row.id,
    termId: row.term_id,
    name: row.name,
    shortName: row.short_name,
    convertsTo: Number(row.converts_to),
    calcMethod: row.calc_method,
    bestOfN: row.best_of_n,
    rounding: row.rounding,
    decimals: row.decimals,
    cutOffPercent: row.cut_off_percent === null ? null : Number(row.cut_off_percent),
    gradeScaleId: row.grade_scale_id,
    sortOrder: row.sort_order,
    isActive: row.is_active,
    examIds: byGroup.get(row.id) ?? [],
  }));
}

/**
 * What a subject is typically out of in each assessment.
 *
 * ── Why "typically" and not "exactly" ─────────────────────────────────────
 * An assessment does not have one maximum: each subject has its own, and a
 * school may examine Maths out of 100 and Drawing out of 50 in the same paper.
 * The editor needs a figure only to work its example — "50 + 50 = 100, shown as
 * 50" — so it takes the commonest maximum among the subjects actually keyed,
 * which is the one a school would say if asked "what is your unit test out
 * of?". Null where nothing has been keyed yet, and the editor then says so
 * rather than inventing a number.
 *
 * The real arithmetic never reads this: `exam_group_subject_lines` works per
 * subject off the marks themselves. This is for the sentence on the screen.
 */
export async function loadAssessmentMaxima(
  examIds: string[],
): Promise<Map<string, number>> {
  if (examIds.length === 0) return new Map();

  const supabase = await createClient();
  /*
   * Every mark, not the first thousand.
   *
   * This counts which `max_marks` a subject is most often out of, across every
   * exam in the group. `exam_marks` is one row per child PER SUBJECT, so a class
   * of three hundred with six subjects passes the thousand-row ceiling inside a
   * single exam — and a truncated read here does not shorten a list, it changes
   * the MODE. The figure every group column is scaled against would be decided
   * by whichever rows happened to arrive.
   */
  const data = await selectAll<{ exam_id: string; max_marks: number }>(
    () => supabase.from('exam_marks').select('exam_id, max_marks').in('exam_id', examIds),
    { label: 'exam_marks/group-max' },
  );

  /* Counted rather than averaged: the mean of 100 and 50 is 75, which is what
     no subject is out of. The mode is a maximum that actually exists. */
  const tally = new Map<string, Map<number, number>>();
  for (const row of data ?? []) {
    const max = Number(row.max_marks);
    if (!Number.isFinite(max) || max <= 0) continue;
    const counts = tally.get(row.exam_id) ?? new Map<number, number>();
    counts.set(max, (counts.get(max) ?? 0) + 1);
    tally.set(row.exam_id, counts);
  }

  const out = new Map<string, number>();
  for (const [examId, counts] of tally) {
    let best: number | null = null;
    let seen = 0;
    for (const [max, count] of counts) {
      if (count > seen || (count === seen && best !== null && max > best)) {
        best = max;
        seen = count;
      }
    }
    if (best !== null) out.set(examId, best);
  }
  return out;
}

/**
 * Every active group of an exam's term, resolved for a set of children.
 *
 * ── Why this is one call for a whole class ────────────────────────────────
 * `exam_group_subject_lines` answers for one child, which is the right grain
 * for the arithmetic and the wrong one for printing thirty cards: a class of
 * forty with two groups is eighty round trips before a single page is drawn.
 * The loop is here rather than in each print path so there is one place that
 * knows it — and so a path that forgets to call it prints blank columns rather
 * than wrong ones.
 *
 * Returns a map of student id → the `groupColumns` shape a `ReportCard` takes.
 * A term with no groups gives an empty map, and every `{{line_group_N}}`
 * resolves to '' — the same rule a switched-off `show_marks` follows.
 */
export async function loadGroupColumnsForExam(
  examId: string,
  studentIds: string[],
): Promise<Map<string, { seq: number; label: string; bySubject: Record<string, string> }[]>> {
  const out = new Map<
    string,
    { seq: number; label: string; bySubject: Record<string, string> }[]
  >();
  if (studentIds.length === 0) return out;

  const supabase = await createClient();

  const { data: exam } = await supabase
    .from('exams')
    .select('term_id')
    .eq('id', examId)
    .maybeSingle();

  if (!exam?.term_id) return out;

  const groups = (await loadAssessmentGroups([exam.term_id]))
    .filter((group) => group.isActive && group.examIds.length > 0)
    /* Only the four the design can name — see `GROUP_COLUMNS`. A fifth is
       configured and simply has no column to print in, which the setup screen
       is where to notice. */
    .filter((group) => group.sortOrder >= 1 && group.sortOrder <= 4);

  if (groups.length === 0) return out;

  /**
   * One round trip per GROUP, not per group per child (0357).
   *
   * This used to loop `exam_group_subject_lines` over every student — eighty
   * sequential RPCs for a class of forty with two groups, each one re-running
   * the gate and the whole `exam_marks` join. Bearable while the only caller
   * was a print button; not once the result-run builder calls it per
   * class-section, where a full release turned into thousands of round trips.
   *
   * The groups are asked in parallel because they share nothing.
   */
  const answers = await Promise.all(
    groups.map(async (group) => ({
      group,
      lines:
        (
          await supabase.rpc('exam_group_subject_lines_for_roll', {
            p_group_id: group.id,
            p_student_ids: studentIds,
          })
        ).data ?? [],
    })),
  );

  for (const { group, lines } of answers) {
    /* The RPC orders by student, so this walks the result once. A student with
       no line in this group gets no column, which is what an unmarked term
       should print — `reportCardValues` turns a missing group into an em dash
       rather than a nought. */
    const bySubjectFor = new Map<string, Record<string, string>>();

    for (const line of lines) {
      if (line.marks_obtained === null) continue;
      const bucket = bySubjectFor.get(line.student_id) ?? {};
      const asNumber = Number(line.marks_obtained);
      bucket[line.subject] = Number.isInteger(asNumber)
        ? String(asNumber)
        : asNumber.toFixed(group.decimals);
      bySubjectFor.set(line.student_id, bucket);
    }

    for (const [studentId, bySubject] of bySubjectFor) {
      const existing = out.get(studentId) ?? [];
      existing.push({
        seq: group.sortOrder,
        label: group.shortName || group.name,
        bySubject,
      });
      out.set(studentId, existing);
    }
  }

  return out;
}
