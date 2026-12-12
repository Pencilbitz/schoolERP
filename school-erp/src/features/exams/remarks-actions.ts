'use server';

import { revalidatePath } from 'next/cache';

import { fail, failed, invalid, isRedirectError, ok, type ActionResult } from '@/lib/actions/result';
import { recordAudit } from '@/lib/audit';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import {
  EXAM_REMARK_TYPES,
  saveRemarkImageSchema,
  saveRemarkSchema,
} from '@/features/exams/marks-schema';

/**
 * Remarks — §5.4.
 *
 * ── Why this goes through an RPC ──────────────────────────────────────────
 * Every save is a NEW version, and the next version number has to be read and
 * written in one statement. Two teachers saving at the same moment would
 * otherwise both read version 1, both write version 2, and one of them would
 * get a message about a unique index. `exam_save_remark` (0108) takes the lock
 * and does both halves; this action shapes the payload and names the act in the
 * audit trail.
 */
export async function saveRemark(input: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    await requirePage('exams', 'edit');
    const parsed = saveRemarkSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();

    /*
      A school-defined kind must be one the school actually defined.

      The schema above checks the SHAPE, which is all it can see; this checks
      the fact. Without it any well-formed key would be accepted and stored, and
      the sentence a teacher wrote would sit in the table under a heading no
      card could ever print — findable only by someone reading the database.

      The three built-in voices are not looked up: they are the product's own
      and exist for every school.
      */
    const builtIn = (EXAM_REMARK_TYPES as readonly string[]).includes(parsed.data.remark_type);
    if (!builtIn) {
      const { data: defined } = await supabase
        .from('report_card_comment_fields')
        .select('field_key')
        .eq('field_key', parsed.data.remark_type)
        .eq('is_active', true)
        .maybeSingle();

      if (!defined) {
        return fail('That commentary field is not one this school has set up.');
      }
    }

    const { data, error } = await supabase.rpc('exam_save_remark', {
      p_exam_id: parsed.data.exam_id,
      p_student_id: parsed.data.student_id,
      p_remark_type: parsed.data.remark_type,
      p_text: parsed.data.text,
      p_subject_map_id: parsed.data.subject_map_id,
    });

    if (error) return failed(error, { action: 'saveRemark' });

    await recordAudit({
      action: 'update',
      entityType: 'exam_remark',
      entityId: parsed.data.student_id,
      summary: `${parsed.data.remark_type.replace('_', ' ')} remark saved`,
    });

    revalidatePath(`/exams/${parsed.data.exam_id}/remarks`);
    return ok({ id: data });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'saveRemark' });
  }
}

/* -------------------------------------------------------------------------- */
/* A remark that is a picture — 0367's `image` commentary fields              */
/* -------------------------------------------------------------------------- */

/**
 * Filing a drawing against a commentary field.
 *
 * ── Why this is a separate action from `saveRemark` ───────────────────────
 * The two write the same column through the same RPC, and everything after the
 * checks is identical. The checks are the point:
 *
 *   1. The field must be one the school defined AND of type `image`. Without
 *      it, a hand-made request could file a URL under "Class teacher's remark"
 *      and the card would print the address of a JPEG as a sentence.
 *   2. The address must be inside this deployment's own storage. A remark is
 *      substituted into `<img src="…">` and rendered by headless Chrome at
 *      print time, so an unchecked URL is a request this server makes to
 *      wherever somebody pointed it — on a page that also carries a named
 *      child's marks.
 *
 * Neither check belongs in `saveRemark`, which is about sentences and would
 * have to grow a mode to carry them.
 *
 * ── Why there is no "remove the picture" ──────────────────────────────────
 * The same reason there is no way to delete a sentence: every save is a new
 * version (0108) and the table is the record of what was written. A picture is
 * replaced by uploading another, which is a version, and the card prints the
 * current one. Withdrawing one entirely is not something a teacher does by
 * accident and is not offered by accident either.
 */
export async function saveRemarkImage(input: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const session = await requirePage('exams', 'edit');
    const parsed = saveRemarkImageSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();

    const { data: field } = await supabase
      .from('report_card_comment_fields')
      .select('field_key, field_type')
      .eq('field_key', parsed.data.remark_type)
      .eq('is_active', true)
      .maybeSingle();

    if (!field) {
      return fail('That commentary field is not one this school has set up.');
    }
    if (field.field_type !== 'image') {
      return fail(`“${parsed.data.remark_type}” is written as words, not as a picture.`);
    }

    /*
      The stored value has to name an object inside THIS school's own folder.
      It used to be checked against the project URL, which answered "is this on
      our Supabase" — true of every other school's bucket too. The path carries
      the school id as its first segment, so the check can now be the one that
      was always meant: this school, and no other.
    */
    if (!parsed.data.image_url.startsWith(`${session.schoolId}/`)) {
      return fail('That picture is not in this school’s own storage.');
    }

    const { data, error } = await supabase.rpc('exam_save_remark', {
      p_exam_id: parsed.data.exam_id,
      p_student_id: parsed.data.student_id,
      p_remark_type: parsed.data.remark_type,
      p_text: parsed.data.image_url,
      p_subject_map_id: null,
    });

    if (error) return failed(error, { action: 'saveRemarkImage' });

    await recordAudit({
      action: 'update',
      entityType: 'exam_remark',
      entityId: parsed.data.student_id,
      summary: `${parsed.data.remark_type.replace(/_/g, ' ')} picture saved`,
    });

    revalidatePath(`/exams/${parsed.data.exam_id}/remarks`);
    return ok({ id: data });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'saveRemarkImage' });
  }
}
