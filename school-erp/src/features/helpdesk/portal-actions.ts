'use server';

import { revalidatePath } from 'next/cache';

import { fail, failed, invalid, ok, refusal, type ActionResult } from '@/lib/actions/result';
import { requireParentPage } from '@/lib/auth/parent-session';
import { createClient } from '@/lib/supabase/server';
import { notifyTicketRaised, notifyTicketReply } from '@/features/helpdesk/notify';
import { getPortalTicketStatuses } from '@/features/helpdesk/portal-queries';
import {
  idOrNull,
  raiseFamilyTicketSchema,
  ticketReplySchema,
} from '@/features/helpdesk/schema';
import { isTerminalStatus } from '@/features/helpdesk/vocabulary';
import { fileSizeLabel, HELPDESK_BUCKET } from '@/features/helpdesk/storage';

/**
 * What a signed-in FAMILY may do.
 *
 * Every action here authorises through `requireParentPage` — never `requirePage`,
 * which checks the staff dashboard's grants and would refuse all of them. That is
 * not a stylistic rule: a parent holds no `helpdesk` grant and never will, and a
 * portal action written against the staff guard is one that redirects the family
 * to a page they cannot open, with no toast and no explanation. Chat shipped that
 * exact bug once; see `requireFamilyPortal`'s header.
 *
 * ── What a family deliberately CANNOT do ───────────────────────────────────
 * Change the status, assign the ticket, or read an internal note. Those are the
 * desk's decisions, and the RLS policies refuse them rather than these functions
 * declining to offer them.
 *
 * A family DOES reopen a finished ticket — by replying. The database does it on
 * their behalf inside `ticket_messages_after_insert()`, because they hold no
 * grant `tickets_update` would accept. That is the one place the portal's reach
 * is widened, and it is widened by a trigger that can do exactly one thing.
 */

const PORTAL_PATHS = ['/parent/helpdesk', '/parent'];

function revalidatePortal(ticketId?: string) {
  for (const path of PORTAL_PATHS) revalidatePath(path);
  if (ticketId) revalidatePath(`/parent/helpdesk/${ticketId}`);
  // The desk's own lists change too — a new ticket has to appear on them without
  // an agent reloading.
  revalidatePath('/helpdesk');
}

/**
 * A family raises one.
 *
 * ── The child is attached, and it is not optional ──────────────────────────
 * A ticket from a family is almost always about a child, and the desk cannot act
 * on "the bus is late" without knowing which route — which it gets from the
 * child. So the active child is stamped on the row rather than asked for: the
 * switcher at the top of the portal is already the answer, and asking twice is
 * how a parent of three ends up filing it against the wrong one.
 *
 * `tickets_insert` independently checks the child is one of this login's own, so
 * a posted id for somebody else's child is refused by the database and not merely
 * by this function.
 */
export async function raiseFamilyTicket(
  input: unknown,
): Promise<ActionResult<{ id: string; ticketNo: string }>> {
  const parsed = raiseFamilyTicketSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    const session = await requireParentPage('parent_helpdesk', 'edit');

    /*
     * Not in a year the family is only reading.
     *
     * A ticket raised against a session the child has been promoted out of is a
     * row no clerk will ever look for, and one against a session that has not
     * started is a row nobody can action yet. Both are the same answer, and it is
     * the same rule every other portal write follows.
     */
    if (session.isReadOnlyYear) {
      return fail(
        'You are looking at an earlier year. Switch back to the current year to raise a request.',
      );
    }

    const child = session.activeChild;
    if (!child) {
      return fail('This login is not linked to a child yet. Please contact the school office.');
    }

    const supabase = await createClient();

    // The queue has to be one the school opened to families. RLS refuses the
    // insert otherwise, but a named refusal beats a 42501 the parent cannot act
    // on — a queue can be switched off between the page rendering and the submit.
    const { data: queue } = await supabase
      .from('ticket_queues')
      .select('id, name, default_priority')
      .eq('id', values.queue_id)
      .eq('is_active', true)
      .eq('open_to_parents', true)
      .maybeSingle();
    if (!queue) {
      return fail('That is not something the school is taking requests about at the moment.');
    }

    const { data, error } = await supabase
      .from('tickets')
      .insert({
        school_id: session.schoolId,
        subject: values.subject.trim(),
        description: values.description.trim(),
        queue_id: queue.id,
        category_id: idOrNull(values.category_id),
        // The family does not choose a priority — a desk that let every requester
        // mark their own request Urgent has no priority field, it has a
        // formality. The queue's own default is used, and the desk escalates.
        priority: queue.default_priority,
        raised_by: session.userId,
        raised_as: 'parent',
        student_id: child.id,
        guardian_id: session.guardian?.id ?? null,
        contact_name: session.guardian?.full_name ?? session.fullName,
        contact_phone: session.guardian?.phone ?? null,
        contact_email: session.guardian?.email ?? null,
      })
      .select('id, ticket_no, subject')
      .single();

    if (error) {
      return refusal(
        error,
        error.code === '42501'
          ? 'The school is not accepting requests in that category from families.'
          : 'Could not send your request. Please try again.',
        { action: 'raiseFamilyTicket', table: 'tickets' },
      );
    }

    await notifyTicketRaised({
      schoolId: session.schoolId,
      ticketId: data.id,
      ticketNo: data.ticket_no,
      subject: data.subject,
      queueId: queue.id,
      queueName: queue.name,
      assignedTo: null,
      raisedByProfileId: session.userId,
      // Always set on this path — a family's ticket is about a child by
      // construction, which is what lets the acknowledgement alert fire.
      studentId: child.id,
    });

    revalidatePortal(data.id);
    return ok({ id: data.id, ticketNo: data.ticket_no });
  } catch (error) {
    return failed(error, { action: 'raiseFamilyTicket' });
  }
}

/**
 * A family replies.
 *
 * Gated on `view` rather than `edit`, and the reason is worth being explicit
 * about: a school that switches the portal's SUBMIT grant off is saying "do not
 * raise new requests here", not "we will ask you a question and then refuse your
 * answer". A thread that a family can read and not finish is worse than no thread.
 * `ticket_messages_insert` still requires the ticket to be theirs.
 */
export async function replyToFamilyTicket(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = ticketReplySchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requireParentPage('parent_helpdesk', 'view');
    const supabase = await createClient();

    const { data: ticket } = await supabase
      .from('tickets')
      .select(
        'id, school_id, ticket_no, subject, status, queue_id, assigned_to, raised_by, raised_as, student_id',
      )
      .eq('id', parsed.data.ticket_id)
      .maybeSingle();
    if (!ticket) return fail('That request is no longer on file.');

    const statuses = await getPortalTicketStatuses();
    // Before the insert: the trigger may reopen the ticket, and asking afterwards
    // would always answer "it was already open".
    const wasSettled = isTerminalStatus(ticket.status, statuses);

    const { data, error } = await supabase
      .from('ticket_messages')
      .insert({
        school_id: ticket.school_id,
        ticket_id: ticket.id,
        author_id: session.userId,
        body: parsed.data.body.trim(),
      })
      .select('id')
      .single();

    if (error) {
      return refusal(
        error,
        error.code === '42501'
          ? 'You can only reply on your own requests.'
          : 'Could not send your reply. Please try again.',
        { action: 'replyToFamilyTicket', table: 'ticket_messages' },
      );
    }

    await notifyTicketReply({
      schoolId: ticket.school_id,
      ticketId: ticket.id,
      ticketNo: ticket.ticket_no,
      excerpt: parsed.data.body.trim().slice(0, 160),
      queueId: ticket.queue_id,
      assignedTo: ticket.assigned_to,
      raisedByProfileId: ticket.raised_by,
      raisedAs: ticket.raised_as,
      authorProfileId: session.userId,
      reopened: wasSettled && session.userId === ticket.raised_by,
      subject: ticket.subject,
      studentId: ticket.student_id,
      assignedStaffId: ticket.assigned_to,
    });

    revalidatePortal(ticket.id);
    return ok({ id: data.id });
  } catch (error) {
    return failed(error, { action: 'replyToFamilyTicket' });
  }
}

/**
 * Record a file a family has already uploaded from their own browser.
 *
 * Same division as the staff path: the bytes go straight to storage on the
 * family's own session, so 0548's policy is what authorises the upload, and this
 * only writes the row that indexes it. `internal` is not a parameter here at all —
 * there is no version of this call that can file something the desk-only folder.
 */
export async function recordFamilyTicketFile(input: {
  ticketId: string;
  storagePath: string;
  label: string;
  mimeType: string | null;
  sizeBytes: number | null;
}): Promise<ActionResult<{ id: string }>> {
  try {
    const session = await requireParentPage('parent_helpdesk', 'view');
    const supabase = await createClient();

    const { data: ticket } = await supabase
      .from('tickets')
      .select('id, school_id')
      .eq('id', input.ticketId)
      .maybeSingle();
    if (!ticket) return fail('That request is no longer on file.');

    const expectedPrefix = `${ticket.school_id}/${ticket.id}/f/`;
    if (!input.storagePath.startsWith(expectedPrefix)) {
      return fail('That file does not belong to this request.');
    }

    const { data, error } = await supabase
      .from('ticket_attachments')
      .insert({
        school_id: ticket.school_id,
        ticket_id: ticket.id,
        note_id: null,
        label: input.label.slice(0, 240),
        storage_path: input.storagePath,
        mime_type: input.mimeType,
        size_bytes: input.sizeBytes,
        uploaded_by: session.userId,
      })
      .select('id')
      .single();

    if (error) {
      // An object with no row is invisible, permanent, and still counts against
      // the school's storage.
      await supabase.storage.from(HELPDESK_BUCKET).remove([input.storagePath]);
      return refusal(
        error,
        `${input.label} (${fileSizeLabel(input.sizeBytes)}) was uploaded but could not be attached, so it was removed. Please try again.`,
        { action: 'recordFamilyTicketFile', table: 'ticket_attachments' },
      );
    }

    revalidatePortal(ticket.id);
    return ok({ id: data.id });
  } catch (error) {
    return failed(error, { action: 'recordFamilyTicketFile' });
  }
}
