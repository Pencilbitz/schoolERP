'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import {
  fail,
  failed,
  invalid,
  isRedirectError,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { recordAudit } from '@/lib/audit';
import { requirePage } from '@/lib/auth/session';
import { getAcademicYear } from '@/lib/academic-year';
import { createClient } from '@/lib/supabase/server';
import { EXAM_ENTRY_MODES } from '@/features/exams/masters-schema';
import { WIZARD_REMARK_TYPES } from '@/features/exams/wizard-schema';
import { wizardBasicsSchema } from '@/features/exams/wizard-schema';

/**
 * Creating the assessment first, and describing it afterwards.
 *
 * ── Why this exists beside `buildExamFromWizard` ──────────────────────────
 * The one-transaction build is right when a school describes a whole assessment
 * in one sitting: nothing exists until the last press, so nothing can be left
 * half-made. It is wrong for how the office actually works. A clerk names the
 * Half Yearly on Monday because the timetable needs it, and maps its subjects
 * on Wednesday when the departments have replied. Under the old shape Monday
 * produced nothing at all — close the tab and the assessment had never existed.
 *
 * So this writes the exam and stops. What it deliberately does NOT do is write
 * a subject, a column or a mark: an assessment with no structure is a real and
 * useful state (it appears in the list, it can be scheduled, it can be added to
 * later), whereas an assessment with half a structure is the half-committed
 * mess the single transaction was protecting against. The boundary moved; it
 * did not disappear.
 *
 * ── Why the two defaults are written here ─────────────────────────────────
 * 0341's columns. "Marks or grades, and on which scale" is asked on this screen
 * because it is a fact about the assessment, and it is KEPT because the screen
 * that uses it — mapping subjects — may be opened two days later by somebody
 * else. Without them Wednesday starts from a guess and the school re-picks the
 * same answer once per subject.
 */

const PATHS = ['/exams', '/exams/masters', '/settings/exams'];

/** The entry modes whose letters have to come from a scale. */
const GRADED_ENTRY_MODES: readonly (typeof EXAM_ENTRY_MODES)[number][] = [
  'grade',
  'marks_and_grade',
  'rating',
];

const createSchema = z.object({
  basics: wizardBasicsSchema,
  /** 0323 — which remark voices the teachers will be asked for. */
  remark_types: z.array(z.enum(WIZARD_REMARK_TYPES)).default(['class_teacher']),
  /** Whether marks may be keyed straight away, or the exam waits as a draft. */
  open_for_marks: z.boolean().default(true),
  /** 0341 — what a subject added later starts as. */
  default_entry_mode: z.enum(EXAM_ENTRY_MODES).default('marks'),
  default_grade_scale_id: z
    .union([z.uuid(), z.literal(''), z.null()])
    .optional()
    .transform((value) => value || null),
});

/**
 * The number within the term is not optional here, and `wizardBasicsSchema`
 * cannot say so.
 *
 * That schema is shared with the exam wizard, which has always accepted a blank
 * number and turned it into nought — every assessment built before 0328 carries
 * nought, so tightening the shared shape would refuse to re-save any of them.
 * The rule belongs to THIS pair of actions: they are the ones writing an
 * assessment a mark reference will be built from.
 *
 * See `mark-ref.ts` — a nought-numbered assessment compiles to no key, so
 * nothing can ask it for a mark. Written as a `fail` rather than a zod issue
 * because `invalid()` replaces every field message with one generic sentence,
 * and a toast that says "please correct the highlighted fields" on a screen
 * that highlighted nothing is worse than no answer at all.
 */
function checkNumber(sortOrder: number): ActionResult<never> | null {
  if (sortOrder >= 1) return null;
  return fail(
    'Give the assessment its number within the term — marks are fetched by it, so it cannot be blank.',
    { sort_order: ['Number it, from 1'] },
  );
}

export async function createAssessment(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  try {
    const session = await requirePage('exams', 'edit');
    const parsed = createSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const year = await getAcademicYear();
    if (!year.selected) return fail('Create an academic session first.');

    const supabase = await createClient();
    const { basics } = parsed.data;

    const unnumbered = checkNumber(basics.sort_order);
    if (unnumbered) return unnumbered;

    /**
     * ── The rules the form states, restated here ──────────────────────────
     * The screen checks all of these, and the screen is not the only caller
     * this action can ever have — `createAssessment` is a server action, so
     * anything holding a session can post to it. Each of these is also a rule
     * no database constraint expresses: `exams.term_id` has a foreign key but
     * no "and it must be a term this session still runs", and nothing at all
     * relates the exam's dates to its term's.
     */
    const problem = await checkPlacement(supabase, {
      sessionId: year.selected.id,
      termId: basics.term_id || null,
      sortOrder: basics.sort_order,
      startsOn: basics.starts_on || null,
      endsOn: basics.ends_on || null,
      entryMode: parsed.data.default_entry_mode,
      scaleId: parsed.data.default_grade_scale_id,
    });
    if (problem) return problem;

    const { data, error } = await supabase
      .from('exams')
      .insert({
        school_id: session.schoolId,
        academic_session_id: year.selected.id,
        name: basics.name,
        code: basics.code || null,
        // Empty means "the session's default term", which `exams_fill_term`
        // picks by trigger — the same rule the wizard has always relied on.
        term_id: basics.term_id || undefined,
        assessment_type: basics.assessment_type,
        sort_order: basics.sort_order,
        starts_on: basics.starts_on || null,
        ends_on: basics.ends_on || null,
        weightage: basics.weightage,
        remark_types: parsed.data.remark_types,
        default_entry_mode: parsed.data.default_entry_mode,
        default_grade_scale_id: parsed.data.default_grade_scale_id,
        /**
         * A brand new assessment with no subjects in it cannot usefully be
         * open: there is nothing to key. It opens when the school says so, or
         * when the structure lands — whichever comes first — so `open_for_marks`
         * is honoured but only as far as the structure allows.
         */
        status: parsed.data.open_for_marks ? 'open' : 'draft',
        created_by: session.userId,
      })
      .select('id')
      .single();

    if (error) {
      if (error.code === '23505') {
        return fail('An assessment with that name already exists this session.', {
          name: ['Already used this session'],
        });
      }
      return failed(error, { action: 'createAssessment' });
    }

    await recordAudit({
      action: 'create',
      entityType: 'exam',
      entityId: data.id,
      summary: `${basics.name} created — subjects not mapped yet`,
    });

    for (const path of PATHS) revalidatePath(path);
    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'createAssessment' });
  }
}

/**
 * The placement rules — which term, which dates, and where the letters come
 * from — checked against the database rather than against what was posted.
 *
 * Returns the failure, or null. Written as one function because all three
 * questions need the same round trips and a caller that asked them separately
 * would report the first and hide the rest.
 */
async function checkPlacement(
  supabase: Awaited<ReturnType<typeof createClient>>,
  input: {
    sessionId: string;
    termId: string | null;
    sortOrder: number;
    startsOn: string | null;
    endsOn: string | null;
    entryMode: (typeof EXAM_ENTRY_MODES)[number];
    scaleId: string | null;
  },
): Promise<ActionResult<never> | null> {
  if (input.termId) {
    const { data: term } = await supabase
      .from('terms')
      .select('name, start_date, end_date, is_active, academic_session_id')
      .eq('id', input.termId)
      .maybeSingle();

    if (!term) return fail('That term no longer exists.', { term_id: ['Pick a term'] });
    if (term.academic_session_id !== input.sessionId) {
      return fail('That term belongs to another academic year.', {
        term_id: ['Not a term of this year'],
      });
    }
    // 0126: off keeps the term for history and takes it out of this year's
    // result — so an assessment filed under one would be counted by nothing.
    if (!term.is_active) {
      return fail(`${term.name} has been closed, so nothing new can be filed under it.`, {
        term_id: ['This term is closed'],
      });
    }
    if (term.start_date && input.startsOn && input.startsOn < term.start_date) {
      return fail(`${term.name} does not start until ${term.start_date}.`, {
        starts_on: ['Before the term begins'],
      });
    }
    if (term.end_date && (input.endsOn ?? input.startsOn) && (input.endsOn ?? input.startsOn)! > term.end_date) {
      return fail(`${term.name} is over by ${term.end_date}.`, {
        ends_on: ['After the term ends'],
      });
    }

    /*
     * One number, one assessment.
     *
     * `A1T1S1M` names an assessment by its number within its term, so
     * two assessments sharing a number in one term compile to the same key and
     * resolve to whichever row the query reaches first — wrong silently, and
     * differently each time. Nothing in the database says this: `exams` has a
     * unique index on (session, name) and none at all on (term, sort_order).
     */
    const { data: sharing } = await supabase
      .from('exams')
      .select('name')
      .eq('academic_session_id', input.sessionId)
      .eq('term_id', input.termId)
      .eq('sort_order', input.sortOrder)
      .limit(1)
      .maybeSingle();

    if (sharing) {
      return fail(
        `“${sharing.name}” is already number ${input.sortOrder} in ${term.name}, and two assessments cannot share one mark reference.`,
        { sort_order: ['Already used in this term'] },
      );
    }
  } else {
    /*
     * No term named. `exams_fill_term` will adopt the assessment into the
     * session's default, which is fine for a school that has no terms — and is
     * a hole for one that has, because the number could not be checked against
     * the siblings it will land beside. So: if this session runs a term at all,
     * one has to be picked.
     *
     * The trigger's `exam_default_term` is not asked instead. 0329 revoked it
     * from `authenticated` — it is trigger-only — and it CREATES the term when
     * there is none, which is not a thing a validation read should do.
     */
    const { count } = await supabase
      .from('terms')
      .select('id', { count: 'exact', head: true })
      .eq('academic_session_id', input.sessionId)
      .eq('is_active', true);

    if ((count ?? 0) > 0) {
      return fail(
        'Pick the term this assessment sits in. Its number is unique only inside one term, and the mark reference is built from both.',
        { term_id: ['Pick a term'] },
      );
    }
  }

  /* A graded assessment whose letters have nowhere to come from produces a
     card with blank grades on it, weeks later and silently. */
  if (GRADED_ENTRY_MODES.includes(input.entryMode) && !input.scaleId) {
    const { data: fallback } = await supabase
      .from('grade_scales')
      .select('id')
      .eq('is_active', true)
      .eq('is_default', true)
      .maybeSingle();

    if (!fallback) {
      return fail(
        'This assessment is graded, and the school has no default grading scale to fall back on. Pick one.',
        { default_grade_scale_id: ['Pick a scale'] },
      );
    }
  }

  return null;
}

/**
 * Changing what the assessment IS, after it exists.
 *
 * The same six answers as the create screen, so a name typed wrong on Monday is
 * fixed where it was given rather than on a different form with different
 * words. Nothing here touches the structure — that is `saveExamStructure`'s
 * job, and it is the one that has to worry about marks.
 */
export async function updateAssessmentBasics(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  try {
    await requirePage('exams', 'edit');
    const parsed = createSchema
      .extend({ exam_id: z.uuid() })
      .safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();
    const { basics } = parsed.data;

    const unnumbered = checkNumber(basics.sort_order);
    if (unnumbered) return unnumbered;

    /**
     * `.select()` on the update, and a check that a row came back.
     *
     * A PostgREST update that matches NOTHING is not an error — it is a
     * success with an empty result — so this action used to return `ok` and
     * toast "Saved." for a write that touched no row at all. Every way that
     * can happen is one somebody needs told: the assessment was deleted while
     * the panel was open, the id belongs to another school, or RLS refused it.
     * Silence made all three look like a save that worked.
     */
    const { data: updated, error } = await supabase
      .from('exams')
      .update({
        name: basics.name,
        code: basics.code || null,
        assessment_type: basics.assessment_type,
        sort_order: basics.sort_order,
        starts_on: basics.starts_on || null,
        ends_on: basics.ends_on || null,
        weightage: basics.weightage,
        remark_types: parsed.data.remark_types,
        default_entry_mode: parsed.data.default_entry_mode,
        default_grade_scale_id: parsed.data.default_grade_scale_id,
        ...(basics.term_id ? { term_id: basics.term_id } : {}),
      })
      .eq('id', parsed.data.exam_id)
      .select('id');

    if (error) {
      if (error.code === '23505') {
        return fail('An assessment with that name already exists this session.', {
          name: ['Already used this session'],
        });
      }
      return failed(error, { action: 'updateAssessmentBasics' });
    }

    if (!updated || updated.length === 0) {
      return fail(
        'Nothing was saved — this assessment could not be found, or you may not change it.',
      );
    }

    for (const path of PATHS) revalidatePath(path);
    revalidatePath(`/exams/${parsed.data.exam_id}`);
    return ok({ id: parsed.data.exam_id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'updateAssessmentBasics' });
  }
}
