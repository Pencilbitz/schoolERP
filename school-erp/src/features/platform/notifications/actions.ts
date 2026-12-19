'use server';

import { revalidatePath } from 'next/cache';

import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requireModule } from '@/lib/platform/auth';
import { createAdminClient } from '@/lib/supabase/server';
import {
  broadcastIdSchema,
  saveBroadcastSchema,
  sendBroadcastSchema,
} from '@/features/platform/notifications/schema';

/**
 * Broadcast mutations.
 *
 * ── What "send" does, and deliberately does not ───────────────────────────
 * It RESOLVES the audience into recipient rows and marks the broadcast sent.
 * It does not talk to a provider. The platform already has a dispatch path
 * with its own outbox, retry policy and idea of what a bounce means, and a
 * second one here would be a second set of all three — with the two disagreeing
 * about whether a message went out.
 *
 * So this is the audience, the record and the delivery log; wiring the rows to
 * the existing dispatcher is a line item on the page's own "not built yet"
 * list rather than a half-dispatcher pretending otherwise.
 */

function revalidateBroadcasts() {
  revalidatePath('/master/notifications');
}

function nullIfBlank(value: string | undefined | null): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export async function saveBroadcast(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = saveBroadcastSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  let operator;
  try {
    operator = await requireModule('notifications', 'edit');
  } catch {
    return fail('You do not have permission to write a broadcast.');
  }

  const v = parsed.data;
  const admin = createAdminClient();

  const columns = {
    subject: v.subject,
    body: v.body,
    channel: v.channel,
    audience: v.audience,
    audience_plan: nullIfBlank(v.audiencePlan),
    audience_schools: v.audienceSchools ?? [],
    scheduled_for: nullIfBlank(v.scheduledFor),
  };

  if (v.id) {
    // The freeze trigger refuses an edit to anything already sent, and says so.
    const { error } = await admin.from('platform_broadcasts').update(columns).eq('id', v.id);
    if (error) return failed(error, { action: 'saveBroadcast', table: 'platform_broadcasts' });
    revalidateBroadcasts();
    return ok({ id: v.id });
  }

  const { data, error } = await admin
    .from('platform_broadcasts')
    .insert({ ...columns, status: 'draft', created_by: operator.operatorId })
    .select('id')
    .single();

  if (error) return failed(error, { action: 'saveBroadcast', table: 'platform_broadcasts' });

  revalidateBroadcasts();
  return ok({ id: data.id });
}

/**
 * How many schools this would reach — without writing anything.
 *
 * Reads the SAME function the send uses, with `p_commit => false`. A count
 * computed by a different query than the send is a count that can be wrong,
 * and the one place that matters is the dialog where somebody decides whether
 * to press the button.
 */
export async function countBroadcastAudience(
  input: unknown,
): Promise<ActionResult<{ count: number }>> {
  const parsed = broadcastIdSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('notifications', 'view');
  } catch {
    return fail('You do not have permission to read broadcasts.');
  }

  const admin = createAdminClient();
  const { data, error } = await admin.rpc('resolve_broadcast_audience', {
    p_broadcast: parsed.data.id,
    p_commit: false,
  });

  if (error) {
    return failed(error, { action: 'countBroadcastAudience', table: 'platform_broadcasts' });
  }

  return ok({ count: Number(data ?? 0) });
}

export async function sendBroadcast(
  input: unknown,
): Promise<ActionResult<{ recipients: number }>> {
  const parsed = sendBroadcastSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    /*
      `approve`, not `edit`. There is no `send` action in the console's grant
      model, and approve is the right one anyway: the spec asks for an approval
      step before large or expensive sends, so the person who may write a
      broadcast and the person who may fire it are deliberately not the same
      grant.
    */
    await requireModule('notifications', 'approve');
  } catch {
    return fail('You do not have permission to send a broadcast.');
  }

  const admin = createAdminClient();

  const { data: broadcast } = await admin
    .from('platform_broadcasts')
    .select('status, channel')
    .eq('id', parsed.data.id)
    .maybeSingle();

  if (!broadcast) return fail('That broadcast no longer exists.');
  if (broadcast.status === 'sent' || broadcast.status === 'sending') {
    return fail('This broadcast has already been sent.');
  }
  if (broadcast.channel !== 'email' && broadcast.channel !== 'in_app') {
    return fail('SMS is no longer offered. Edit the draft and choose Email or In-app notice.');
  }

  const { data: count, error } = await admin.rpc('resolve_broadcast_audience', {
    p_broadcast: parsed.data.id,
    p_commit: true,
  });

  if (error) return failed(error, { action: 'sendBroadcast', table: 'platform_broadcasts' });

  /*
    The audience is re-counted at send and checked against what the operator
    was shown. A school provisioned in the minute between opening the dialog
    and confirming would otherwise be included silently.
  */
  const resolved = Number(count ?? 0);
  if (resolved !== parsed.data.confirmCount) {
    return fail(
      `The audience changed while you were deciding — it now reaches ${resolved} schools, not ${parsed.data.confirmCount}. Nothing was sent; check it and try again.`,
    );
  }

  const { error: markError } = await admin
    .from('platform_broadcasts')
    .update({ status: 'sent', sent_at: new Date().toISOString() })
    .eq('id', parsed.data.id);

  if (markError) {
    return failed(markError, { action: 'sendBroadcast', table: 'platform_broadcasts' });
  }

  revalidateBroadcasts();
  return ok({ recipients: resolved });
}

export async function cancelBroadcast(input: unknown): Promise<ActionResult<null>> {
  const parsed = broadcastIdSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('notifications', 'edit');
  } catch {
    return fail('You do not have permission to cancel a broadcast.');
  }

  const admin = createAdminClient();
  const { error } = await admin
    .from('platform_broadcasts')
    .update({ status: 'cancelled' })
    .eq('id', parsed.data.id)
    .in('status', ['draft', 'scheduled']);

  if (error) return failed(error, { action: 'cancelBroadcast', table: 'platform_broadcasts' });

  revalidateBroadcasts();
  return ok(null);
}
