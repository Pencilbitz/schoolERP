import 'server-only';

import { createAdminClient } from '@/lib/supabase/server';
import { notifyAlert } from '@/features/communication/alert-dispatch';
import { ringBell } from '@/features/notifications/ring';
import { DESK_TEXT, ticketLink } from '@/lib/messaging/whatsapp-desk';
import { schoolWhatsappVoice } from '@/lib/messaging/whatsapp-school-voice';
import { sendWhatsapp } from '@/lib/messaging/send';
import { whatsappMediaKind } from '@/lib/messaging/whatsapp';
import { sendLink } from '@/lib/messaging/whatsapp-media';
import { HELPDESK_BUCKET } from '@/features/helpdesk/storage';

/**
 * Telling the right people a ticket moved.
 *
 * ── Why the service role ───────────────────────────────────────────────────
 * Two reasons, and both are about reading rather than writing.
 *
 * `notifications` is insert-gated on the row's own `user_id` being the caller,
 * so one person cannot ring another person's bell on their own session client.
 * Every feature that notifies somebody else does it this way.
 *
 * And the roster read needs it too. A caller's own view of
 * `ticket_queue_members` is only what `helpdesk:view` admits, which a PARENT
 * does not hold at all — so a family raising a ticket would compute an empty
 * list of people to tell and the queue would never learn it had work.
 *
 * ── Best-effort, always ────────────────────────────────────────────────────
 * A bell that failed to ring must never undo a ticket that exists. Every
 * function here swallows its own errors and logs them; the caller does not
 * branch on the result, because there is no version of "the reply was saved but
 * we could not notify you" that a clerk can act on.
 *
 * ── Two layers, and they are not the same thing ────────────────────────────
 * The in-app bell below is WORKING notification: it always fires, it is free,
 * and it is how a queue learns it has something to do. `notifyAlert` is the
 * school's own configurable alert — off until an administrator arms it on
 * /communication/alerts, aimed by that rule's audience and classes, and billed
 * per SMS. So every function here does both, and the alert is the one that can
 * decide to do nothing.
 *
 * `notifyAlert` defers through Next's `after()`, so the send happens once the
 * response is out and cannot be torn down with the invocation — which is why it
 * is not awaited and why a bare floating promise would not do.
 *
 * ── Why the family alerts are gated on there being a family ────────────────
 * A ticket a staff member raises about their own payslip has no student and no
 * guardian, and firing a parents-audience alert for it would resolve the rule's
 * audience in full — which, for an alert armed school-wide, is every parent in
 * the school being told about somebody's payslip. The catalogue's own rule is
 * that naming subjects narrows the audience to them; naming NONE does the
 * opposite. So each family-facing call below passes `studentIds` and is skipped
 * when there is no student to pass.
 */

interface TicketNotice {
  schoolId: string;
  ticketId: string;
  ticketNo: string;
  title: string;
  body: string;
  kind?: 'info' | 'success' | 'warning' | 'error';
  /** Where the bell should land. The desk and the portal are different paths. */
  staffHref?: string;
  familyHref?: string;
}

/**
 * ── Why this delegates now ─────────────────────────────────────────────────
 * It used to insert the bell rows and stop, which meant a ticket landing in
 * somebody's queue reached their DEVICE only if an administrator had armed a
 * billed SMS alert for it. `ringBell` writes the same rows and then pushes
 * them, so the free channel — the one the person already has the app for —
 * carries the working notice it should always have carried.
 *
 * The `link` each caller already computes is what makes that worth doing: it
 * is per-audience (`/helpdesk/<id>` for the desk, `/parent/helpdesk/<id>` for a
 * family), so the push lands on the ticket rather than on a route the reader
 * cannot open.
 */
async function insertNotifications(
  schoolId: string,
  profileIds: readonly string[],
  notice: { title: string; body: string; kind: string; link: string; ticketId: string },
): Promise<void> {
  await ringBell({
    schoolId,
    profileIds,
    title: notice.title,
    body: notice.body,
    kind: notice.kind as 'info' | 'success' | 'warning' | 'error',
    category: 'helpdesk',
    /*
     * The module the catalogue's own `helpdesk.*` events declare.
     *
     * Note that `notification_preferences_module_check` (0525) does NOT list
     * 'helpdesk' — it was written against the fifteen modules that existed then
     * and the sixteenth was added to `ALERT_MODULES` later. Reading is
     * unaffected: the select below simply matches no rows, which `ringBell`
     * treats as "nobody has declined", the correct answer. WRITING one is what
     * the constraint refuses — see the handoff note.
     */
    module: 'helpdesk',
    link: notice.link,
    entityType: 'tickets',
    entityId: notice.ticketId,
  });
}

/**
 * Everyone who should hear that a queue has work: the roster's named people,
 * everyone holding a rostered role, and everyone in a rostered department.
 *
 * An UNROSTERED queue resolves to nobody here, deliberately. The fallback for an
 * unconfigured queue is "whoever holds `helpdesk:edit`", and that is a set this
 * function cannot enumerate without reading every role's permission matrix —
 * so the desk's own "Unassigned" tile is what surfaces those, rather than a
 * notification sent to a guess.
 */
async function queueAudience(schoolId: string, queueId: string): Promise<string[]> {
  const admin = createAdminClient();

  const { data: seats } = await admin
    .from('ticket_queue_members')
    .select('role_id, department_id, staff_id, can_respond, can_manage')
    .eq('school_id', schoolId)
    .eq('queue_id', queueId);

  const answerable = (seats ?? []).filter((seat) => seat.can_respond || seat.can_manage);
  if (answerable.length === 0) return [];

  const staffIds = answerable.map((s) => s.staff_id).filter((id): id is string => Boolean(id));
  const roleIds = answerable.map((s) => s.role_id).filter((id): id is string => Boolean(id));
  const departmentIds = answerable
    .map((s) => s.department_id)
    .filter((id): id is string => Boolean(id));

  const profileIds = new Set<string>();

  // One read per grantee KIND rather than per seat: a queue with eight seats was
  // otherwise eight round trips to build one list.
  //
  // `PromiseLike`, not `Promise`: a PostgREST builder is thenable but is not a
  // Promise until it is awaited, and `Promise.all` accepts the former.
  const lookups: PromiseLike<unknown>[] = [];

  if (staffIds.length > 0) {
    lookups.push(
      admin
        .from('staff')
        .select('profile_id')
        .eq('school_id', schoolId)
        .in('id', staffIds)
        .then(({ data }) => {
          for (const row of data ?? []) if (row.profile_id) profileIds.add(row.profile_id);
        }),
    );
  }

  if (roleIds.length > 0) {
    lookups.push(
      admin
        .from('staff')
        .select('profile_id')
        .eq('school_id', schoolId)
        .eq('status', 'active')
        .in('role_id', roleIds)
        .then(({ data }) => {
          for (const row of data ?? []) if (row.profile_id) profileIds.add(row.profile_id);
        }),
    );
  }

  if (departmentIds.length > 0) {
    lookups.push(
      admin
        .from('staff')
        .select('profile_id')
        .eq('school_id', schoolId)
        .eq('status', 'active')
        .in('department_id', departmentIds)
        .then(({ data }) => {
          for (const row of data ?? []) if (row.profile_id) profileIds.add(row.profile_id);
        }),
    );
  }

  await Promise.all(lookups);
  return [...profileIds];
}

/** The profile behind a `staff` row, or null for an employee with no login. */
async function profileForStaff(schoolId: string, staffId: string | null): Promise<string | null> {
  if (!staffId) return null;
  const admin = createAdminClient();
  const { data } = await admin
    .from('staff')
    .select('profile_id')
    .eq('school_id', schoolId)
    .eq('id', staffId)
    .maybeSingle();
  return data?.profile_id ?? null;
}

/** WhatsApp allows plain text only this long after the parent's last message. */
const WHATSAPP_WINDOW_MS = 24 * 60 * 60 * 1000 - 5 * 60 * 1000;

/**
 * A ticket raised on WhatsApp (0665) hears its news on WhatsApp too.
 *
 * Only inside the 24 hours after the parent last wrote: past that WhatsApp
 * takes an approved template only, and a refused message helps nobody. The
 * bell and the school's alerts still reach them either way. Never for an
 * internal note: only what the portal would show the family is sent.
 */
async function tellOnWhatsapp(
  schoolId: string,
  ticketId: string,
  ticketNo: string,
  what: string,
  file?: { path: string; label: string; mime: string | null; size: number | null },
): Promise<void> {
  try {
    const admin = createAdminClient();
    const { data: ticket } = await admin
      .from('tickets')
      .select('whatsapp_number')
      .eq('school_id', schoolId)
      .eq('id', ticketId)
      .maybeSingle();
    const to = ticket?.whatsapp_number;
    if (!to) return;

    const since = new Date(Date.now() - WHATSAPP_WINDOW_MS).toISOString();
    const [{ data: recent }, { data: school }] = await Promise.all([
      admin
        .from('whatsapp_inbound')
        .select('id')
        .eq('school_id', schoolId)
        .eq('from_number', to)
        .gte('received_at', since)
        .limit(1),
      admin.from('schools').select('subdomain').eq('id', schoolId).maybeSingle(),
    ]);
    if (!recent || recent.length === 0) return;

    const text = DESK_TEXT.update(ticketNo, what, ticketLink(school?.subdomain, ticketId));
    if (!file) {
      await schoolWhatsappVoice(schoolId, to, 'helpdesk.whatsapp_update', { type: 'tickets', id: ticketId })(text);
      return;
    }
    const link = await sendLink(admin, HELPDESK_BUCKET, file.path);
    if (!link) return;
    const outcome = await sendWhatsapp(
      { schoolId, purpose: 'helpdesk.whatsapp_update', entityType: 'tickets', entityId: ticketId },
      to,
      text,
      {
        freeForm: true,
        media: { kind: whatsappMediaKind(file.mime, file.size), link, filename: file.label, label: file.label },
      },
    );
    if (outcome.status !== 'sent') console.error(`[helpdesk] WhatsApp file for ${ticketNo} not sent: ${outcome.detail}`);
  } catch (error) {
    console.error('[helpdesk] WhatsApp update threw:', error);
  }
}

/**
 * A new ticket. Straight to the assignee when one was named at creation —
 * somebody already owns it, so the queue does not need waking up — and to the
 * whole roster when nobody does.
 */
export async function notifyTicketRaised(input: {
  schoolId: string;
  ticketId: string;
  ticketNo: string;
  subject: string;
  queueId: string;
  queueName?: string | null;
  assignedTo: string | null;
  raisedByProfileId: string | null;
  /** Set only when a family raised it — the alert is gated on this. */
  studentId?: string | null;
}): Promise<void> {
  try {
    const link = `/helpdesk/${input.ticketId}`;
    const assigneeProfile = await profileForStaff(input.schoolId, input.assignedTo);

    /*
     * `if/else`, not an early `return`.
     *
     * This arm used to end in `return`, which left the function before the
     * family's acknowledgement below — so when the office logged a family's
     * phone call AND handed it to somebody in the same act (`raiseTicket`
     * passes an `assignedTo` and a `studentId` together), the agent's bell rang
     * and the family was told nothing at all. The same call with the assignee
     * left blank acknowledged them. Which box the clerk filled in is not
     * allowed to decide whether the family hears that their complaint arrived.
     */
    if (assigneeProfile) {
      if (assigneeProfile !== input.raisedByProfileId) {
        await insertNotifications(input.schoolId, [assigneeProfile], {
          title: `Ticket ${input.ticketNo} is yours`,
          body: input.subject,
          kind: 'info',
          link,
          ticketId: input.ticketId,
        });
      }
    } else {
      const audience = (await queueAudience(input.schoolId, input.queueId)).filter(
        (id) => id !== input.raisedByProfileId,
      );
      await insertNotifications(input.schoolId, audience, {
        title: `New ticket ${input.ticketNo}`,
        body: input.subject,
        kind: 'info',
        link,
        ticketId: input.ticketId,
      });
    }
  } catch (error) {
    console.error('[helpdesk] notifyTicketRaised threw:', error);
  }

  /*
   * The acknowledgement to the family, if this came from one.
   *
   * Outside the try above on purpose: it is a different failure with a different
   * consequence, and an error building the queue's bell list must not stop the
   * family being told their complaint arrived.
   */
  if (input.studentId) {
    notifyAlert('helpdesk.ticket_raised', {
      studentIds: [input.studentId],
      // Nobody on the staff side is a subject of this one — it is addressed to
      // the family. An empty array means "nobody", which is what we want; leaving
      // it out would let the rule's own staff audience in.
      staffIds: [],
      entity: { type: 'tickets', id: input.ticketId },
      link: `/parent/helpdesk/${input.ticketId}`,
      vars: {
        ticket_no: input.ticketNo,
        subject: input.subject,
        queue_name: input.queueName ?? '',
      },
    });
  }
}

/**
 * A reply. Which way it travels depends on who wrote it, and the family link is
 * a different path from the staff one — a parent tapping a bell that opens
 * `/helpdesk/<id>` is a parent bounced to a page their session cannot reach.
 */
export async function notifyTicketReply(input: {
  schoolId: string;
  ticketId: string;
  ticketNo: string;
  excerpt: string;
  queueId: string;
  assignedTo: string | null;
  raisedByProfileId: string | null;
  raisedAs: string;
  authorProfileId: string;
  /** True when the reply reopened a ticket that had been called done. */
  reopened: boolean;
  subject?: string | null;
  queueName?: string | null;
  studentId?: string | null;
  /** The `staff.id` holding it, for the reopen alert. */
  assignedStaffId?: string | null;
}): Promise<void> {
  try {
    const fromRaiser = input.authorProfileId === input.raisedByProfileId;

    if (!fromRaiser) {
      // An agent answered: tell whoever raised it, on the surface they use —
      // and on WhatsApp, when that is where they raised it.
      await tellOnWhatsapp(
        input.schoolId,
        input.ticketId,
        input.ticketNo,
        `The school replied:\n\n“${input.excerpt}”`,
      );
      if (!input.raisedByProfileId) return;
      const familyDoor = input.raisedAs === 'parent' || input.raisedAs === 'student';
      await insertNotifications(input.schoolId, [input.raisedByProfileId], {
        title: `Reply on ticket ${input.ticketNo}`,
        body: input.excerpt,
        kind: 'info',
        link: familyDoor ? `/parent/helpdesk/${input.ticketId}` : `/helpdesk/${input.ticketId}`,
        ticketId: input.ticketId,
      });

      if (familyDoor && input.studentId) {
        notifyAlert('helpdesk.ticket_replied', {
          studentIds: [input.studentId],
          staffIds: [],
          entity: { type: 'tickets', id: input.ticketId },
          link: `/parent/helpdesk/${input.ticketId}`,
          vars: { ticket_no: input.ticketNo, subject: input.subject ?? '' },
        });
      }
      return;
    }

    // The requester answered. Straight to whoever owns it; to the roster when
    // nobody does, so a reply is never made into an empty room.
    const link = `/helpdesk/${input.ticketId}`;
    const title = input.reopened
      ? `Ticket ${input.ticketNo} reopened by the requester`
      : `Reply on ticket ${input.ticketNo}`;

    const assigneeProfile = await profileForStaff(input.schoolId, input.assignedTo);
    const targets = assigneeProfile
      ? [assigneeProfile]
      : await queueAudience(input.schoolId, input.queueId);

    await insertNotifications(
      input.schoolId,
      targets.filter((id) => id !== input.authorProfileId),
      {
        title,
        body: input.excerpt,
        kind: input.reopened ? 'warning' : 'info',
        link,
        ticketId: input.ticketId,
      },
    );

    /*
     * A reopen is worth an alert; an ordinary reply from the requester is not.
     * The desk sees it in the bell and on the Open tab either way, and a school
     * that armed this would otherwise be billed for every back-and-forth.
     */
    if (input.reopened) {
      notifyAlert('helpdesk.ticket_reopened', {
        // The assignee, or nobody. An empty array is "nobody", not "everybody" —
        // an unassigned reopen reaches the queue through the bell above, and
        // resolving the staff audience in full would SMS the whole school.
        staffIds: input.assignedStaffId ? [input.assignedStaffId] : [],
        entity: { type: 'tickets', id: input.ticketId },
        link: `/helpdesk/${input.ticketId}`,
        vars: {
          ticket_no: input.ticketNo,
          subject: input.subject ?? '',
          queue_name: input.queueName ?? '',
        },
      });
    }
  } catch (error) {
    console.error('[helpdesk] notifyTicketReply threw:', error);
  }
}

/** A status change, told to whoever is waiting on the answer. */
export async function notifyTicketStatus(input: {
  schoolId: string;
  ticketId: string;
  ticketNo: string;
  statusName: string;
  note: string | null;
  raisedByProfileId: string | null;
  raisedAs: string;
  settled: boolean;
  actorProfileId: string;
  subject?: string | null;
  studentId?: string | null;
}): Promise<void> {
  try {
    if (input.raisedByProfileId !== input.actorProfileId) {
      await tellOnWhatsapp(
        input.schoolId,
        input.ticketId,
        input.ticketNo,
        `Status is now *${input.statusName}*.${input.note ? `\n\n${input.note}` : ''}`,
      );
    }
    if (!input.raisedByProfileId || input.raisedByProfileId === input.actorProfileId) return;
    const familyDoor = input.raisedAs === 'parent' || input.raisedAs === 'student';
    await insertNotifications(input.schoolId, [input.raisedByProfileId], {
      title: `Ticket ${input.ticketNo} is now ${input.statusName}`,
      body: input.note ?? '',
      kind: input.settled ? 'success' : 'info',
      link: familyDoor ? `/parent/helpdesk/${input.ticketId}` : `/helpdesk/${input.ticketId}`,
      ticketId: input.ticketId,
    });

    // Only the ENDING is alerted, not every step through the middle. A family
    // does not need an SMS for "Acknowledged" and then another for "In Progress".
    if (input.settled && familyDoor && input.studentId) {
      notifyAlert('helpdesk.ticket_resolved', {
        studentIds: [input.studentId],
        staffIds: [],
        entity: { type: 'tickets', id: input.ticketId },
        link: `/parent/helpdesk/${input.ticketId}`,
        vars: {
          ticket_no: input.ticketNo,
          subject: input.subject ?? '',
          status_name: input.statusName,
        },
      });
    }
  } catch (error) {
    console.error('[helpdesk] notifyTicketStatus threw:', error);
  }
}

/** Handed to somebody. Only the new owner hears about it. */
export async function notifyTicketAssigned(input: {
  schoolId: string;
  ticketId: string;
  ticketNo: string;
  subject: string;
  assignedTo: string;
  actorProfileId: string;
  priority?: string | null;
  queueName?: string | null;
}): Promise<void> {
  try {
    const profileId = await profileForStaff(input.schoolId, input.assignedTo);
    if (!profileId || profileId === input.actorProfileId) return;
    await insertNotifications(input.schoolId, [profileId], {
      title: `Ticket ${input.ticketNo} is yours`,
      body: input.subject,
      kind: 'info',
      link: `/helpdesk/${input.ticketId}`,
      ticketId: input.ticketId,
    });

    notifyAlert('helpdesk.ticket_assigned', {
      staffIds: [input.assignedTo],
      entity: { type: 'tickets', id: input.ticketId },
      link: `/helpdesk/${input.ticketId}`,
      vars: {
        ticket_no: input.ticketNo,
        subject: input.subject,
        priority: input.priority ?? '',
        queue_name: input.queueName ?? '',
      },
    });
  } catch (error) {
    console.error('[helpdesk] notifyTicketAssigned threw:', error);
  }
}

/**
 * Somebody was tagged on an internal note.
 *
 * The in-app bell only — deliberately no configurable alert behind it. A note is
 * internal working chatter, and a school that armed an alert for it would be
 * paying per SMS for "Anita added a note", several times a day. The bell is free
 * and lands where the work already is.
 */
export async function notifyTicketNote(input: {
  schoolId: string;
  ticketId: string;
  ticketNo: string;
  subject: string;
  excerpt: string;
  /** `staff.id` values — resolved to logins here. */
  staffIds: string[];
  actorProfileId: string;
}): Promise<void> {
  try {
    const admin = createAdminClient();
    const { data: rows } = await admin
      .from('staff')
      .select('profile_id')
      .eq('school_id', input.schoolId)
      .in('id', input.staffIds);

    const targets = (rows ?? [])
      .map((row) => row.profile_id)
      .filter((id): id is string => Boolean(id) && id !== input.actorProfileId);

    await insertNotifications(input.schoolId, targets, {
      title: `You were tagged on ${input.ticketNo}`,
      body: input.excerpt || input.subject,
      kind: 'info',
      link: `/helpdesk/${input.ticketId}`,
      ticketId: input.ticketId,
    });
  } catch (error) {
    console.error('[helpdesk] notifyTicketNote threw:', error);
  }
}

export type { TicketNotice };

/**
 * A file the school added to a ticket (not to an internal note). A ticket
 * raised on WhatsApp sends it to the parent there, inside the 24 hours
 * (0680); the portal and the app show it either way.
 */
export async function notifyTicketFile(input: {
  schoolId: string;
  ticketId: string;
  storagePath: string;
  label: string;
  mimeType: string | null;
  sizeBytes: number | null;
}): Promise<void> {
  try {
    const { data: ticket } = await createAdminClient()
      .from('tickets')
      .select('ticket_no')
      .eq('id', input.ticketId)
      .maybeSingle();
    if (!ticket) return;
    await tellOnWhatsapp(input.schoolId, input.ticketId, ticket.ticket_no, `The school shared a file: ${input.label}`, {
      path: input.storagePath,
      label: input.label,
      mime: input.mimeType,
      size: input.sizeBytes,
    });
  } catch (error) {
    console.error('[helpdesk] notifyTicketFile threw:', error);
  }
}
