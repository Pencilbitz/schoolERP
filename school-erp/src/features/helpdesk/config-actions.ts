'use server';

import { revalidatePath } from 'next/cache';

import { fail, failed, invalid, ok, refusal, type ActionResult } from '@/lib/actions/result';
import { recordAudit } from '@/lib/audit';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type { TicketPriority } from '@/types/database';
import {
  addQueueMembersSchema,
  idOrNull,
  saveCategorySchema,
  saveQueueSchema,
  saveSlaSchema,
  slugify,
  saveStatusSchema,
  textOrNull,
} from '@/features/helpdesk/schema';

/**
 * Configuring the desk: the queues, their rosters, their service targets and the
 * lifecycle every ticket in the school moves through.
 *
 * ── Why every one of these asks for `approve` ───────────────────────────────
 * Because none of them is about a ticket. Renaming a status changes what every
 * ticket in the school MEANS; retargeting an SLA changes which of them are late;
 * taking a seat off a roster decides who can answer at all. That is the desk
 * manager's authority, and `helpdesk:approve` is the grant this module gives it
 * to — the same one that grants oversight of every ticket.
 *
 * `edit` is deliberately not enough. A clerk who may answer tickets should not be
 * able to switch the queue they answer in off, and the RLS policies on all five
 * configuration tables agree with these checks exactly.
 */

const CONFIG_PATHS = ['/settings/helpdesk', '/helpdesk'];

function revalidateConfig(queueId?: string | null) {
  for (const path of CONFIG_PATHS) revalidatePath(path);
  if (queueId) revalidatePath(`/settings/helpdesk/${queueId}`);
  // A family's queue picker reads the same rows.
  revalidatePath('/parent/helpdesk');
}

/* -------------------------------------------------------------------------- */
/* Queues                                                                     */
/* -------------------------------------------------------------------------- */

type DeskClient = Awaited<ReturnType<typeof createClient>>;

/**
 * A queue code nothing in this school is using yet.
 *
 * Reads the codes already taken and counts up from the slugified name. One read
 * rather than a probe per attempt: a school with "Transport", "Transport 2" and
 * "Transport (old)" would otherwise be three round trips deep before finding a
 * gap, and the whole point of deriving this is that nobody notices it happening.
 */
async function freeQueueCode(
  supabase: DeskClient,
  schoolId: string,
  name: string,
): Promise<string> {
  const base = slugify(name) || 'queue';

  const { data: taken } = await supabase
    .from('ticket_queues')
    .select('code')
    .eq('school_id', schoolId);

  const used = new Set((taken ?? []).map((row) => row.code));
  if (!used.has(base)) return base;

  for (let n = 2; n < 100; n += 1) {
    // `slice` keeps it inside the column's 40, which matters for a long name
    // like "Facilities, Maintenance and Grounds".
    const candidate = `${base.slice(0, 36)}_${n}`;
    if (!used.has(candidate)) return candidate;
  }

  // A hundred queues sharing one name is not a case worth a nicer answer than a
  // code that is certainly free.
  return `${base.slice(0, 30)}_${Date.now().toString(36).slice(-6)}`;
}


/** What one grantee may do on a queue. Mirrors the three `can_*` columns. */
interface SeatGrants {
  can_create: boolean;
  can_respond: boolean;
  can_manage: boolean;
}

/**
 * Bring a queue's department and person seats in line with the form's two lists.
 *
 * ── The form is authoritative for the grantees it names, and only those ────
 * Role seats are never touched: this form does not offer them, and silently
 * revoking one because somebody renamed a queue is the kind of surprise nothing
 * reports. A department or a person the form does NOT list loses its seat, which
 * is what deselecting has to mean — but it is the one destructive thing here, so
 * it is confined to the two kinds the form actually shows.
 *
 * ── Raise and resolve are one row, not two ─────────────────────────────────
 * `ticket_queue_members` is unique per (queue, grantee), so somebody in both
 * lists is one seat with the union of the grants — not two inserts, which would
 * fail on the index and take the whole save with them.
 */
async function syncQueueSeats(
  supabase: DeskClient,
  schoolId: string,
  queueId: string,
  wanted: {
    createDepartmentIds: string[];
    createStaffIds: string[];
    resolveDepartmentIds: string[];
    resolveStaffIds: string[];
  },
): Promise<{ error: unknown; message: string } | null> {
  /*
   * One entry per grantee, merged.
   *
   * Resolve is applied after create so that being in both lists resolves to the
   * stronger of the two rather than to whichever was read last.
   */
  const seats = new Map<string, { department_id: string | null; staff_id: string | null } & SeatGrants>();

  const put = (
    kind: 'department' | 'staff',
    id: string,
    grants: SeatGrants,
  ) => {
    const key = `${kind}:${id}`;
    const held = seats.get(key);
    seats.set(key, {
      department_id: kind === 'department' ? id : null,
      staff_id: kind === 'staff' ? id : null,
      can_create: (held?.can_create ?? false) || grants.can_create,
      can_respond: (held?.can_respond ?? false) || grants.can_respond,
      can_manage: (held?.can_manage ?? false) || grants.can_manage,
    });
  };

  const raiseOnly: SeatGrants = { can_create: true, can_respond: false, can_manage: false };
  // Resolving includes raising — somebody who runs a queue can open a ticket in
  // it, and a school made to tick them into both lists would eventually tick
  // them into one.
  const runIt: SeatGrants = { can_create: true, can_respond: true, can_manage: true };

  for (const id of new Set(wanted.createDepartmentIds.filter(Boolean))) put('department', id, raiseOnly);
  for (const id of new Set(wanted.createStaffIds.filter(Boolean))) put('staff', id, raiseOnly);
  for (const id of new Set(wanted.resolveDepartmentIds.filter(Boolean))) put('department', id, runIt);
  for (const id of new Set(wanted.resolveStaffIds.filter(Boolean))) put('staff', id, runIt);

  const { data: existing, error: readError } = await supabase
    .from('ticket_queue_members')
    .select('id, department_id, staff_id, can_create, can_respond, can_manage')
    .eq('queue_id', queueId);

  if (readError) {
    return { error: readError, message: 'The queue was saved, but its roster could not be read.' };
  }

  const keyOf = (seat: { department_id: string | null; staff_id: string | null }) =>
    seat.department_id ? `department:${seat.department_id}` : seat.staff_id ? `staff:${seat.staff_id}` : null;

  // Deselected: remove. Role seats have no key here, so they are skipped.
  const dropped = (existing ?? [])
    .filter((seat) => {
      const key = keyOf(seat);
      return key !== null && !seats.has(key);
    })
    .map((seat) => seat.id);

  if (dropped.length > 0) {
    const { error } = await supabase.from('ticket_queue_members').delete().in('id', dropped);
    if (error) {
      return { error, message: 'The queue was saved, but some seats could not be removed.' };
    }
  }

  // Still there, but the grants may have moved between the two lists.
  for (const seat of existing ?? []) {
    const key = keyOf(seat);
    if (!key) continue;
    const want = seats.get(key);
    if (!want) continue;
    seats.delete(key);

    if (
      seat.can_create === want.can_create &&
      seat.can_respond === want.can_respond &&
      seat.can_manage === want.can_manage
    ) {
      continue;
    }

    const { error } = await supabase
      .from('ticket_queue_members')
      .update({
        can_create: want.can_create,
        can_respond: want.can_respond,
        can_manage: want.can_manage,
      })
      .eq('id', seat.id);
    if (error) {
      return { error, message: 'The queue was saved, but a seat could not be changed.' };
    }
  }

  // Whatever is left in the map is new.
  const additions = [...seats.values()];
  if (additions.length > 0) {
    const { error } = await supabase.from('ticket_queue_members').insert(
      additions.map((seat) => ({ school_id: schoolId, queue_id: queueId, ...seat })),
    );
    if (error) {
      return { error, message: 'The queue was saved, but its roster could not be set.' };
    }
  }

  return null;
}

export async function saveTicketQueue(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = saveQueueSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  /*
   * A queue that accepts nothing is a row with no purpose, and the desk would
   * list it in two pickers that both refuse it. Caught here rather than by a
   * CHECK constraint because the message can say what to do about it.
   */
  if (!values.open_to_staff && !values.open_to_parents) {
    return fail(
      'A queue has to accept somebody. Switch on the staff desk, families, or both — ' +
        'or switch the queue off instead.',
      { open_to_staff: ['Choose at least one audience'] },
    );
  }

  try {
    const session = await requirePage('helpdesk', 'approve');
    const supabase = await createClient();
    const id = idOrNull(values.id);

    /*
     * The code, derived when nobody supplied one.
     *
     * `ticket_queues_code_per_school` is a unique index, so a second "Transport"
     * would fail the insert with a 23505 naming a column the form no longer
     * shows — a refusal the reader could not act on. The free one is found here
     * instead: transport, transport_2, transport_3…
     *
     * Only on CREATE. An existing queue keeps the code it has, whatever the name
     * becomes, because the code is what a school's own reporting joins on.
     */
    const row = {
      school_id: session.schoolId,
      name: values.name.trim(),
      description: textOrNull(values.description),
      default_priority: values.default_priority,
      open_to_staff: values.open_to_staff,
      open_to_parents: values.open_to_parents,
      sort_order: values.sort_order,
      is_active: values.is_active,
    };

    /*
     * The code appears on the INSERT branch only, and that is the whole shape of
     * the rule: a new queue is given one, an existing queue keeps the one it has
     * whatever its name becomes. Written as two calls rather than one row with an
     * optional field, because `ticket_queues.code` is NOT NULL and a type that
     * says "sometimes" would be lying about the insert.
     */
    const { data, error } = id
      ? await supabase.from('ticket_queues').update(row).eq('id', id).select('id').maybeSingle()
      : await supabase
          .from('ticket_queues')
          .insert({
            ...row,
            code:
              textOrNull(values.code) ??
              (await freeQueueCode(supabase, session.schoolId, values.name)),
          })
          .select('id')
          .maybeSingle();

    if (error) {
      return refusal(
        error,
        error.code === '23505'
          ? `Another queue in this school is already called “${row.name}”.`
          : 'Could not save the queue.',
        { action: 'saveTicketQueue', table: 'ticket_queues' },
      );
    }
    if (!data) return fail('Nothing was saved — you may not configure this school’s desk.');

    // The two rosters — who may raise, and who may resolve. See `syncQueueSeats`.
    const seatProblem = await syncQueueSeats(supabase, session.schoolId, data.id, {
      createDepartmentIds: values.create_department_ids ?? [],
      createStaffIds: values.create_staff_ids ?? [],
      resolveDepartmentIds: values.resolve_department_ids ?? [],
      resolveStaffIds: values.resolve_staff_ids ?? [],
    });
    if (seatProblem) {
      return refusal(seatProblem.error, seatProblem.message, {
        action: 'saveTicketQueue',
        table: 'ticket_queue_members',
      });
    }

    /*
     * The classes, by name. Same replace-wholesale shape, and there is nothing
     * else in this table to preserve.
     *
     * Names are de-duplicated case-insensitively before the write, because the
     * unique index is on `lower(class_name)` and sending both "Grade 10" and
     * "grade 10" would fail the whole insert on a 23505 the reader cannot act on.
     */
    const seen = new Set<string>();
    const classNames: string[] = [];
    for (const name of values.class_names ?? []) {
      const trimmed = name.trim();
      const key = trimmed.toLowerCase();
      if (!trimmed || seen.has(key)) continue;
      seen.add(key);
      classNames.push(trimmed);
    }

    const { error: clearClasses } = await supabase
      .from('ticket_queue_classes')
      .delete()
      .eq('queue_id', data.id);
    if (clearClasses) {
      return refusal(clearClasses, 'The queue was saved, but its classes could not be changed.', {
        action: 'saveTicketQueue',
        table: 'ticket_queue_classes',
      });
    }

    if (classNames.length > 0) {
      const { error: classError } = await supabase.from('ticket_queue_classes').insert(
        classNames.map((className) => ({
          school_id: session.schoolId,
          queue_id: data.id,
          class_name: className,
        })),
      );
      if (classError) {
        return refusal(classError, 'The queue was saved, but its classes could not be set.', {
          action: 'saveTicketQueue',
          table: 'ticket_queue_classes',
        });
      }
    }

    await recordAudit({
      action: id ? 'update' : 'create',
      entityType: 'ticket_queues',
      entityId: data.id,
      entityLabel: row.name,
      after: {
        ...row,
        raise: [...(values.create_department_ids ?? []), ...(values.create_staff_ids ?? [])],
        resolve: [...(values.resolve_department_ids ?? []), ...(values.resolve_staff_ids ?? [])],
        class_names: classNames,
      },
      summary: `Help desk queue “${row.name}” ${id ? 'updated' : 'created'}`,
    });

    revalidateConfig(data.id);
    return ok({ id: data.id });
  } catch (error) {
    return failed(error, { action: 'saveTicketQueue' });
  }
}

/**
 * Switching a queue off rather than deleting it.
 *
 * `tickets.queue_id` is `on delete restrict`, so a queue that has ever been used
 * cannot be deleted at all — and that is the right answer, because deleting it
 * would orphan every ticket ever raised in it. This is the button the screen
 * offers instead; an inactive queue disappears from both pickers and keeps its
 * history.
 */
export async function setTicketQueueActive(
  id: string,
  isActive: boolean,
): Promise<ActionResult<null>> {
  try {
    await requirePage('helpdesk', 'approve');
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('ticket_queues')
      .update({ is_active: isActive })
      .eq('id', id)
      .select('id, name')
      .maybeSingle();

    if (error) {
      return refusal(error, 'Could not change the queue.', {
        action: 'setTicketQueueActive',
        table: 'ticket_queues',
      });
    }
    if (!data) return fail('That queue no longer exists.');

    await recordAudit({
      action: 'update',
      entityType: 'ticket_queues',
      entityId: id,
      entityLabel: data.name,
      after: { is_active: isActive },
      summary: `Help desk queue “${data.name}” ${isActive ? 'switched on' : 'switched off'}`,
    });

    revalidateConfig(id);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'setTicketQueueActive' });
  }
}

/* -------------------------------------------------------------------------- */
/* Categories                                                                 */
/* -------------------------------------------------------------------------- */

export async function saveTicketCategory(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = saveCategorySchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    const session = await requirePage('helpdesk', 'approve');
    const supabase = await createClient();
    const id = idOrNull(values.id);

    const row = {
      school_id: session.schoolId,
      queue_id: values.queue_id,
      name: values.name.trim(),
      sort_order: values.sort_order,
      is_active: values.is_active,
    };

    const { data, error } = id
      ? await supabase.from('ticket_categories').update(row).eq('id', id).select('id').maybeSingle()
      : await supabase.from('ticket_categories').insert(row).select('id').maybeSingle();

    if (error) {
      return refusal(
        error,
        error.code === '23505'
          ? `This queue already has a category called “${row.name}”.`
          : 'Could not save the category.',
        { action: 'saveTicketCategory', table: 'ticket_categories' },
      );
    }
    if (!data) return fail('Nothing was saved — you may not configure this school’s desk.');

    revalidateConfig(values.queue_id);
    return ok({ id: data.id });
  } catch (error) {
    return failed(error, { action: 'saveTicketCategory' });
  }
}

/**
 * Deleting a category, which is safe in a way deleting a queue is not:
 * `tickets.category_id` is `on delete set null`, so a ticket labelled with it
 * simply loses the label and keeps everything else.
 */
export async function deleteTicketCategory(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('helpdesk', 'approve');
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('ticket_categories')
      .delete()
      .eq('id', id)
      .select('id, queue_id')
      .maybeSingle();

    if (error) {
      return refusal(error, 'Could not remove the category.', {
        action: 'deleteTicketCategory',
        table: 'ticket_categories',
      });
    }
    if (!data) return fail('That category no longer exists.');

    revalidateConfig(data.queue_id);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'deleteTicketCategory' });
  }
}

/* -------------------------------------------------------------------------- */
/* The roster                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Add one or more departments, roles or people to a queue, with the same grants.
 *
 * ── Already there? Their grants are WIDENED, never narrowed ────────────────
 * `ticket_queue_members` is unique per (queue, grantee), so adding somebody who
 * is already on the queue has to update rather than insert. It unions the grants
 * instead of replacing them: this form is called "Add somebody", and an add that
 * quietly took an authority away would be the opposite of what it says. Removing
 * is the row's own button.
 */
export async function addQueueMembers(
  input: unknown,
): Promise<ActionResult<{ added: number; widened: number }>> {
  const parsed = addQueueMembersSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    const session = await requirePage('helpdesk', 'approve');
    const supabase = await createClient();

    const wanted: { department_id: string | null; role_id: string | null; staff_id: string | null }[] = [
      ...new Set(values.department_ids),
    ].map((id) => ({ department_id: id, role_id: null, staff_id: null }));
    for (const id of new Set(values.role_ids)) {
      wanted.push({ department_id: null, role_id: id, staff_id: null });
    }
    for (const id of new Set(values.staff_ids)) {
      wanted.push({ department_id: null, role_id: null, staff_id: id });
    }

    const { data: existing, error: readError } = await supabase
      .from('ticket_queue_members')
      .select('id, department_id, role_id, staff_id, can_create, can_respond, can_manage')
      .eq('queue_id', values.queue_id);
    if (readError) {
      return refusal(readError, 'Could not read this queue’s list.', {
        action: 'addQueueMembers',
        table: 'ticket_queue_members',
      });
    }

    const keyOf = (row: { department_id: string | null; role_id: string | null; staff_id: string | null }) =>
      row.department_id
        ? `department:${row.department_id}`
        : row.role_id
          ? `role:${row.role_id}`
          : row.staff_id
            ? `staff:${row.staff_id}`
            : '';
    const held = new Map((existing ?? []).map((row) => [keyOf(row), row]));

    const fresh = wanted.filter((row) => !held.has(keyOf(row)));
    let widened = 0;

    for (const row of wanted) {
      const already = held.get(keyOf(row));
      if (!already) continue;

      const next = {
        can_create: already.can_create || values.can_create,
        can_respond: already.can_respond || values.can_respond,
        can_manage: already.can_manage || values.can_manage,
      };
      if (
        next.can_create === already.can_create &&
        next.can_respond === already.can_respond &&
        next.can_manage === already.can_manage
      ) {
        continue;
      }

      const { error } = await supabase
        .from('ticket_queue_members')
        .update(next)
        .eq('id', already.id);
      if (error) {
        return refusal(error, 'Could not change what somebody already on this queue may do.', {
          action: 'addQueueMembers',
          table: 'ticket_queue_members',
        });
      }
      widened += 1;
    }

    if (fresh.length > 0) {
      const { error } = await supabase.from('ticket_queue_members').insert(
        fresh.map((row) => ({
          school_id: session.schoolId,
          queue_id: values.queue_id,
          ...row,
          can_create: values.can_create,
          can_respond: values.can_respond,
          can_manage: values.can_manage,
        })),
      );
      if (error) {
        return refusal(
          error,
          error.code === '23505'
            ? 'Somebody in that list is already on this queue. Try again — the list has moved on.'
            : 'Could not add them to this queue.',
          { action: 'addQueueMembers', table: 'ticket_queue_members' },
        );
      }
    }

    await recordAudit({
      action: 'update',
      entityType: 'ticket_queue_members',
      entityId: values.queue_id,
      after: {
        departments: values.department_ids,
        roles: values.role_ids,
        staff: values.staff_ids,
        grants: {
          can_create: values.can_create,
          can_respond: values.can_respond,
          can_manage: values.can_manage,
        },
      },
      summary: `${fresh.length + widened} added to a help desk queue`,
    });

    revalidateConfig(values.queue_id);
    return ok({ added: fresh.length, widened });
  } catch (error) {
    return failed(error, { action: 'addQueueMembers' });
  }
}

/**
 * Taking somebody off a queue.
 *
 * Worth knowing what happens when the LAST seat goes: the queue becomes
 * unrostered, and an unrostered queue falls back to "whoever holds
 * `helpdesk:edit`". So removing every seat widens access rather than closing it.
 * The screen says so beside this button.
 */
export async function deleteQueueMember(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('helpdesk', 'approve');
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('ticket_queue_members')
      .delete()
      .eq('id', id)
      .select('id, queue_id')
      .maybeSingle();

    if (error) {
      return refusal(error, 'Could not remove the seat.', {
        action: 'deleteQueueMember',
        table: 'ticket_queue_members',
      });
    }
    if (!data) return fail('That seat no longer exists.');

    await recordAudit({
      action: 'delete',
      entityType: 'ticket_queue_members',
      entityId: id,
      summary: 'Help desk queue seat removed',
    });

    revalidateConfig(data.queue_id);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'deleteQueueMember' });
  }
}

/* -------------------------------------------------------------------------- */
/* Service targets                                                            */
/* -------------------------------------------------------------------------- */

/**
 * One queue/priority target, saved or replaced.
 *
 * `upsert` on the unique pair rather than a save/edit split: there is exactly one
 * possible row per combination, so "does it already exist" is a question the
 * database can answer better than the form can.
 */
export async function saveTicketSla(input: unknown): Promise<ActionResult<null>> {
  const parsed = saveSlaSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  if (values.resolution_minutes < values.response_minutes) {
    return fail('The time to finish cannot be shorter than the time to answer.', {
      resolution_minutes: ['Must be at least the response time'],
    });
  }

  try {
    const session = await requirePage('helpdesk', 'approve');
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('ticket_sla_policies')
      .upsert(
        {
          school_id: session.schoolId,
          queue_id: values.queue_id,
          priority: values.priority,
          response_minutes: values.response_minutes,
          resolution_minutes: values.resolution_minutes,
        },
        { onConflict: 'queue_id,priority' },
      )
      .select('id')
      .maybeSingle();

    if (error) {
      return refusal(error, 'Could not save the target.', {
        action: 'saveTicketSla',
        table: 'ticket_sla_policies',
      });
    }
    if (!data) return fail('Nothing was saved — you may not configure this school’s desk.');

    revalidateConfig(values.queue_id);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'saveTicketSla' });
  }
}

/**
 * Removing a target, which means "we promise nothing here".
 *
 * That is a real answer and not a gap: a ticket with no target is skipped by
 * every overdue count rather than being treated as met or as breached. Existing
 * tickets keep the due dates they were given — the trigger only recomputes them
 * when the queue or the priority changes.
 */
export async function deleteTicketSla(
  queueId: string,
  priority: TicketPriority,
): Promise<ActionResult<null>> {
  try {
    await requirePage('helpdesk', 'approve');
    const supabase = await createClient();

    const { error } = await supabase
      .from('ticket_sla_policies')
      .delete()
      .eq('queue_id', queueId)
      .eq('priority', priority);

    if (error) {
      return refusal(error, 'Could not remove the target.', {
        action: 'deleteTicketSla',
        table: 'ticket_sla_policies',
      });
    }

    revalidateConfig(queueId);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'deleteTicketSla' });
  }
}

/* -------------------------------------------------------------------------- */
/* Statuses                                                                   */
/* -------------------------------------------------------------------------- */

export async function saveTicketStatus(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = saveStatusSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    const session = await requirePage('helpdesk', 'approve');
    const supabase = await createClient();
    const id = idOrNull(values.id);

    /*
     * A terminal status is pinned to 100% by the trigger, so a floor of anything
     * else is a number that can never be true. Corrected rather than refused —
     * the person was configuring the end of the line, and arguing with them about
     * a field that has only one possible value is not help.
     */
    const progressFloor = values.is_terminal ? 100 : values.progress_floor;

    const row = {
      school_id: session.schoolId,
      slug: values.slug.trim(),
      name: values.name.trim(),
      color: textOrNull(values.color),
      is_default: values.is_default,
      is_terminal: values.is_terminal,
      progress_floor: progressFloor,
      sort_order: values.sort_order,
      is_active: values.is_active,
    };

    /*
     * Exactly one default per school is a unique index, and an index cannot be
     * satisfied by two statements in either order — setting the new default first
     * collides, and clearing the old one first leaves a window with none. So the
     * old default is cleared in the same transaction-shaped pair, old first,
     * because a school with no default still raises tickets (the trigger falls
     * back to the first active status) whereas a collision refuses the save.
     */
    if (row.is_default) {
      const { error: clearError } = await supabase
        .from('ticket_statuses')
        .update({ is_default: false })
        .eq('is_default', true)
        .neq('id', id ?? '00000000-0000-0000-0000-000000000000');
      if (clearError) {
        return refusal(clearError, 'Could not move the default status.', {
          action: 'saveTicketStatus',
          table: 'ticket_statuses',
        });
      }
    }

    const { data, error } = id
      ? await supabase.from('ticket_statuses').update(row).eq('id', id).select('id').maybeSingle()
      : await supabase.from('ticket_statuses').insert(row).select('id').maybeSingle();

    if (error) {
      return refusal(
        error,
        error.code === '23505'
          ? `This school already has a status using the name or code “${row.name}”.`
          : 'Could not save the status.',
        { action: 'saveTicketStatus', table: 'ticket_statuses' },
      );
    }
    if (!data) return fail('Nothing was saved — you may not configure this school’s desk.');

    await recordAudit({
      action: id ? 'update' : 'create',
      entityType: 'ticket_statuses',
      entityId: data.id,
      entityLabel: row.name,
      after: row,
      summary: `Help desk status “${row.name}” ${id ? 'updated' : 'created'}`,
    });

    revalidateConfig();
    return ok({ id: data.id });
  } catch (error) {
    return failed(error, { action: 'saveTicketStatus' });
  }
}

/**
 * Deleting a status.
 *
 * `tickets.status` is a SLUG and not a foreign key, so this does not cascade and
 * cannot orphan anything — a ticket sitting in the deleted status keeps reading
 * as a tidied-up version of the slug, which is exactly what that decision in 0547
 * was for. But it is still a one-way door for the tickets in it, so a status
 * that is currently in use is switched off instead and the screen says why.
 */
export async function deleteTicketStatus(id: string): Promise<ActionResult<{ deleted: boolean }>> {
  try {
    await requirePage('helpdesk', 'approve');
    const supabase = await createClient();

    const { data: status } = await supabase
      .from('ticket_statuses')
      .select('id, slug, name, is_default')
      .eq('id', id)
      .maybeSingle();
    if (!status) return fail('That status no longer exists.');

    if (status.is_default) {
      return fail(
        'This is the status new tickets are raised in. Make another status the default first.',
      );
    }

    const { count } = await supabase
      .from('tickets')
      .select('id', { count: 'exact', head: true })
      .eq('status', status.slug);

    if ((count ?? 0) > 0) {
      const { error: offError } = await supabase
        .from('ticket_statuses')
        .update({ is_active: false })
        .eq('id', id);
      if (offError) {
        return refusal(offError, 'Could not switch the status off.', {
          action: 'deleteTicketStatus',
          table: 'ticket_statuses',
        });
      }
      revalidateConfig();
      return ok({ deleted: false });
    }

    const { error } = await supabase.from('ticket_statuses').delete().eq('id', id);
    if (error) {
      return refusal(error, 'Could not remove the status.', {
        action: 'deleteTicketStatus',
        table: 'ticket_statuses',
      });
    }

    await recordAudit({
      action: 'delete',
      entityType: 'ticket_statuses',
      entityId: id,
      entityLabel: status.name,
      summary: `Help desk status “${status.name}” removed`,
    });

    revalidateConfig();
    return ok({ deleted: true });
  } catch (error) {
    return failed(error, { action: 'deleteTicketStatus' });
  }
}
