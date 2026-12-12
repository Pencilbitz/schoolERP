'use server';

import { revalidatePath } from 'next/cache';

import { fail, failed, invalid, ok, refusal, type ActionResult } from '@/lib/actions/result';
import { recordAudit } from '@/lib/audit';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import {
  notifyTicketAssigned,
  notifyTicketNote,
  notifyTicketRaised,
  notifyTicketReply,
  notifyTicketStatus,
  notifyTicketFile,
} from '@/features/helpdesk/notify';
import { getTicketStatuses } from '@/features/helpdesk/queries';
import {
  assignTicketSchema,
  changeTicketProgressSchema,
  changeTicketStatusSchema,
  idOrNull,
  deriveSubject,
  moveTicketSchema,
  raiseTicketSchema,
  textOrNull,
  ticketNoteSchema,
  ticketReplySchema,
} from '@/features/helpdesk/schema';
import {
  canTransition,
  clampProgress,
  isReopenTransition,
  progressForStatus,
} from '@/features/helpdesk/status-rules';
import {
  defaultStatusSlug,
  findStatus,
  isTerminalStatus,
  statusLabel,
} from '@/features/helpdesk/vocabulary';
import { fileSizeLabel, HELPDESK_BUCKET } from '@/features/helpdesk/storage';

/**
 * The staff desk's writes.
 *
 * ── What is NOT here, and why ──────────────────────────────────────────────
 * The ticket number, the SLA due dates, the department, the status trail, the
 * progress floor, the reopen-on-reply and the clock columns. All of them are
 * database triggers (0547), because there are three writers — this file, the
 * parent portal and the office — and a promise kept in one of them is not a
 * promise. What remains here is the part that genuinely belongs to a screen:
 * validation, the permission the ACT needs, and telling somebody afterwards.
 *
 * ── Why `.select()` after every update ─────────────────────────────────────
 * An UPDATE that RLS refuses comes back with no error and no rows. Reporting
 * "Status set to Resolved" over a ticket that did not move is the worst version
 * of that bug, not a fix for it — so every write below asks for the row back and
 * treats an empty answer as the denial it is.
 */

const LIST_PATHS = ['/helpdesk'];

/**
 * An embedded queue name, whichever shape PostgREST returned it in.
 *
 * A one-to-one embed comes back as an object or as a one-item array depending on
 * how the relationship is resolved, and a caller that assumes one of the two gets
 * `undefined` for the other — which reaches an alert as an empty `{{queue_name}}`
 * rather than as an error anybody sees.
 */
function queueNameOf(value: unknown): string | null {
  const row = Array.isArray(value) ? value[0] : value;
  return row && typeof row === 'object' && 'name' in row
    ? ((row as { name: string }).name ?? null)
    : null;
}

function revalidateTicket(id: string) {
  revalidatePath(`/helpdesk/${id}`);
  for (const path of LIST_PATHS) revalidatePath(path);
}

/* -------------------------------------------------------------------------- */
/* Raising one                                                                */
/* -------------------------------------------------------------------------- */

export async function raiseTicket(input: unknown): Promise<ActionResult<{ id: string; ticketNo: string }>> {
  const parsed = raiseTicketSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    const session = await requirePage('helpdesk', 'edit');
    const supabase = await createClient();

    /*
     * Assigning at creation is the same act as assigning afterwards, so it asks
     * the same question rather than becoming a way around it. The form only
     * renders the field for somebody who may manage the queue; this is the check
     * that counts — and it is asked of the QUEUE rather than of the module,
     * because a seat on the Transport roster is exactly the standing that should
     * let a transport clerk hand a bus ticket to a colleague.
     */
    let assignedTo = idOrNull(values.assigned_to);
    if (assignedTo) {
      const { data: mayManage } = await supabase.rpc('can_manage_ticket_queue', {
        p_queue_id: values.queue_id,
      });
      // Dropped rather than refused. The ticket is the thing that matters and it
      // is valid either way; the queue picks it up as unassigned, which is
      // exactly what happens when the field is not rendered at all.
      if (!mayManage) assignedTo = null;
    }

    const statuses = await getTicketStatuses();
    const status = defaultStatusSlug(statuses);

    const onBehalf = values.on_behalf === true;

    const { data, error } = await supabase
      .from('tickets')
      .insert({
        school_id: session.schoolId,
        // Derived, not typed. See `deriveSubject` — a subject box above a
        // details box gets the same sentence twice, or the word "issue".
        subject: deriveSubject(values.description),
        description: values.description.trim(),
        queue_id: values.queue_id,
        category_id: idOrNull(values.category_id),
        priority: values.priority,
        // The trigger resolves this against the configured list anyway; sending
        // it means the row is right the first time rather than corrected.
        ...(status ? { status } : {}),
        raised_by: session.userId,
        // `office` is the clerk logging a call — the ticket is still filed under
        // their name, with the caller in the contact columns, because pretending
        // a walk-in has a login would break every notification the desk sends.
        raised_as: onBehalf ? 'office' : 'staff',
        /*
         * Nobody is asked WHO a ticket is about any more.
         *
         * The raiser has already identified themselves by signing in, and the
         * desk reads their account — a member of staff's department, or a
         * parent's child and class — off the ticket page. Asking somebody to
         * name themselves a second time is a field that gets left blank.
         *
         * The columns stay: the office door still fills `student_id` when a
         * clerk logs a call about a named child, and a future screen may set
         * either. They are simply not on this form.
         */
        contact_name: textOrNull(values.contact_name),
        contact_phone: textOrNull(values.contact_phone),
        contact_email: textOrNull(values.contact_email),
        assigned_to: assignedTo,
      })
      .select('id, ticket_no, subject, student_id, queue:ticket_queues!tickets_queue_id_school_id_fkey ( name )')
      .single();

    if (error) {
      return refusal(
        error,
        error.code === '42501'
          ? 'You are not allowed to raise a ticket in that queue.'
          : 'Could not raise the ticket.',
        { action: 'raiseTicket', table: 'tickets' },
      );
    }

    const queueName = queueNameOf(data.queue);

    await recordAudit({
      action: 'create',
      entityType: 'tickets',
      entityId: data.id,
      entityLabel: data.ticket_no,
      after: { queue_id: values.queue_id, priority: values.priority, subject: data.subject },
      summary: `Ticket ${data.ticket_no} raised`,
    });

    await notifyTicketRaised({
      schoolId: session.schoolId,
      ticketId: data.id,
      ticketNo: data.ticket_no,
      subject: data.subject,
      queueId: values.queue_id,
      queueName,
      assignedTo,
      raisedByProfileId: session.userId,
      // The office door logs a call from a family, so it acknowledges like one.
      // A staff member's own ticket has no student and fires no family alert.
      studentId: data.student_id,
    });

    for (const path of LIST_PATHS) revalidatePath(path);
    return ok({ id: data.id, ticketNo: data.ticket_no });
  } catch (error) {
    return failed(error, { action: 'raiseTicket' });
  }
}

/* -------------------------------------------------------------------------- */
/* The conversation                                                           */
/* -------------------------------------------------------------------------- */

/**
 * A reply, from the staff side.
 *
 * Deliberately gated on `view` and not `edit`. The row-level test is the real
 * one — `ticket_messages_insert` admits an agent on the queue OR the person who
 * raised the ticket — and a teacher who raised a ticket about their own payslip
 * should be able to answer a question on it without holding the desk's edit
 * grant. Asking for `edit` here would refuse them and the toast would blame a
 * permission the screen never mentioned.
 */
export async function replyToTicket(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = ticketReplySchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('helpdesk', 'view');
    const supabase = await createClient();

    const { data: ticket } = await supabase
      .from('tickets')
      .select(
        `id, school_id, ticket_no, subject, status, queue_id, assigned_to, raised_by, raised_as,
         student_id, queue:ticket_queues!tickets_queue_id_school_id_fkey ( name )`,
      )
      .eq('id', parsed.data.ticket_id)
      .maybeSingle();
    if (!ticket) return fail('That ticket no longer exists.');

    const statuses = await getTicketStatuses();
    // Read BEFORE the insert: `ticket_messages_after_insert()` may reopen the
    // ticket, and asking afterwards would always answer "not settled".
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
          ? 'You are not allowed to reply on this ticket.'
          : 'Could not send the reply.',
        { action: 'replyToTicket', table: 'ticket_messages' },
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
      queueName: queueNameOf(ticket.queue),
      studentId: ticket.student_id,
      assignedStaffId: ticket.assigned_to,
    });

    revalidateTicket(ticket.id);
    return ok({ id: data.id });
  } catch (error) {
    return failed(error, { action: 'replyToTicket' });
  }
}

/** An internal note. Agent-only, and the table is what enforces that. */
export async function addTicketNote(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = ticketNoteSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('helpdesk', 'edit');
    const supabase = await createClient();

    const { data: ticket } = await supabase
      .from('tickets')
      .select('id, school_id, ticket_no, subject')
      .eq('id', parsed.data.ticket_id)
      .maybeSingle();
    if (!ticket) return fail('That ticket no longer exists.');

    const { data, error } = await supabase
      .from('ticket_internal_notes')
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
          ? 'Only the queue’s agents can add an internal note.'
          : 'Could not save the note.',
        { action: 'addTicketNote', table: 'ticket_internal_notes' },
      );
    }

    /*
     * Whoever was tagged. Best-effort and after the note is saved: a bell that
     * did not ring must never undo a note that did, and the note is the record —
     * the notification is only a nudge towards it.
     */
    if (parsed.data.notify_staff_ids.length > 0) {
      await notifyTicketNote({
        schoolId: ticket.school_id,
        ticketId: ticket.id,
        ticketNo: ticket.ticket_no,
        subject: ticket.subject,
        excerpt: parsed.data.body.trim().slice(0, 160),
        staffIds: parsed.data.notify_staff_ids,
        actorProfileId: session.userId,
      });
    }

    revalidateTicket(ticket.id);
    return ok({ id: data.id });
  } catch (error) {
    return failed(error, { action: 'addTicketNote' });
  }
}

/* -------------------------------------------------------------------------- */
/* Status, progress, assignment, queue                                        */
/* -------------------------------------------------------------------------- */

export async function changeTicketStatus(input: unknown): Promise<ActionResult<{ status: string }>> {
  const parsed = changeTicketStatusSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('helpdesk', 'edit');
    const supabase = await createClient();

    const { data: ticket } = await supabase
      .from('tickets')
      .select('id, school_id, ticket_no, subject, status, progress, raised_by, raised_as, student_id')
      .eq('id', parsed.data.ticket_id)
      .maybeSingle();
    if (!ticket) return fail('That ticket no longer exists.');

    const statuses = await getTicketStatuses();
    const from = ticket.status;
    const to = parsed.data.status;

    const target = findStatus(statuses, to);
    if (!target) return fail('That status is no longer configured on this school’s desk.');
    if (!canTransition(statuses, from, to)) {
      return fail(
        `A ticket cannot move from ${statusLabel(from, statuses)} to ${statusLabel(to, statuses)}.`,
      );
    }

    /*
     * Reopening asks for more than editing.
     *
     * It puts work back on somebody's plate and `reopened_count` is a reported
     * number, so it is the desk manager's decision — the same grant that grants
     * oversight and configuration. A family reopens by REPLYING, which the
     * database does on their behalf.
     */
    if (isReopenTransition(statuses, from, to)) {
      const reopener = await requirePage('helpdesk', 'approve').catch(() => null);
      if (!reopener) return fail('Reopening a finished ticket needs the desk manager’s permission.');
    }

    const { data: updated, error } = await supabase
      .from('tickets')
      .update({
        status: to,
        // The trigger applies the floor and the terminal pinning anyway; sending
        // the computed value means the row is never momentarily inconsistent
        // with the badge beside it.
        progress: progressForStatus(statuses, from, to, Number(ticket.progress ?? 0)),
      })
      .eq('id', ticket.id)
      .select('id, status')
      .maybeSingle();

    if (error) {
      return refusal(error, 'Could not change the status.', {
        action: 'changeTicketStatus',
        table: 'tickets',
      });
    }
    if (!updated) {
      return fail('The status was not changed — you no longer have access to this ticket.');
    }

    /*
     * The optional note travels on the activity log rather than on the history
     * row, because `ticket_status_history` has no insert policy at all — it is
     * trigger-only, which is what makes it evidence. A note is a person's
     * comment, so it goes where a person's comments go.
     */
    if (textOrNull(parsed.data.note)) {
      const { error: noteError } = await supabase.from('ticket_internal_notes').insert({
        school_id: ticket.school_id,
        ticket_id: ticket.id,
        author_id: session.userId,
        body: `[${statusLabel(to, statuses)}] ${textOrNull(parsed.data.note)}`,
      });
      // A note that would not save must not undo a status change that did.
      if (noteError) console.error('[helpdesk] status note failed:', noteError.message);
    }

    await recordAudit({
      action: 'update',
      entityType: 'tickets',
      entityId: ticket.id,
      entityLabel: ticket.ticket_no,
      before: { status: from },
      after: { status: to },
      summary: `Ticket ${ticket.ticket_no}: ${statusLabel(from, statuses)} → ${statusLabel(to, statuses)}`,
    });

    await notifyTicketStatus({
      schoolId: ticket.school_id,
      ticketId: ticket.id,
      ticketNo: ticket.ticket_no,
      statusName: statusLabel(to, statuses),
      note: textOrNull(parsed.data.note),
      raisedByProfileId: ticket.raised_by,
      raisedAs: ticket.raised_as,
      settled: target.isTerminal,
      actorProfileId: session.userId,
      subject: ticket.subject,
      studentId: ticket.student_id,
    });

    revalidateTicket(ticket.id);
    revalidatePath('/parent/helpdesk');
    return ok({ status: to });
  } catch (error) {
    return failed(error, { action: 'changeTicketStatus' });
  }
}

/**
 * Per cent complete, moved on its own.
 *
 * Progress and status are separate questions — "what is this ticket" and "how
 * much of it is left" — so this is a separate action rather than a field
 * smuggled into the status form. A ticket can sit in In Progress and climb
 * 30 → 60 → 90 without its status having anything new to say.
 */
export async function changeTicketProgress(input: unknown): Promise<ActionResult<{ progress: number }>> {
  const parsed = changeTicketProgressSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('helpdesk', 'edit');
    const supabase = await createClient();

    const { data: ticket } = await supabase
      .from('tickets')
      .select('id, status, progress')
      .eq('id', parsed.data.ticket_id)
      .maybeSingle();
    if (!ticket) return fail('That ticket no longer exists.');

    const to = clampProgress(parsed.data.progress);
    if (to === Number(ticket.progress ?? 0)) return ok({ progress: to });

    const statuses = await getTicketStatuses();
    if (isTerminalStatus(ticket.status, statuses) && to !== 100) {
      return fail(
        `A ${statusLabel(ticket.status, statuses)} ticket is complete. Move it back to an open status before changing the percentage.`,
      );
    }

    const { data: updated, error } = await supabase
      .from('tickets')
      .update({ progress: to })
      .eq('id', ticket.id)
      .select('id, progress')
      .maybeSingle();

    if (error) {
      return refusal(error, 'Could not update the progress.', {
        action: 'changeTicketProgress',
        table: 'tickets',
      });
    }
    if (!updated) {
      return fail('The progress was not changed — you no longer have access to this ticket.');
    }

    revalidateTicket(ticket.id);
    return ok({ progress: Number(updated.progress ?? to) });
  } catch (error) {
    return failed(error, { action: 'changeTicketProgress' });
  }
}

export async function assignTicket(input: unknown): Promise<ActionResult<{ assignedTo: string | null }>> {
  const parsed = assignTicketSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('helpdesk', 'edit');
    const supabase = await createClient();

    const { data: ticket } = await supabase
      .from('tickets')
      .select(
        `id, school_id, ticket_no, subject, assigned_to, priority,
         queue:ticket_queues!tickets_queue_id_school_id_fkey ( name )`,
      )
      .eq('id', parsed.data.ticket_id)
      .maybeSingle();
    if (!ticket) return fail('That ticket no longer exists.');

    // Handing work to somebody is a manager's act, and `can_manage_ticket`
    // already answers it for this exact ticket — including the roster seat that
    // grants it without the module's approve grant.
    const { data: mayManage } = await supabase.rpc('can_manage_ticket', {
      p_ticket_id: ticket.id,
    });
    if (!mayManage) return fail('Only this queue’s manager can assign a ticket.');

    const assignedTo = idOrNull(parsed.data.assigned_to);

    const { data: updated, error } = await supabase
      .from('tickets')
      .update({ assigned_to: assignedTo })
      .eq('id', ticket.id)
      .select('id, assigned_to')
      .maybeSingle();

    if (error) {
      return refusal(error, 'Could not assign the ticket.', {
        action: 'assignTicket',
        table: 'tickets',
      });
    }
    if (!updated) return fail('Nothing was changed — you no longer have access to this ticket.');

    if (assignedTo && assignedTo !== ticket.assigned_to) {
      await notifyTicketAssigned({
        schoolId: ticket.school_id,
        ticketId: ticket.id,
        ticketNo: ticket.ticket_no,
        subject: ticket.subject,
        assignedTo,
        actorProfileId: session.userId,
        priority: ticket.priority,
        queueName: queueNameOf(ticket.queue),
      });
    }

    revalidateTicket(ticket.id);
    return ok({ assignedTo });
  } catch (error) {
    return failed(error, { action: 'assignTicket' });
  }
}

/**
 * Moving a ticket to a different queue.
 *
 * The category goes with it — a category belongs to ONE queue, so carrying it
 * across would leave the ticket labelled with something its new queue has never
 * heard of. The caller may pick a replacement in the same submission.
 *
 * Changing the queue re-anchors the service targets, which is the trigger's job
 * and is the behaviour you want: a ticket that has just arrived at the right desk
 * has not been late there yet.
 *
 * ── Who may move one, precisely ────────────────────────────────────────────
 * Whoever is HOLDING it may move it anywhere — a transport complaint misfiled
 * into General should be movable to Transport by the person carrying it, with or
 * without a Transport seat, and they keep sight of it because they stay the
 * assignee. An UNASSIGNED ticket is different: the only thing giving an agent
 * standing is their seat on the queue it is in, so `tickets_update`'s `with check`
 * judges the destination and refuses a queue rostered to somebody else.
 */
export async function moveTicket(input: unknown): Promise<ActionResult<{ queueId: string }>> {
  const parsed = moveTicketSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('helpdesk', 'edit');
    const supabase = await createClient();

    const { data: ticket } = await supabase
      .from('tickets')
      .select('id, ticket_no, queue_id')
      .eq('id', parsed.data.ticket_id)
      .maybeSingle();
    if (!ticket) return fail('That ticket no longer exists.');

    const categoryId = idOrNull(parsed.data.category_id);
    if (categoryId) {
      const { data: category } = await supabase
        .from('ticket_categories')
        .select('id')
        .eq('id', categoryId)
        .eq('queue_id', parsed.data.queue_id)
        .maybeSingle();
      if (!category) return fail('That category does not belong to the queue you are moving to.');
    }

    const { data: updated, error } = await supabase
      .from('tickets')
      .update({
        queue_id: parsed.data.queue_id,
        category_id: categoryId,
        ...(parsed.data.priority ? { priority: parsed.data.priority } : {}),
      })
      .eq('id', ticket.id)
      .select('id, queue_id')
      .maybeSingle();

    if (error) {
      return refusal(error, 'Could not move the ticket.', {
        action: 'moveTicket',
        table: 'tickets',
      });
    }
    if (!updated) {
      return fail(
        'The ticket was not moved. That queue is reserved for particular roles or ' +
          'departments, and moving it there would take it out of your own sight. ' +
          'Assign it to yourself first, or ask somebody on that queue to take it.',
      );
    }

    await recordAudit({
      action: 'update',
      entityType: 'tickets',
      entityId: ticket.id,
      entityLabel: ticket.ticket_no,
      before: { queue_id: ticket.queue_id },
      after: { queue_id: parsed.data.queue_id },
      summary: `Ticket ${ticket.ticket_no} moved to another queue`,
    });

    revalidateTicket(ticket.id);
    return ok({ queueId: parsed.data.queue_id });
  } catch (error) {
    return failed(error, { action: 'moveTicket' });
  }
}

/* -------------------------------------------------------------------------- */
/* Files                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Record a file the BROWSER has already uploaded.
 *
 * The bytes never pass through a server action. Two reasons: a 10 MB body inside
 * an RSC action payload is slow and is capped, and the storage policy (0548) is
 * written in terms of the signed-in caller — uploading on their own client is
 * what makes that policy the thing that authorises the upload rather than
 * decoration around a service-role write.
 *
 * So the client uploads, then calls this with the path it was given. If this row
 * fails to insert, the object is removed again: an orphan in the bucket is
 * invisible, permanent and counts against the school's storage.
 */
export async function recordTicketFile(input: {
  ticketId: string;
  storagePath: string;
  label: string;
  mimeType: string | null;
  sizeBytes: number | null;
  internal?: boolean;
}): Promise<ActionResult<{ id: string }>> {
  try {
    const session = await requirePage('helpdesk', 'view');
    const supabase = await createClient();

    const { data: ticket } = await supabase
      .from('tickets')
      .select('id, school_id')
      .eq('id', input.ticketId)
      .maybeSingle();
    if (!ticket) return fail('That ticket no longer exists.');

    // The path must belong to this ticket in this school. The storage policy
    // already refused anything else at upload time; this stops a row from
    // POINTING somewhere the policy would not have allowed.
    const expectedPrefix = `${ticket.school_id}/${ticket.id}/`;
    if (!input.storagePath.startsWith(expectedPrefix)) {
      return fail('That file does not belong to this ticket.');
    }

    let noteId: string | null = null;
    if (input.internal) {
      // An internal file hangs off a note, so the note's own read policy is what
      // hides it. A bare "internal attachment" with no note would have nothing
      // to inherit its invisibility from.
      const { data: note, error: noteError } = await supabase
        .from('ticket_internal_notes')
        .insert({
          school_id: ticket.school_id,
          ticket_id: ticket.id,
          author_id: session.userId,
          body: `Attached ${input.label}${input.sizeBytes ? ` (${fileSizeLabel(input.sizeBytes)})` : ''}`,
        })
        .select('id')
        .single();
      if (noteError || !note) {
        return refusal(noteError, 'Only the queue’s agents can attach an internal file.', {
          action: 'recordTicketFile',
          table: 'ticket_internal_notes',
        });
      }
      noteId = note.id;
    }

    const { data, error } = await supabase
      .from('ticket_attachments')
      .insert({
        school_id: ticket.school_id,
        ticket_id: ticket.id,
        note_id: noteId,
        label: input.label.slice(0, 240),
        storage_path: input.storagePath,
        mime_type: input.mimeType,
        size_bytes: input.sizeBytes,
        uploaded_by: session.userId,
      })
      .select('id')
      .single();

    if (error) {
      await supabase.storage.from(HELPDESK_BUCKET).remove([input.storagePath]);
      return refusal(error, 'The file was uploaded but could not be recorded, so it was removed.', {
        action: 'recordTicketFile',
        table: 'ticket_attachments',
      });
    }

    // A school's file on a WhatsApp ticket reaches the parent there too (0680).
    // Never an internal one.
    if (!input.internal) {
      await notifyTicketFile({
        schoolId: ticket.school_id,
        ticketId: ticket.id,
        storagePath: input.storagePath,
        label: input.label,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
      });
    }

    revalidateTicket(ticket.id);
    revalidatePath('/parent/helpdesk');
    return ok({ id: data.id });
  } catch (error) {
    return failed(error, { action: 'recordTicketFile' });
  }
}

/** Remove a file: the row, and then the object it pointed at. */
export async function deleteTicketFile(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('helpdesk', 'edit');
    const supabase = await createClient();

    const { data: file } = await supabase
      .from('ticket_attachments')
      .select('id, ticket_id, storage_path')
      .eq('id', id)
      .maybeSingle();
    if (!file) return fail('That file is no longer on this ticket.');

    const { data: deleted, error } = await supabase
      .from('ticket_attachments')
      .delete()
      .eq('id', id)
      .select('id')
      .maybeSingle();

    if (error) {
      return refusal(error, 'Could not remove the file.', {
        action: 'deleteTicketFile',
        table: 'ticket_attachments',
      });
    }
    if (!deleted) return fail('You are not allowed to remove that file.');

    // The row is the index; a leftover object is invisible and still billed. The
    // order matters — remove the object only once the row is definitely gone,
    // because the reverse leaves a row pointing at nothing.
    const { error: storageError } = await supabase.storage
      .from(HELPDESK_BUCKET)
      .remove([file.storage_path]);
    if (storageError) console.error('[helpdesk] object not removed:', storageError.message);

    revalidateTicket(file.ticket_id);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'deleteTicketFile' });
  }
}
