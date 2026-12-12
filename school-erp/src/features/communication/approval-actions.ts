'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { isAdminRole } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import {
  getMessageApprovalSettings,
  messageApprovalSchema,
  messageNeedsApproval,
} from '@/features/communication/approval-settings';

/**
 * Message approval (0303) — the acts.
 *
 * ── Why the remark is not optional on a rejection ─────────────────────────
 * A message comes back marked "no" and the author has to guess: the wording,
 * the audience, the timing, the day it was sent? The remark is the entire
 * difference between a review and an obstacle, and a school can switch the
 * requirement off if it disagrees — `require_reject_remark`.
 */

const PATHS = [
  '/communication',
  '/communication/approvals',
  '/communication/dashboard',
  '/dashboard',
];

function refresh() {
  for (const path of PATHS) revalidatePath(path);
}

/* -------------------------------------------------------------------------- */
/* Configuration                                                              */
/* -------------------------------------------------------------------------- */

export async function saveMessageApprovalSettings(input: unknown): Promise<ActionResult<null>> {
  const parsed = messageApprovalSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('settings', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.from('communication_approval_settings').upsert(
      {
        school_id: session.schoolId,
        ...parsed.data,
        updated_at: new Date().toISOString(),
        updated_by: session.userId,
      },
      { onConflict: 'school_id' },
    );

    if (error) return failed(error, { action: 'saveMessageApprovalSettings' });

    // The hub is where these rules are edited now; the old address is a
    // redirect onto it, and revalidating a redirect refreshes nothing.
    revalidatePath('/settings/approvals');
    refresh();
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'saveMessageApprovalSettings' });
  }
}

/* -------------------------------------------------------------------------- */
/* The decisions                                                              */
/* -------------------------------------------------------------------------- */

const decisionSchema = z.object({
  id: z.uuid(),
  remark: z.string().trim().max(500).optional().default(''),
});

const editSchema = z.object({
  id: z.uuid(),
  title: z.string().trim().min(3, 'Give the message a title').max(120),
  body: z.string().trim().min(3, 'Write the message').max(2000),
  remark: z.string().trim().max(500).optional().default(''),
});

/** The wording and standing of one campaign, plus this school's rules. */
async function loadForDecision(id: string) {
  const session = await requirePage('communication', 'approve');
  const supabase = await createClient();

  const { data: message } = await supabase
    .from('communications')
    .select('id, title, body, status, approval_status, created_by, school_id')
    .eq('id', id)
    .maybeSingle();

  const state = await getMessageApprovalSettings(supabase, session.schoolId);
  return { session, supabase, message, settings: state.settings };
}

/** Write the trail entry. Never allowed to sink the decision it records. */
async function trail(
  supabase: Awaited<ReturnType<typeof createClient>>,
  entry: {
    school_id: string;
    communication_id: string;
    action: 'submitted' | 'edited' | 'approved' | 'rejected' | 'withdrawn';
    remark: string | null;
    title: string | null;
    body: string | null;
    actor_id: string;
  },
) {
  await supabase.from('communication_approval_events').insert(entry);
}

/**
 * Send it up for sign-off.
 *
 * Exported as well as called from `sendCommunication`, because an author who
 * knows their draft is finished should not have to press Send to start the
 * clock — and because a message that was rejected has to be able to go round
 * again after it is fixed.
 */
export async function submitForApproval(id: string): Promise<ActionResult<null>> {
  try {
    const session = await requirePage('communication', 'edit');
    const supabase = await createClient();

    const { data: message } = await supabase
      .from('communications')
      .select('id, title, body, status, approval_status')
      .eq('id', id)
      .maybeSingle();

    if (!message) return fail('That message no longer exists.');
    if (message.status === 'sent') return fail('This message has already gone out.');
    if (message.approval_status === 'pending') {
      return fail('This message is already waiting for approval.');
    }

    const { error } = await supabase
      .from('communications')
      .update({
        approval_status: 'pending',
        submitted_at: new Date().toISOString(),
        submitted_by: session.userId,
        // The previous round's decision is cleared, not kept: leaving a stale
        // "rejected — wrong date" beside a message now waiting again is how an
        // approver rejects the same thing twice.
        approval_note: null,
        approval_by: null,
        approval_at: null,
      })
      .eq('id', id);

    if (error) return failed(error, { action: 'submitForApproval' });

    await trail(supabase, {
      school_id: session.schoolId,
      communication_id: id,
      action: 'submitted',
      remark: null,
      title: message.title,
      body: message.body,
      actor_id: session.userId,
    });

    refresh();
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'submitForApproval' });
  }
}

/**
 * Correct the wording, from the approval queue.
 *
 * Separate from `updateCommunication` because the two answer to different
 * grants and different rules: this one needs `approve`, works only on something
 * waiting, and leaves a trail entry saying the text changed hands. The school
 * can switch it off entirely — `allow_approver_edit`.
 */
export async function editMessageInApproval(input: unknown): Promise<ActionResult<null>> {
  const parsed = editSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const { session, supabase, message, settings } = await loadForDecision(parsed.data.id);

    if (!message) return fail('That message no longer exists.');
    if (message.status === 'sent') return fail('This message has already gone out.');
    if (message.approval_status !== 'pending') {
      return fail('Only a message waiting for approval can be edited here.');
    }
    if (!settings.allow_approver_edit) {
      return fail(
        'This school does not let an approver change the wording. Reject it with a note instead.',
      );
    }

    const { error } = await supabase
      .from('communications')
      .update({ title: parsed.data.title, body: parsed.data.body })
      .eq('id', parsed.data.id);

    if (error) return failed(error, { action: 'editMessageInApproval' });

    await trail(supabase, {
      school_id: session.schoolId,
      communication_id: parsed.data.id,
      action: 'edited',
      remark: parsed.data.remark || null,
      title: parsed.data.title,
      body: parsed.data.body,
      actor_id: session.userId,
    });

    refresh();
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'editMessageInApproval' });
  }
}

/**
 * Approve it.
 *
 * The approval does NOT send. A school that wanted "approve and it goes" would
 * be one clerk's mis-click from four hundred families, and the person who
 * composed it is the person who knows when it should land. The queue says so.
 */
export async function approveMessage(input: unknown): Promise<ActionResult<null>> {
  const parsed = decisionSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const { session, supabase, message, settings } = await loadForDecision(parsed.data.id);

    if (!message) return fail('That message no longer exists.');
    if (message.approval_status !== 'pending') {
      return fail('Only a message waiting for approval can be approved.');
    }
    // Checked here as well as in the trigger so the refusal is a sentence in
    // the dialog rather than a Postgres exception surfacing through a toast.
    if (!settings.allow_self_approval && message.created_by === session.userId) {
      return fail('You cannot approve a message you wrote yourself at this school.');
    }

    const { error } = await supabase
      .from('communications')
      .update({
        approval_status: 'approved',
        approval_by: session.userId,
        approval_at: new Date().toISOString(),
        approval_note: parsed.data.remark || null,
        /*
         * ── Putting a SCHEDULED campaign back in front of the sweeper ────
         *
         * A dated campaign that needed a signature is held by
         * `composeCommunication` as `pending` while KEEPING its date, and
         * /api/communication/dispatch refuses to deliver a pending row —
         * writing an `error` sentence and keeping its claim, which under
         * 0511's lease is what takes a row out of the sweep for good.
         *
         * So the signature has to release both, or the campaign would be
         * approved and still never go out. Cleared unconditionally because
         * the only thing `error` can be holding at this point is a refusal
         * this decision has just overturned; an undated campaign has neither
         * field set and nothing happens.
         *
         * Approving still does not SEND an undated campaign — the author
         * presses the button, as the queue screen says. It does release one
         * that already carries the minute its author chose.
         */
        error: null,
        dispatch_claimed_at: null,
      })
      .eq('id', parsed.data.id);

    if (error) return failed(error, { action: 'approveMessage' });

    await trail(supabase, {
      school_id: session.schoolId,
      communication_id: parsed.data.id,
      action: 'approved',
      remark: parsed.data.remark || null,
      title: message.title,
      body: message.body,
      actor_id: session.userId,
    });

    refresh();
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'approveMessage' });
  }
}

/** Refuse it, with the reason the author has to work from. */
export async function rejectMessage(input: unknown): Promise<ActionResult<null>> {
  const parsed = decisionSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const { session, supabase, message, settings } = await loadForDecision(parsed.data.id);

    if (!message) return fail('That message no longer exists.');
    if (message.approval_status !== 'pending') {
      return fail('Only a message waiting for approval can be rejected.');
    }
    if (settings.require_reject_remark && !parsed.data.remark) {
      return fail('Say why it is being sent back — the author has nothing else to go on.', {
        remark: ['A reason is required'],
      });
    }

    const { error } = await supabase
      .from('communications')
      .update({
        approval_status: 'rejected',
        approval_by: session.userId,
        approval_at: new Date().toISOString(),
        approval_note: parsed.data.remark || null,
      })
      .eq('id', parsed.data.id);

    if (error) return failed(error, { action: 'rejectMessage' });

    await trail(supabase, {
      school_id: session.schoolId,
      communication_id: parsed.data.id,
      action: 'rejected',
      remark: parsed.data.remark || null,
      title: message.title,
      body: message.body,
      actor_id: session.userId,
    });

    refresh();
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'rejectMessage' });
  }
}

/**
 * Pull it back out of the queue.
 *
 * The author's own escape hatch — a message submitted by mistake, or overtaken
 * by events, should not sit in somebody else's list waiting to be read. It goes
 * back to being a plain draft, and the send will queue it again if the rules
 * still say so.
 */
export async function withdrawFromApproval(id: string): Promise<ActionResult<null>> {
  try {
    const session = await requirePage('communication', 'edit');
    const supabase = await createClient();

    const { data: message } = await supabase
      .from('communications')
      .select('id, title, body, approval_status, created_by')
      .eq('id', id)
      .maybeSingle();

    if (!message) return fail('That message no longer exists.');
    if (message.approval_status !== 'pending') {
      return fail('That message is not waiting for approval.');
    }
    if (message.created_by !== session.userId && !isAdminRole(session.role)) {
      return fail('Only the person who submitted it, or an administrator, can withdraw it.');
    }

    const { error } = await supabase
      .from('communications')
      .update({
        approval_status: 'not_required',
        submitted_at: null,
        submitted_by: null,
        approval_note: null,
        approval_by: null,
        approval_at: null,
        /*
         * ── The date goes with it ────────────────────────────────────────
         *
         * "It goes back to being a plain draft" is what this act promises,
         * and what the queue's own toast says. Leaving `scheduled_for` on it
         * would make that false in the one way that matters: the row is
         * `not_required` again, and the sweeper reads nothing but
         * `status = 'draft'` and a date, so the campaign this author just
         * pulled out of the approval queue would have gone out at its own
         * minute with no signature on it — the same hole the dated-draft
         * door had, reached by withdrawing instead of by scheduling.
         *
         * The claim and the sweep's "waiting for approval" sentence are
         * cleared for the same reason they are on approval: they are the
         * remains of a decision that no longer stands.
         */
        scheduled_for: null,
        error: null,
        dispatch_claimed_at: null,
      })
      .eq('id', id);

    if (error) return failed(error, { action: 'withdrawFromApproval' });

    await trail(supabase, {
      school_id: session.schoolId,
      communication_id: id,
      action: 'withdrawn',
      remark: null,
      title: message.title,
      body: message.body,
      actor_id: session.userId,
    });

    refresh();
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'withdrawFromApproval' });
  }
}

/* -------------------------------------------------------------------------- */
/* What the composer needs to know before somebody presses Send               */
/* -------------------------------------------------------------------------- */

/**
 * Will a campaign on these channels have to wait?
 *
 * So the composer can say "this will go for approval" on the button, rather
 * than letting an author press Send and discover it afterwards.
 */
export async function messageApprovalPreview(
  channels: string[],
): Promise<ActionResult<{ required: boolean }>> {
  try {
    const session = await requirePage('communication');
    const supabase = await createClient();
    const state = await getMessageApprovalSettings(supabase, session.schoolId);

    return ok({
      required: messageNeedsApproval({
        settings: state.settings,
        channels,
        authorIsAdmin: isAdminRole(session.role),
      }),
    });
  } catch (error) {
    return failed(error, { action: 'messageApprovalPreview' });
  }
}
