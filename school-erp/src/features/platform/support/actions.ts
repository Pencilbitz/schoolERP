'use server';

import { revalidatePath } from 'next/cache';

import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requireModule } from '@/lib/platform/auth';
import { createAdminClient } from '@/lib/supabase/server';
import { askForRating, sendSupportReply } from '@/lib/messaging/whatsapp-support';
import {
  createTicketSchema,
  replySchema,
  updateTicketSchema,
} from '@/features/platform/support/schema';

/**
 * Support-desk mutations.
 *
 * ── The reply clock is NOT maintained here ────────────────────────────────
 * `first_response_at` and `pending_since` are stamped by a trigger on
 * `platform_support_messages` (0622 §5). Doing it in this file would mean
 * every other way a message can arrive — a backfill, an import, the email
 * ingest the spec describes — leaves the SLA permanently unmet, and the bug
 * would look like "our response times are great" rather than like a bug.
 */

function revalidateSupport(ticketId?: string) {
  revalidatePath('/master/support');
  if (ticketId) revalidatePath(`/master/support/${ticketId}`);
}

function nullIfBlank(value: string | undefined | null): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export async function createTicket(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = createTicketSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  let operator;
  try {
    operator = await requireModule('support', 'create');
  } catch {
    return fail('You do not have permission to raise a ticket.');
  }

  const v = parsed.data;
  const admin = createAdminClient();

  // A gapless reference per financial year, from the same machinery the
  // invoices use — so "ticket 41" is never two different tickets.
  const { data: reference } = await admin.rpc('billing_next_number', {
    p_kind: 'ticket',
    p_fy: null,
  });

  const { data, error } = await admin
    .from('platform_support_tickets')
    .insert({
      reference: reference ?? null,
      school_id: nullIfBlank(v.schoolId),
      subject: v.subject,
      category: v.category,
      priority: v.priority,
      requester_name: nullIfBlank(v.requesterName),
      requester_email: nullIfBlank(v.requesterEmail),
      created_by: operator.operatorId,
    })
    .select('id')
    .single();

  if (error) return failed(error, { action: 'createTicket', table: 'platform_support_tickets' });

  /*
    The opening message is `from_school`, even though an operator keyed it.

    It is the CUSTOMER'S words — somebody rang and we wrote it down — and
    marking it as ours would stamp `first_response_at` immediately via the
    trigger, reporting every phoned-in ticket as answered the instant it was
    raised. The SLA would look perfect and mean nothing.
  */
  await admin.from('platform_support_messages').insert({
    ticket_id: data.id,
    body: v.body,
    is_internal: false,
    from_school: true,
    author_name: nullIfBlank(v.requesterName) ?? 'Customer',
  });

  revalidateSupport(data.id);
  return ok({ id: data.id });
}

export async function replyToTicket(input: unknown): Promise<ActionResult<null>> {
  const parsed = replySchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  let operator;
  try {
    operator = await requireModule('support', 'edit');
  } catch {
    return fail('You do not have permission to reply to a ticket.');
  }

  const admin = createAdminClient();
  const { data: message, error } = await admin
    .from('platform_support_messages')
    .insert({
      ticket_id: parsed.data.ticketId,
      body: parsed.data.body,
      is_internal: parsed.data.isInternal,
      from_school: false,
      author_id: operator.operatorId,
      author_name: operator.fullName,
    })
    .select('id')
    .single();

  if (error) {
    return failed(error, { action: 'replyToTicket', table: 'platform_support_messages' });
  }

  // A ticket that came in on WhatsApp gets the reply there (0666). An internal
  // note never leaves; `sendSupportReply` checks that again itself.
  if (!parsed.data.isInternal) await sendSupportReply(admin, message.id);

  revalidateSupport(parsed.data.ticketId);
  return ok(null);
}

export async function updateTicket(input: unknown): Promise<ActionResult<null>> {
  const parsed = updateTicketSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('support', 'edit');
  } catch {
    return fail('You do not have permission to change a ticket.');
  }

  const v = parsed.data;
  const admin = createAdminClient();
  const now = new Date().toISOString();

  const { error } = await admin
    .from('platform_support_tickets')
    .update({
      status: v.status,
      priority: v.priority,
      category: v.category,
      assigned_to: nullIfBlank(v.assignedTo),
      // Stamped on the way INTO each state, and cleared on the way out, so
      // reopening a ticket does not leave it claiming to have been resolved.
      resolved_at: v.status === 'resolved' || v.status === 'closed' ? now : null,
      closed_at: v.status === 'closed' ? now : null,
    })
    .eq('id', v.id);

  if (error) return failed(error, { action: 'updateTicket', table: 'platform_support_tickets' });

  // Done: ask how it went, once (0702) — in the chat panel, or on WhatsApp.
  if (v.status === 'resolved' || v.status === 'closed') await askForRating(admin, v.id);

  revalidateSupport(v.id);
  return ok(null);
}
