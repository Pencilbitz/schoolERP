'use server';

import { z } from 'zod';

import { fail, failed, invalid, isRedirectError, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { revalidatePath } from 'next/cache';

/**
 * Rubrics — the statements judged under an activity (0368).
 *
 * ── Why these are not part of the activity's own form ───────────────────────
 * An activity is a column on a marks grid: a name, a maximum, a pass mark. A
 * rubric has none of those — it is a sentence, and there may be ten of them
 * under one activity. Putting them in the same dialog would make a form that is
 * three fields for a marks card and thirty for a holistic one.
 */

const rubricSchema = z.object({
  activity_id: z.uuid(),
  name: z.string().trim().min(1, 'A statement is required').max(300),
  serial_no: z.coerce.number<number>().int().min(1).max(99),
});

const gradeSchema = z.object({
  rubric_id: z.uuid(),
  student_id: z.uuid(),
  /*
    Blank clears the judgement rather than storing an empty one — a teacher
    undoing a mis-click must be able to get back to "nothing keyed yet", which
    is what the card prints as an empty cell.
  */
  grade: z.string().trim().max(40),
});

function refresh(examId?: string) {
  revalidatePath('/exams');
  if (examId) revalidatePath(`/exams/${examId}/rubrics`);
}

export async function saveRubric(
  rubricId: string | null,
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  try {
    const session = await requirePage('exams', 'edit');
    const parsed = rubricSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();
    const { activity_id, ...values } = parsed.data;

    /* `unique (activity_id, serial_no)` — two statements cannot both be `b2`,
       because a card could not then say which one it meant. */
    const duplicate = () =>
      fail('Another statement under this activity already uses that number.', {
        serial_no: ['Already used in this activity'],
      });

    if (rubricId) {
      const { error } = await supabase.from('exam_rubrics').update(values).eq('id', rubricId);
      if (error) return error.code === '23505' ? duplicate() : failed(error, { action: 'saveRubric' });
      refresh();
      return ok({ id: rubricId });
    }

    const { data, error } = await supabase
      .from('exam_rubrics')
      .insert({ ...values, activity_id, school_id: session.schoolId })
      .select('id')
      .single();

    if (error) return error.code === '23505' ? duplicate() : failed(error, { action: 'saveRubric' });
    refresh();
    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'saveRubric' });
  }
}

/**
 * Delete a statement.
 *
 * The grades go with it, by `on delete cascade`. That is deliberate and it is
 * the opposite of the commentary fields' rule: a commentary field's sentences
 * are ABOUT the child and outlive the question, while a rubric grade is
 * meaningless without the statement it answers — "A" against nothing.
 */
export async function deleteRubric(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('exams', 'edit');
    const supabase = await createClient();
    const { error } = await supabase.from('exam_rubrics').delete().eq('id', id);
    if (error) return failed(error, { action: 'deleteRubric' });
    refresh();
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'deleteRubric' });
  }
}

/**
 * Record what one child was judged to have done against one statement.
 *
 * An upsert on `(rubric_id, student_id)` — the unique key. A teacher working
 * down a class changes their mind about a child often enough that a
 * "create-or-update" round trip would double every save.
 */
export async function saveRubricGrade(input: unknown): Promise<ActionResult<null>> {
  try {
    const session = await requirePage('exams', 'edit');
    const parsed = gradeSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();
    const { rubric_id, student_id, grade } = parsed.data;

    if (grade === '') {
      /* Cleared. The row goes rather than being kept with a null in it: the
         card reads "no row" and "null grade" identically, and one of the two
         is easier to reason about. */
      const { error } = await supabase
        .from('exam_rubric_grades')
        .delete()
        .eq('rubric_id', rubric_id)
        .eq('student_id', student_id);
      if (error) return failed(error, { action: 'saveRubricGrade' });
      refresh();
      return ok(null);
    }

    const { error } = await supabase
      .from('exam_rubric_grades')
      .upsert(
        { rubric_id, student_id, grade, school_id: session.schoolId },
        { onConflict: 'rubric_id,student_id' },
      );

    if (error) return failed(error, { action: 'saveRubricGrade' });
    refresh();
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'saveRubricGrade' });
  }
}
