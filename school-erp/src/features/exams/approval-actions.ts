'use server';

import { revalidatePath } from 'next/cache';

import {
  failed,
  invalid,
  isRedirectError,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { recordAudit } from '@/lib/audit';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import {
  EXAM_APPROVAL_MODE_LABELS,
  examApprovalSchema,
} from '@/features/exams/approval-settings';

/**
 * The school's mark-approval policy — 0563.
 *
 * Behind `settings:edit` rather than `exams:approve`: deciding that marks need
 * signing off is an administrative act about how the school runs, not an act of
 * approving anything. The same division `communication_approval_settings` draws
 * next door, and the same one 0563's RLS writes — so a screen that gated this
 * on the exam grant would offer a form the database then refused.
 */
export async function saveExamApproval(input: unknown): Promise<ActionResult<{ mode: string }>> {
  try {
    const session = await requirePage('settings', 'edit');
    const parsed = examApprovalSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();

    /*
      One row per school, and `school_id` is the primary key — so this is the
      one place in the exam module where `upsert` is right: there is no partial
      index to infer and no second row a wrong guess could create.
    */
    const { error } = await supabase.from('exam_approval_settings').upsert(
      {
        school_id: session.schoolId,
        mode: parsed.data.mode,
        // Cleared rather than kept when the mode moves off `named_staff`. A
        // stale list is a list somebody reads later and believes.
        approver_ids: parsed.data.mode === 'named_staff' ? parsed.data.approver_ids : [],
        allow_self_approval: parsed.data.allow_self_approval,
        lock_on_approval: parsed.data.lock_on_approval,
        // 0578 — who may release a card, the other end of the same process.
        rc_publish_mode: parsed.data.rc_publish_mode,
        updated_by: session.userId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'school_id' },
    );
    if (error) return failed(error, { action: 'saveExamApproval' });

    await recordAudit({
      action: 'update',
      entityType: 'exam_approval_settings',
      entityId: session.schoolId,
      summary: `Mark approval set to “${EXAM_APPROVAL_MODE_LABELS[parsed.data.mode]}”`,
    });

    revalidatePath('/settings/exams');
    revalidatePath('/exams/marks');
    revalidatePath('/exams/approvals');
    return ok({ mode: parsed.data.mode });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'saveExamApproval' });
  }
}
