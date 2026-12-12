'use server';

import { revalidatePath } from 'next/cache';

import { createCrudActions } from '@/lib/actions/crud';
import {
  fail,
  failed,
  invalid,
  isRedirectError,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import {
  assessmentPlacementSchema,
  examActivitySchema,
  gradeScaleMasterSchema,
  importSubjectsSchema,
  passFailConfigSchema,
  rankConfigSchema,
  subjectMapSchema,
} from '@/features/exams/masters-schema';

/**
 * Examination masters — grading scales, subject mapping, activities, policy.
 *
 * Terms and subjects are NOT here: 0126 removed this module's parallel copies,
 * so a term comes from Academic Structure and a subject from Settings. What is
 * left is what the examination module genuinely owns.
 */

const PATHS = ['/exams', '/exams/masters', '/settings/exams'];

function refresh(extra?: string) {
  for (const path of PATHS) revalidatePath(path);
  // Each scale has its own page now, and the default badge on it moves when
  // another scale takes over. A dynamic route needs its type stated, or Next
  // reads the literal `[id]` as a path and revalidates nothing.
  revalidatePath('/exams/masters/[id]', 'page');
  if (extra) revalidatePath(extra);
}

/* -------------------------------------------------------------------------- */
/* Grading scales                                                             */
/* -------------------------------------------------------------------------- */

const scales = createCrudActions({
  table: 'grade_scales',
  page: 'exams',
  schema: gradeScaleMasterSchema,
  revalidate: PATHS,
  label: 'grading scale',
});
export const createGradeScaleMaster = scales.create;
export const updateGradeScaleMaster = scales.update;
export const deleteGradeScaleMaster = scales.remove;

/** As with terms: one default per school, so clear the old one in the same act. */
export async function setDefaultGradeScale(id: string): Promise<ActionResult<null>> {
  try {
    const session = await requirePage('exams', 'edit');
    const supabase = await createClient();

    const { error: cleared } = await supabase
      .from('grade_scales')
      .update({ is_default: false })
      .eq('school_id', session.schoolId)
      .eq('is_default', true);
    if (cleared) return failed(cleared, { action: 'setDefaultGradeScale' });

    const { error } = await supabase.from('grade_scales').update({ is_default: true }).eq('id', id);
    if (error) return failed(error, { action: 'setDefaultGradeScale' });
    refresh();
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'setDefaultGradeScale' });
  }
}

/* -------------------------------------------------------------------------- */
/* Placing an assessment under a term                                         */
/* -------------------------------------------------------------------------- */

export async function placeAssessment(input: unknown): Promise<ActionResult<null>> {
  try {
    await requirePage('exams', 'edit');
    const parsed = assessmentPlacementSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();
    const { error } = await supabase
      .from('exams')
      .update({
        term_id: parsed.data.term_id,
        assessment_type: parsed.data.assessment_type,
        sort_order: parsed.data.sort_order,
      })
      .eq('id', parsed.data.exam_id);

    if (error) return failed(error, { action: 'placeAssessment' });
    refresh(`/exams/${parsed.data.exam_id}`);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'placeAssessment' });
  }
}

/* -------------------------------------------------------------------------- */
/* Mapping subjects into an assessment                                        */
/* -------------------------------------------------------------------------- */

/**
 * §2.3's Import Subjects — from the school's ONE subject list.
 *
 * What is picked is a `class_subjects` allocation, so the class, the section
 * and the subject arrive together and the assessment cannot examine a subject
 * the class does not take (0126). `counts_to_total` is seeded from the
 * subject's own `is_graded`, which has meant exactly that since 0015 — a
 * co-scholastic subject prints without moving the percentage unless somebody
 * says otherwise.
 *
 * Re-importing is not an error: rows already mapped are skipped and the count
 * reports what actually arrived, so ticking one more subject and pressing the
 * button again does what the person meant.
 */
export async function importSubjects(
  input: unknown,
): Promise<ActionResult<{ added: number; skipped: number }>> {
  try {
    const session = await requirePage('exams', 'edit');
    const parsed = importSubjectsSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();

    const [{ data: existing }, { data: allocations }] = await Promise.all([
      supabase
        .from('exam_subject_maps')
        .select('class_subject_id')
        .eq('exam_id', parsed.data.exam_id),
      supabase
        .from('class_subjects')
        .select('id, subject_id, sort_order')
        .in('id', parsed.data.class_subject_ids),
    ]);

    const already = new Set((existing ?? []).map((row) => row.class_subject_id));
    const fresh = (allocations ?? []).filter((row) => !already.has(row.id));

    if (fresh.length > 0) {
      const { data: subjects } = await supabase
        .from('subjects')
        .select('id, is_graded')
        .in('id', fresh.map((row) => row.subject_id));
      const graded = new Map((subjects ?? []).map((row) => [row.id, row.is_graded]));

      const { error } = await supabase.from('exam_subject_maps').insert(
        fresh.map((allocation, index) => ({
          school_id: session.schoolId,
          exam_id: parsed.data.exam_id,
          class_subject_id: allocation.id,
          counts_to_total: graded.get(allocation.subject_id) ?? true,
          sort_order: allocation.sort_order ?? already.size + index,
        })),
      );
      if (error) return failed(error, { action: 'fresh' });
    }

    refresh(`/exams/${parsed.data.exam_id}`);
    return ok({
      added: fresh.length,
      skipped: parsed.data.class_subject_ids.length - fresh.length,
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'fresh' });
  }
}

/**
 * Save a subject's calculation rule.
 *
 * ── Why a custom formula is evaluated before it is stored ─────────────────
 * 0106's recalculation HOLDS an out-of-range result at the boundary rather than
 * raising, because refusing the write there would block a teacher's save on
 * somebody else's setup mistake. That is only defensible if the mistake is
 * caught where the person who can fix it is standing — here. The formula is run
 * twice, with every activity at full marks and at nought, and both ends must
 * land inside what the school says the formula is out of.
 */
export async function updateSubjectMap(id: string, input: unknown): Promise<ActionResult<null>> {
  try {
    await requirePage('exams', 'edit');
    const parsed = subjectMapSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();

    if (parsed.data.calc_method === 'custom') {
      const problem = await checkFormula(
        id,
        parsed.data.custom_formula ?? '',
        parsed.data.custom_out_of ?? 0,
      );
      if (problem) return fail(problem, { custom_formula: [problem] });
    }

    const { data: row, error } = await supabase
      .from('exam_subject_maps')
      .update(parsed.data)
      .eq('id', id)
      .select('exam_id')
      .single();

    if (error) return failed(error, { action: 'updateSubjectMap' });
    refresh(`/exams/${row.exam_id}`);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'updateSubjectMap' });
  }
}

export async function removeSubjectMap(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('exams', 'edit');
    const supabase = await createClient();

    const { data: row } = await supabase
      .from('exam_subject_maps')
      .select('exam_id')
      .eq('id', id)
      .maybeSingle();

    const { error } = await supabase.from('exam_subject_maps').delete().eq('id', id);
    if (error) return failed(error, { action: 'removeSubjectMap' });

    refresh(row?.exam_id ? `/exams/${row.exam_id}` : undefined);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'removeSubjectMap' });
  }
}

/* -------------------------------------------------------------------------- */
/* Activities                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * §2.4 and §9.1. The unique index on (subject_map_id, serial_no) is what
 * actually stops two activities sharing a position; this turns its 23505 into
 * a message attached to the serial-number field, which is where the person
 * typing can see it.
 */
export async function saveActivity(
  input: unknown,
  activityId?: string,
): Promise<ActionResult<{ id: string }>> {
  try {
    const session = await requirePage('exams', 'edit');
    const parsed = examActivitySchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const { subject_map_id, ...values } = parsed.data;
    const supabase = await createClient();

    /**
     * 0194 made the serial number unique among SIBLINGS rather than across the
     * whole subject, so the message has to say which set it clashed in — "used
     * in this subject" sends somebody hunting through the wrong list.
     */
    const duplicate = () =>
      values.parent_id
        ? fail('Another component of this activity already uses that serial number.', {
            serial_no: ['Already used in this activity'],
          })
        : fail('Another activity in this subject already uses that serial number.', {
            serial_no: ['Already used in this subject'],
          });

    if (activityId) {
      const { error } = await supabase.from('exam_activities').update(values).eq('id', activityId);
      if (error) return error.code === '23505' ? duplicate() : failed(error, { action: 'duplicate' });
      refresh();
      return ok({ id: activityId });
    }

    const { data, error } = await supabase
      .from('exam_activities')
      .insert({ ...values, subject_map_id, school_id: session.schoolId })
      .select('id')
      .single();

    if (error) return error.code === '23505' ? duplicate() : failed(error, { action: 'duplicate' });
    refresh();
    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'duplicate' });
  }
}

/* -------------------------------------------------------------------------- */
/* Reordering — §54                                                           */
/*                                                                            */
/* Both go through 0195's functions rather than writing `serial_no` here. The  */
/* unique serial index refuses a row-by-row swap — moving Oral to place 1      */
/* while Written still holds it — so a reorder applied one row at a time from  */
/* the client leaves the list half-changed, with the write that FAILED being   */
/* the one the person asked for. One statement, one transaction, or nothing.   */
/* -------------------------------------------------------------------------- */

export async function reorderActivities(ids: string[]): Promise<ActionResult<null>> {
  try {
    await requirePage('exams', 'edit');
    if (ids.length < 2) return ok(null);

    const supabase = await createClient();
    const { error } = await supabase.rpc('exam_reorder_activities', { p_ids: ids });
    if (error) return failed(error, { action: 'reorderActivities' });

    refresh();
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'reorderActivities' });
  }
}

export async function reorderSubjectMaps(ids: string[]): Promise<ActionResult<null>> {
  try {
    await requirePage('exams', 'edit');
    if (ids.length < 2) return ok(null);

    const supabase = await createClient();
    const { error } = await supabase.rpc('exam_reorder_subject_maps', { p_ids: ids });
    if (error) return failed(error, { action: 'reorderSubjectMaps' });

    refresh();
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'reorderSubjectMaps' });
  }
}

/* -------------------------------------------------------------------------- */
/* Cloning — §55, §56, §57                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Copy an assessment's setup.
 *
 * The result is reported rather than swallowed: a copy that could not carry
 * three subjects across looks exactly like one that worked, and the school
 * finds out when a report card prints short. `exam_clone` returns them by name
 * and this turns that into the sentence the dialog shows.
 */
export async function cloneExam(input: {
  examId: string;
  name: string;
  sessionId?: string | null;
  termId?: string | null;
}): Promise<ActionResult<{ examId: string; subjects: number; activities: number; skipped: string[] }>> {
  try {
    await requirePage('exams', 'edit');

    const name = input.name.trim();
    if (!name) return fail('Give the copy a name.', { name: ['Required'] });

    const supabase = await createClient();
    const { data, error } = await supabase.rpc('exam_clone', {
      p_exam_id: input.examId,
      p_name: name,
      p_session_id: input.sessionId ?? null,
      p_term_id: input.termId ?? null,
    });

    if (error) return failed(error, { action: 'cloneExam' });

    refresh();
    return ok({
      examId: data.exam_id,
      subjects: data.subjects,
      activities: data.activities,
      skipped: data.skipped ?? [],
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'cloneExam' });
  }
}

export async function deleteActivity(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('exams', 'edit');
    const supabase = await createClient();
    const { error } = await supabase.from('exam_activities').delete().eq('id', id);
    if (error) return failed(error, { action: 'deleteActivity' });
    refresh();
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'deleteActivity' });
  }
}

/**
 * Run a formula at both ends of its range and report the first thing wrong.
 *
 * Returns a sentence, or null if the formula is sound. The evaluator raises on
 * anything it cannot parse or bind, and that message is already written for a
 * person — it names the offending token — so it is passed through rather than
 * replaced with something vaguer.
 */
async function checkFormula(
  subjectMapId: string,
  formula: string,
  outOf: number,
): Promise<string | null> {
  const supabase = await createClient();

  const { data: activities } = await supabase
    .from('exam_activities')
    .select('serial_no, max_marks, converts_to, calc_included')
    .eq('subject_map_id', subjectMapId);

  const included = (activities ?? []).filter((row) => row.calc_included);
  if (included.length === 0) {
    return 'Add the activities first — a formula has nothing to refer to yet.';
  }

  const full: Record<string, number> = {};
  const empty: Record<string, number> = {};
  for (const activity of included) {
    const weight = Number(activity.converts_to ?? activity.max_marks);
    full[`a${activity.serial_no}`] = weight;
    full[`m${activity.serial_no}`] = weight;
    empty[`a${activity.serial_no}`] = 0;
    empty[`m${activity.serial_no}`] = weight;
  }

  for (const [label, vars] of [
    ['with every activity at full marks', full],
    ['with every activity at nought', empty],
  ] as const) {
    const { data, error } = await supabase.rpc('exam_eval_formula', {
      p_formula: formula,
      p_vars: vars,
    });

    if (error) return error.message;
    if (data === null) return `The formula has no answer ${label} — check for a division by zero.`;

    const value = Number(data);
    if (value < 0) {
      return `The formula gives ${value} ${label}, and a subject total cannot be negative.`;
    }
    if (value > outOf) {
      return `The formula gives ${value} ${label}, which is more than the ${outOf} it is meant to be out of.`;
    }
  }

  return null;
}

/* -------------------------------------------------------------------------- */
/* Rank and pass/fail policy — §3.4 and §3.5                                   */
/*                                                                            */
/* Both tables resolve exam-and-class before exam before class before school   */
/* (0106). These actions write ONE level of that at a time — the school rule,  */
/* or one assessment's override — because a form that edited whichever row     */
/* happened to match would silently rewrite the school default from a screen   */
/* that said it was editing one exam.                                          */
/* -------------------------------------------------------------------------- */

/**
 * The table name is only known at runtime, so Supabase's per-table generics
 * collapse to a union it cannot resolve. Narrowing to this keeps the widening
 * in one place instead of leaking `any` — the payload is already validated by
 * its Zod schema, and `school_id` still comes from the session.
 */
interface DynamicPolicyClient {
  from(table: string): {
    select(columns: string): {
      eq(column: string, value: string): PolicyQuery;
    };
  };
  insert(values: Record<string, unknown>): PromiseLike<{ error: { message?: string } | null }>;
}

interface PolicyQuery {
  eq(column: string, value: string): PolicyQuery;
  is(column: string, value: null): PolicyQuery;
  maybeSingle(): PromiseLike<{ data: { id: string } | null }>;
}

/**
 * Which rule is being written: the school's, one class's, or one assessment's.
 *
 * 0106 gave both policy tables an `exam_id` and a `class_id` and resolves them
 * most-specific-first; until now only the school row (both null) and an
 * assessment row had a screen. A scope object rather than two loose ids so a
 * caller cannot pass a class and forget the exam — the pair IS the address of
 * the row, and the partial unique indexes on those tables enforce exactly the
 * four combinations below.
 */
export interface PolicyScope {
  examId?: string | null;
  classId?: string | null;
}

async function savePolicy(
  table: 'exam_rank_configs' | 'exam_passfail_configs',
  values: Record<string, unknown>,
  scope: PolicyScope,
): Promise<ActionResult<null>> {
  const session = await requirePage('exams', 'edit');
  const supabase = await createClient();
  const db = supabase as unknown as DynamicPolicyClient;

  const examId = scope.examId ?? null;
  const classId = scope.classId ?? null;

  let existing = db.from(table).select('id').eq('school_id', session.schoolId);
  existing = examId ? existing.eq('exam_id', examId) : existing.is('exam_id', null);
  existing = classId ? existing.eq('class_id', classId) : existing.is('class_id', null);
  const { data: found } = await existing.maybeSingle();

  if (found) {
    const { error } = await supabase
      .from(table)
      .update(values as never)
      .eq('id', found.id);
    if (error) return failed(error, { action: 'savePolicy' });
  } else {
    const { error } = await supabase.from(table).insert({
      ...values,
      school_id: session.schoolId,
      exam_id: examId,
      class_id: classId,
    } as never);
    if (error) return failed(error, { action: 'savePolicy' });
  }

  refreshPolicy(scope);
  return ok(null);
}

/** Every address a policy is read at, after one of them is written. */
function refreshPolicy(scope: PolicyScope) {
  refresh(scope.examId ? `/exams/${scope.examId}` : undefined);
  revalidatePath('/settings/exams');
  revalidatePath('/settings/exams/class/[classId]', 'page');
  revalidatePath('/settings/exams/assessment/[examId]', 'page');
}

/**
 * Drop an override so the scope inherits again.
 *
 * Deleting the row rather than copying the parent's values into it: a class
 * that "follows the school rule" must keep following it when the school rule
 * changes, and a copy stops the day it is made. There is nothing to delete at
 * the school scope — that row IS the fallback — so it is refused rather than
 * silently doing nothing.
 */
async function dropPolicy(
  table: 'exam_rank_configs' | 'exam_passfail_configs',
  scope: PolicyScope,
): Promise<ActionResult<null>> {
  const session = await requirePage('exams', 'edit');
  if (!scope.examId && !scope.classId) {
    return fail('The school rule is what everything falls back to — it cannot be removed.');
  }

  const supabase = await createClient();
  let query = supabase.from(table).delete().eq('school_id', session.schoolId);
  query = scope.examId ? query.eq('exam_id', scope.examId) : query.is('exam_id', null);
  query = scope.classId ? query.eq('class_id', scope.classId) : query.is('class_id', null);

  const { error } = await query;
  if (error) return failed(error, { action: 'dropPolicy' });

  refreshPolicy(scope);
  return ok(null);
}

export async function saveRankConfig(
  input: unknown,
  scope: PolicyScope = {},
): Promise<ActionResult<null>> {
  try {
    const parsed = rankConfigSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);
    return await savePolicy('exam_rank_configs', parsed.data, scope);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'saveRankConfig' });
  }
}

export async function savePassFailConfig(
  input: unknown,
  scope: PolicyScope = {},
): Promise<ActionResult<null>> {
  try {
    const parsed = passFailConfigSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);
    return await savePolicy('exam_passfail_configs', parsed.data, scope);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'savePassFailConfig' });
  }
}

/**
 * Which scale a term, a class or an assessment grades against — 0338.
 *
 * ── Why this is not part of the pass rule ─────────────────────────────────
 * It is scoped differently. A pass mark is stated per class and per
 * assessment; a grading scale is also stated per TERM — "the terms are graded,
 * the unit tests are not" — and a term is not a column on the policy tables.
 * A rule table of its own, with the same most-specific-first resolution, so
 * the idea a school already learned for rank and pass carries over.
 */
export interface GradeScaleRuleScope {
  termId?: string | null;
  classId?: string | null;
  examId?: string | null;
}

export async function saveGradeScaleRule(
  scope: GradeScaleRuleScope,
  scaleId: string,
): Promise<ActionResult<null>> {
  try {
    const session = await requirePage('exams', 'edit');
    if (!scaleId) return fail('Pick a grading scale.');

    const supabase = await createClient();
    const termId = scope.termId ?? null;
    const classId = scope.classId ?? null;
    const examId = scope.examId ?? null;

    // The database refuses a row that names two scopes; saying so here means
    // the caller gets a sentence rather than a constraint name.
    if ([termId, classId, examId].filter(Boolean).length > 1) {
      return fail('A rule belongs to one scope — a term, a class or an assessment.');
    }

    let existing = supabase
      .from('exam_grade_scale_rules')
      .select('id')
      .eq('school_id', session.schoolId);
    existing = termId ? existing.eq('term_id', termId) : existing.is('term_id', null);
    existing = classId ? existing.eq('class_id', classId) : existing.is('class_id', null);
    existing = examId ? existing.eq('exam_id', examId) : existing.is('exam_id', null);
    const { data: found } = await existing.maybeSingle();

    if (found) {
      const { error } = await supabase
        .from('exam_grade_scale_rules')
        .update({ scale_id: scaleId })
        .eq('id', found.id);
      if (error) return failed(error, { action: 'saveGradeScaleRule' });
    } else {
      const { error } = await supabase.from('exam_grade_scale_rules').insert({
        school_id: session.schoolId,
        term_id: termId,
        class_id: classId,
        exam_id: examId,
        scale_id: scaleId,
      });
      if (error) return failed(error, { action: 'saveGradeScaleRule' });
    }

    refreshScaleRule(scope);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'saveGradeScaleRule' });
  }
}

/** Drop the rule so the scope grades against whatever the scope above it does. */
export async function clearGradeScaleRule(
  scope: GradeScaleRuleScope,
): Promise<ActionResult<null>> {
  try {
    const session = await requirePage('exams', 'edit');
    const supabase = await createClient();

    let query = supabase
      .from('exam_grade_scale_rules')
      .delete()
      .eq('school_id', session.schoolId);
    query = scope.termId ? query.eq('term_id', scope.termId) : query.is('term_id', null);
    query = scope.classId ? query.eq('class_id', scope.classId) : query.is('class_id', null);
    query = scope.examId ? query.eq('exam_id', scope.examId) : query.is('exam_id', null);

    const { error } = await query;
    if (error) return failed(error, { action: 'clearGradeScaleRule' });

    refreshScaleRule(scope);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'clearGradeScaleRule' });
  }
}

/**
 * Copy one scope's rules onto other classes and assessments.
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * A school states a rule once and means it for fourteen classes. Without this
 * somebody opens fourteen pages and types the same pass mark, grace allowance
 * and rounding rule into each — and the fourteenth is where the typo goes,
 * which nobody finds until a child fails an exam they passed.
 *
 * ── Why it copies the EFFECTIVE rule and not the row ──────────────────────
 * A scope with no row of its own follows the one above. "Copy these rules"
 * asked from such a page means "copy what this class actually does", so the
 * source is resolved first. Copying a missing row would write nothing and
 * report success.
 *
 * ── Why the copy is a snapshot and not a link ─────────────────────────────
 * The target gets its own row. That is the point: it is now stated for that
 * class and stops moving when the school rule moves. A school that wants the
 * classes to keep following it should not copy at all — it should leave them
 * inheriting, which is what "Follow the rule above" restores.
 */
export async function copyResultRules(input: {
  from: PolicyScope & GradeScaleRuleScope;
  targets: { classIds?: string[]; examIds?: string[]; termIds?: string[] };
  parts: { rank?: boolean; pass?: boolean; scale?: boolean };
}): Promise<ActionResult<{ written: number; skipped: string[] }>> {
  try {
    const session = await requirePage('exams', 'edit');
    const supabase = await createClient();

    const classIds = input.targets.classIds ?? [];
    const examIds = input.targets.examIds ?? [];
    const termIds = input.targets.termIds ?? [];
    if (classIds.length + examIds.length + termIds.length === 0) {
      return fail('Pick at least one class, assessment or term to copy to.');
    }
    if (!input.parts.rank && !input.parts.pass && !input.parts.scale) {
      return fail('Pick at least one rule to copy.');
    }

    const fromExam = input.from.examId ?? null;
    const fromClass = input.from.classId ?? null;
    const fromTerm = input.from.termId ?? null;

    /** The row in force at the source, walking up to the school rule. */
    const effectivePolicy = async (table: 'exam_rank_configs' | 'exam_passfail_configs') => {
      const at = async (examId: string | null, classId: string | null) => {
        let query = supabase.from(table).select('*').eq('school_id', session.schoolId);
        query = examId ? query.eq('exam_id', examId) : query.is('exam_id', null);
        query = classId ? query.eq('class_id', classId) : query.is('class_id', null);
        const { data } = await query.maybeSingle();
        return data ?? null;
      };
      return (
        (fromExam ? await at(fromExam, null) : null) ??
        (fromClass ? await at(null, fromClass) : null) ??
        (await at(null, null))
      );
    };

    /*
      Only the columns that describe the rule travel. `id`, `school_id`,
      `created_at` and the two scope columns belong to the row, not to the
      policy — copying them would overwrite the target's identity with the
      source's, which is how one row ends up claiming two scopes.
    */
    const OWNED_BY_THE_ROW = new Set([
      'id',
      'school_id',
      'exam_id',
      'class_id',
      'created_at',
      'updated_at',
    ]);
    const strip = (row: Record<string, unknown> | null) =>
      row
        ? Object.fromEntries(
            Object.entries(row).filter(([column]) => !OWNED_BY_THE_ROW.has(column)),
          )
        : null;

    const rank = input.parts.rank ? strip(await effectivePolicy('exam_rank_configs')) : null;
    const pass = input.parts.pass ? strip(await effectivePolicy('exam_passfail_configs')) : null;

    /*
      A rule nobody has ever saved has nothing to copy. The engine falls back to
      its own defaults in that case, so the screen shows figures that exist
      nowhere — and copying them would be inventing rows on the source's behalf.
      The parts that had no source are named back to the caller instead, because
      "Copied to 14 places" over a pass rule that did not travel is the worst
      answer available.
    */
    const skipped: string[] = [];
    if (input.parts.rank && !rank) skipped.push('rank rule');
    if (input.parts.pass && !pass) skipped.push('pass rule and rounding');

    let scaleId: string | null = null;
    if (input.parts.scale) {
      const { data: rules } = await supabase
        .from('exam_grade_scale_rules')
        .select('term_id, class_id, exam_id, scale_id');
      const pick = (
        match: (row: { term_id: string | null; class_id: string | null; exam_id: string | null }) => boolean,
      ) => (rules ?? []).find(match)?.scale_id ?? null;
      scaleId =
        (fromExam ? pick((row) => row.exam_id === fromExam) : null) ??
        (fromClass ? pick((row) => row.class_id === fromClass) : null) ??
        (fromTerm ? pick((row) => row.term_id === fromTerm) : null) ??
        pick((row) => !row.exam_id && !row.class_id && !row.term_id) ??
        null;

      if (!scaleId) {
        const { data: fallback } = await supabase
          .from('grade_scales')
          .select('id')
          .eq('is_default', true)
          .maybeSingle();
        scaleId = fallback?.id ?? null;
      }
    }

    let written = 0;

    for (const classId of classIds) {
      if (rank) {
        const result = await savePolicy('exam_rank_configs', rank, { classId });
        if (!result.ok) return result as ActionResult<{ written: number; skipped: string[] }>;
        written += 1;
      }
      if (pass) {
        const result = await savePolicy('exam_passfail_configs', pass, { classId });
        if (!result.ok) return result as ActionResult<{ written: number; skipped: string[] }>;
        written += 1;
      }
      if (scaleId) {
        const result = await saveGradeScaleRule({ classId }, scaleId);
        if (!result.ok) return result as ActionResult<{ written: number; skipped: string[] }>;
        written += 1;
      }
    }

    for (const examId of examIds) {
      if (rank) {
        const result = await savePolicy('exam_rank_configs', rank, { examId });
        if (!result.ok) return result as ActionResult<{ written: number; skipped: string[] }>;
        written += 1;
      }
      if (pass) {
        const result = await savePolicy('exam_passfail_configs', pass, { examId });
        if (!result.ok) return result as ActionResult<{ written: number; skipped: string[] }>;
        written += 1;
      }
      if (scaleId) {
        const result = await saveGradeScaleRule({ examId }, scaleId);
        if (!result.ok) return result as ActionResult<{ written: number; skipped: string[] }>;
        written += 1;
      }
    }

    // A term holds a grading scale and nothing else — the policy tables have no
    // term column at all, so rank and pass are silently not offered there
    // rather than written somewhere nothing would read them.
    for (const termId of termIds) {
      if (scaleId) {
        const result = await saveGradeScaleRule({ termId }, scaleId);
        if (!result.ok) return result as ActionResult<{ written: number; skipped: string[] }>;
        written += 1;
      }
    }

    if (input.parts.scale && !scaleId) skipped.push('grading scale');

    return ok({ written, skipped });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'pick' });
  }
}

function refreshScaleRule(scope: GradeScaleRuleScope) {
  refresh(scope.examId ? `/exams/${scope.examId}` : undefined);
  revalidatePath('/settings/exams');
  revalidatePath('/settings/exams/class/[classId]', 'page');
  revalidatePath('/settings/exams/assessment/[examId]', 'page');
  revalidatePath('/settings/exams/term/[termId]', 'page');
}

/** Hand a class or an assessment back to the rule above it. */
export async function clearRankConfig(scope: PolicyScope): Promise<ActionResult<null>> {
  try {
    return await dropPolicy('exam_rank_configs', scope);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'clearRankConfig' });
  }
}

export async function clearPassFailConfig(scope: PolicyScope): Promise<ActionResult<null>> {
  try {
    return await dropPolicy('exam_passfail_configs', scope);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'clearPassFailConfig' });
  }
}
