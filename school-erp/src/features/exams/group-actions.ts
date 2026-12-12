'use server';

import { revalidatePath } from 'next/cache';

import {
  describeError,
  fail,
  invalid,
  isRedirectError,
  ok,
  refusal,
  type ActionResult,
} from '@/lib/actions/result';
import { recordAudit } from '@/lib/audit';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { groupSchema } from '@/features/exams/group-schema';

/**
 * Assessment groups — created, changed and removed.
 *
 * ── Why the members are rewritten rather than diffed ──────────────────────
 * The panel posts the complete set it wants. A group holds at most a handful of
 * assessments and its rows carry nothing but an order, so a diff would be more
 * code protecting nothing: there are no marks hanging off a membership row, and
 * re-inserting one loses nothing. `exam_activities` is diffed because deleting
 * one deletes a teacher's marks; this is not that.
 *
 * ── Why the term is not editable after creation ───────────────────────────
 * A group is a column on ONE term's card, and its members are that term's
 * assessments (0346's trigger enforces it). Moving the group to another term
 * would leave every member in the wrong one — so the fix is to make a group in
 * the term you meant, which is one act rather than a cascade of repairs.
 */

const PATHS = ['/exams', '/exams/hierarchy', '/settings/exams'];

export async function saveAssessmentGroup(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  try {
    const session = await requirePage('exams', 'edit');
    const parsed = groupSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();
    const values = parsed.data;

    /**
     * Every member must be an assessment of this group's own term.
     *
     * 0346's trigger refuses the row, and a trigger firing mid-loop aborts the
     * statement with a message about a table after some members have landed.
     * Checked first, so the whole save is refused before anything moves and the
     * message names the assessment.
     */
    const { data: members } = await supabase
      .from('exams')
      .select('id, name, term_id')
      .in('id', values.exam_ids);

    const found = members ?? [];
    if (found.length !== values.exam_ids.length) {
      return fail('One of those assessments no longer exists.', {
        exam_ids: ['Pick them again'],
      });
    }

    const stray = found.find((row) => row.term_id !== values.term_id);
    if (stray) {
      return fail(
        `“${stray.name}” belongs to another term, so it cannot be part of this group.`,
        { exam_ids: ['Not a term of this group'] },
      );
    }

    const row = {
      term_id: values.term_id,
      name: values.name,
      short_name: values.short_name || null,
      converts_to: values.converts_to,
      calc_method: values.calc_method,
      best_of_n: values.calc_method === 'best_of' ? values.best_of_n : null,
      rounding: values.rounding,
      decimals: values.decimals,
      cut_off_percent: values.cut_off_percent,
      grade_scale_id: values.grade_scale_id,
      sort_order: values.sort_order,
      is_active: values.is_active,
    };

    let groupId = values.id || null;

    if (groupId) {
      const { error } = await supabase
        .from('exam_assessment_groups')
        .update(row)
        .eq('id', groupId);
      if (error) return fail(describeGroupError(error));
    } else {
      const { data, error } = await supabase
        .from('exam_assessment_groups')
        .insert({ ...row, school_id: session.schoolId, created_by: session.userId })
        .select('id')
        .single();
      if (error) return fail(describeGroupError(error));
      groupId = data.id;
    }

    const { error: cleared } = await supabase
      .from('exam_assessment_group_members')
      .delete()
      .eq('group_id', groupId);
    if (cleared) return refusal(cleared, describeError(cleared), { action: 'saveAssessmentGroup' });

    const { error: added } = await supabase.from('exam_assessment_group_members').insert(
      values.exam_ids.map((examId, index) => ({
        school_id: session.schoolId,
        group_id: groupId as string,
        exam_id: examId,
        sort_order: index + 1,
      })),
    );
    if (added) return refusal(added, describeError(added), { action: 'saveAssessmentGroup' });

    await recordAudit({
      action: values.id ? 'update' : 'create',
      entityType: 'exam',
      entityId: groupId as string,
      summary: `${values.name} — ${values.exam_ids.length} assessments combined out of ${values.converts_to}`,
    });

    for (const path of PATHS) revalidatePath(path);
    return ok({ id: groupId as string });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return refusal(error, describeError(error), { action: 'saveAssessmentGroup' });
  }
}

export async function deleteAssessmentGroup(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('exams', 'edit');
    const supabase = await createClient();

    /* The members go with it by cascade. Nothing else points at a group — it
       is a reading of marks, never a place they are stored — so removing one
       cannot lose a mark. */
    const { error } = await supabase.from('exam_assessment_groups').delete().eq('id', id);
    if (error) return refusal(error, describeError(error), { action: 'deleteAssessmentGroup' });

    for (const path of PATHS) revalidatePath(path);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return refusal(error, describeError(error), { action: 'deleteAssessmentGroup' });
  }
}

/** The two refusals this table has, said as sentences rather than codes. */
function describeGroupError(error: { code?: string; message?: string }): string {
  if (error.code === '23505') {
    return 'A group with that name already exists in this term.';
  }
  if (error.code === '23514') {
    return 'That combination of calculation and "best of" is not one the group can hold.';
  }
  return describeError(error);
}
