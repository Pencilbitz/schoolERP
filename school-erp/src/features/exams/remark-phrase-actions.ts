'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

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

/**
 * Managing the school's remark bank — 0569.
 *
 * Every action takes `requirePage('exams', 'edit')`, which is what carries the
 * closed-year lock: the lock in `requirePage` only runs for the `edit` mode,
 * and three actions in this feature were found last week writing past it
 * because they were gated on `approve` instead. These are configuration
 * writes and `edit` is the honest mode for them.
 */

const phraseSchema = z.object({
  id: z.union([z.uuid(), z.literal('')]).optional().default(''),
  /** Blank is the school-wide bank — see 0569 on why null is "not narrowed". */
  class_id: z.union([z.uuid(), z.literal('')]).optional().default(''),
  remark_type: z
    .union([z.string().regex(/^[a-z][a-z0-9_]*$/), z.literal('')])
    .optional()
    .default(''),
  text: z.string().trim().min(1, 'Write the phrase').max(600),
  sort_order: z.coerce.number<number>().int().min(0).max(999).default(0),
  is_active: z.boolean().default(true),
});

export async function saveRemarkPhrase(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  try {
    const session = await requirePage('exams', 'edit');
    const parsed = phraseSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();
    const values = parsed.data;

    const row = {
      class_id: values.class_id || null,
      remark_type: values.remark_type || null,
      text: values.text,
      sort_order: values.sort_order,
      is_active: values.is_active,
      updated_at: new Date().toISOString(),
    };

    if (values.id) {
      /*
        `.select()` and a check that a row came back. A PostgREST update that
        matches nothing is a success with an empty result, so without this the
        toast says "Saved." for a write that touched no row — the mistake found
        in four other actions in this codebase.
      */
      const { data, error } = await supabase
        .from('exam_remark_phrases')
        .update(row)
        .eq('id', values.id)
        .select('id');
      if (error) return refusal(error, describePhraseError(error), { action: 'saveRemarkPhrase' });
      if (!data || data.length === 0) {
        return fail('Nothing was saved — that phrase could not be found, or you may not change it.');
      }
    } else {
      const { error } = await supabase
        .from('exam_remark_phrases')
        .insert({ ...row, school_id: session.schoolId, created_by: session.userId });
      if (error) return refusal(error, describePhraseError(error), { action: 'saveRemarkPhrase' });
    }

    await recordAudit({
      action: values.id ? 'update' : 'create',
      entityType: 'exam_remark_phrase',
      entityId: values.id || values.text.slice(0, 60),
      summary: `Remark phrase — ${values.text.slice(0, 80)}`,
    });

    revalidatePath('/settings/exams');
    revalidatePath('/exams/remarks');
    return ok({ id: values.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return refusal(error, describeError(error), { action: 'saveRemarkPhrase' });
  }
}

export async function deleteRemarkPhrase(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('exams', 'edit');
    const supabase = await createClient();

    /*
      A real delete, not a retire.

      A phrase is configuration — a suggestion a teacher may pick — and
      nothing points at it. The REMARKS written from it are rows of their own
      with the sentence copied into them, so removing the suggestion cannot
      touch a word any teacher wrote about any child. That is the difference
      between this and `retireCommentField`, which keeps its row because a card
      still has to print what was written under it.
    */
    const { data, error } = await supabase
      .from('exam_remark_phrases')
      .delete()
      .eq('id', id)
      .select('id');
    if (error) return refusal(error, describeError(error), { action: 'deleteRemarkPhrase' });
    if (!data || data.length === 0) return fail('That phrase has already gone.');

    await recordAudit({
      action: 'delete',
      entityType: 'exam_remark_phrase',
      entityId: id,
      summary: 'Remark phrase removed',
    });

    revalidatePath('/settings/exams');
    revalidatePath('/exams/remarks');
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return refusal(error, describeError(error), { action: 'deleteRemarkPhrase' });
  }
}

/** The one constraint a person can actually hit, said as a sentence. */
function describePhraseError(error: unknown): string {
  const code = (error as { code?: string })?.code;
  if (code === '23505') {
    return 'That phrase is already in this bank. The same sentence may sit in a class’s bank and the school’s, but not twice in one.';
  }
  return describeError(error);
}
