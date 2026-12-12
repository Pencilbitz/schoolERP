import 'server-only';

import { createClient } from '@/lib/supabase/server';
import { getTicketStatuses } from '@/features/helpdesk/queries';
import { openStatusSlugs, type TicketStatusOption } from '@/features/helpdesk/vocabulary';
import type { TicketPriority, TicketRaisedAs } from '@/types/database';

/**
 * What the desk looks like right now — the management half of the module.
 *
 * ── Why this is one read and not nine ──────────────────────────────────────
 * Every figure below is derived from the same slice of `tickets`: the status, the
 * priority, the queue, the department, the assignee, the two due dates and the
 * three timestamps. Nine `count: 'exact', head: true` calls would be nine round
 * trips to produce numbers that all come off the same rows, and the dashboard
 * would be the slowest screen in the module.
 *
 * So it reads the columns once — capped, and the cap is REPORTED rather than
 * silent, because a board that quietly stops counting at 5,000 reads as a school
 * with 5,000 tickets.
 *
 * ── What RLS does to these numbers, and why that is right ──────────────────
 * The read runs on the caller's own client, so `can_see_ticket()` decides what is
 * counted. A desk manager (`helpdesk:approve`) sees the school. Somebody with a
 * seat on two queues sees those two queues. That is not a limitation of the
 * dashboard — it is the dashboard answering "how is MY desk doing" for whoever
 * asked, which is the only honest answer a per-queue permission model can give.
 */

const SCAN_CAP = 5000;

export interface NamedCount {
  id: string;
  name: string;
  count: number;
  /** How many of them are past their resolution target. */
  overdue: number;
}

export interface DeskSummary {
  /** Every ticket the caller can see, within the cap. */
  total: number;
  open: number;
  unassigned: number;
  overdue: number;
  /** Open, and no reply from the desk yet. The queue's real backlog. */
  awaitingFirstReply: number;
  responseTargetMissed: number;
  settledThisMonth: number;
  reopened: number;
  byStatus: Record<string, number>;
  byPriority: Record<TicketPriority, number>;
  byRaisedAs: Record<TicketRaisedAs, number>;
  byQueue: NamedCount[];
  byDepartment: NamedCount[];
  byAgent: NamedCount[];
  /** Median hours from raised to first reply, over tickets that got one. */
  medianFirstReplyHours: number | null;
  /** Median hours from raised to resolved, over tickets that were. */
  medianResolutionHours: number | null;
  statuses: TicketStatusOption[];
  /** True when the scan hit its ceiling, so the screen can say so. */
  truncated: boolean;
}

interface ScanRow {
  id: string;
  status: string;
  priority: TicketPriority;
  raised_as: TicketRaisedAs;
  queue_id: string;
  department_id: string | null;
  assigned_to: string | null;
  created_at: string;
  first_responded_at: string | null;
  resolved_at: string | null;
  response_due_at: string | null;
  resolution_due_at: string | null;
  reopened_count: number;
}

/** The middle value, or null for an empty set. Medians, not means: one ticket
 *  that sat open over the summer holiday would drag an average into fiction. */
function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function hoursBetween(from: string, to: string): number {
  return (new Date(to).getTime() - new Date(from).getTime()) / 3600000;
}

function bump(map: Map<string, NamedCount>, id: string, name: string, overdue: boolean) {
  const existing = map.get(id);
  map.set(id, {
    id,
    name,
    count: (existing?.count ?? 0) + 1,
    overdue: (existing?.overdue ?? 0) + (overdue ? 1 : 0),
  });
}

export async function getDeskSummary(): Promise<DeskSummary> {
  const supabase = await createClient();
  const statuses = await getTicketStatuses(true);
  const open = new Set(openStatusSlugs(statuses));

  const [{ data: rows }, { data: queues }, { data: departments }, { data: staff }] =
    await Promise.all([
      supabase
        .from('tickets')
        .select(
          'id, status, priority, raised_as, queue_id, department_id, assigned_to, created_at, first_responded_at, resolved_at, response_due_at, resolution_due_at, reopened_count',
        )
        .order('created_at', { ascending: false })
        .limit(SCAN_CAP),
      // The names, separately. Embedding them on 5,000 rows repeats each queue's
      // name a thousand times over the wire to build a list of seven.
      supabase.from('ticket_queues').select('id, name'),
      supabase.from('departments').select('id, name'),
      supabase.from('staff').select('id, first_name, last_name'),
    ]);

  const scan = (rows as unknown as ScanRow[] | null) ?? [];
  const queueName = new Map((queues ?? []).map((q) => [q.id, q.name]));
  const departmentName = new Map((departments ?? []).map((d) => [d.id, d.name]));
  const staffName = new Map(
    (staff ?? []).map((s) => [s.id, [s.first_name, s.last_name].filter(Boolean).join(' ')]),
  );

  const now = Date.now();
  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);

  const byStatus: Record<string, number> = {};
  const byPriority: Record<TicketPriority, number> = { low: 0, medium: 0, high: 0, urgent: 0 };
  const byRaisedAs: Record<TicketRaisedAs, number> = { staff: 0, parent: 0, student: 0, office: 0 };
  const byQueue = new Map<string, NamedCount>();
  const byDepartment = new Map<string, NamedCount>();
  const byAgent = new Map<string, NamedCount>();

  const firstReplyHours: number[] = [];
  const resolutionHours: number[] = [];

  let openCount = 0;
  let unassigned = 0;
  let overdue = 0;
  let awaitingFirstReply = 0;
  let responseTargetMissed = 0;
  let settledThisMonth = 0;
  let reopened = 0;

  for (const row of scan) {
    byStatus[row.status] = (byStatus[row.status] ?? 0) + 1;
    byPriority[row.priority] = (byPriority[row.priority] ?? 0) + 1;
    byRaisedAs[row.raised_as] = (byRaisedAs[row.raised_as] ?? 0) + 1;
    if (row.reopened_count > 0) reopened += 1;

    const isOpen = open.has(row.status);
    /*
     * A ticket is only OVERDUE while it is still somebody's problem. A resolved
     * ticket that was late is history — it belongs in the median below, not in a
     * red number on today's board, or the figure never comes down and the board
     * stops being read.
     */
    const isOverdue =
      isOpen && Boolean(row.resolution_due_at) && new Date(row.resolution_due_at!).getTime() < now;

    if (isOpen) {
      openCount += 1;
      if (!row.assigned_to) unassigned += 1;
      if (!row.first_responded_at) {
        awaitingFirstReply += 1;
        if (row.response_due_at && new Date(row.response_due_at).getTime() < now) {
          responseTargetMissed += 1;
        }
      }
    }
    if (isOverdue) overdue += 1;

    if (row.resolved_at && new Date(row.resolved_at).getTime() >= monthStart.getTime()) {
      settledThisMonth += 1;
    }

    if (row.first_responded_at) {
      firstReplyHours.push(hoursBetween(row.created_at, row.first_responded_at));
    }
    if (row.resolved_at) {
      resolutionHours.push(hoursBetween(row.created_at, row.resolved_at));
    }

    // The three cuts are of OPEN tickets only: "which queue is behind" is a
    // question about work outstanding, and a closed ticket is not outstanding.
    if (isOpen) {
      bump(byQueue, row.queue_id, queueName.get(row.queue_id) ?? 'Unknown queue', isOverdue);
      bump(
        byDepartment,
        row.department_id ?? 'none',
        row.department_id
          ? (departmentName.get(row.department_id) ?? 'Unknown department')
          : 'No department yet',
        isOverdue,
      );
      if (row.assigned_to) {
        bump(byAgent, row.assigned_to, staffName.get(row.assigned_to) ?? 'Unknown', isOverdue);
      }
    }
  }

  const busiestFirst = (map: Map<string, NamedCount>) =>
    [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  return {
    total: scan.length,
    open: openCount,
    unassigned,
    overdue,
    awaitingFirstReply,
    responseTargetMissed,
    settledThisMonth,
    reopened,
    byStatus,
    byPriority,
    byRaisedAs,
    byQueue: busiestFirst(byQueue),
    byDepartment: busiestFirst(byDepartment),
    byAgent: busiestFirst(byAgent),
    medianFirstReplyHours: median(firstReplyHours),
    medianResolutionHours: median(resolutionHours),
    statuses: statuses.filter((s) => s.isActive),
    truncated: scan.length >= SCAN_CAP,
  };
}

/* -------------------------------------------------------------------------- */
/* The configuration screen's reads                                           */
/* -------------------------------------------------------------------------- */

export interface QueueAdminRow {
  id: string;
  code: string;
  name: string;
  description: string | null;
  defaultPriority: TicketPriority;
  openToStaff: boolean;
  openToParents: boolean;
  /**
   * The roster, split the way the form asks about it: who may RAISE, and who may
   * resolve and assign. A grantee holding both appears in `resolve` only — it is
   * the stronger of the two and includes raising.
   */
  raise: { id: string; name: string; kind: 'department' | 'staff' }[];
  resolve: { id: string; name: string; kind: 'department' | 'staff' }[];
  /** The classes it serves, by name. Empty means every class. */
  classNames: string[];
  sortOrder: number;
  isActive: boolean;
  categoryCount: number;
  seatCount: number;
  /** How many targets are set, out of the four priorities. */
  slaCount: number;
  openTickets: number;
}

/**
 * Every queue with the three counts the list needs.
 *
 * Four reads and a fold rather than four correlated sub-selects, because
 * PostgREST cannot express "count the children" without embedding them — and
 * embedding every ticket to count them is the shape this avoids.
 */
export async function getQueuesAdmin(): Promise<QueueAdminRow[]> {
  const supabase = await createClient();
  const statuses = await getTicketStatuses(true);
  const open = openStatusSlugs(statuses);

  const [
    { data: queues },
    { data: categories },
    { data: seats },
    { data: slas },
    { data: tickets },
    { data: departments },
    { data: queueClasses },
  ] = await Promise.all([
    supabase.from('ticket_queues').select('*').order('sort_order'),
    supabase.from('ticket_categories').select('id, queue_id'),
    supabase
      .from('ticket_queue_members')
      .select('id, queue_id, department_id, staff_id, can_create, can_respond, can_manage'),
    supabase.from('ticket_sla_policies').select('id, queue_id'),
    open.length > 0
      ? supabase.from('tickets').select('id, queue_id').in('status', open).limit(SCAN_CAP)
      : Promise.resolve({ data: [] as { id: string; queue_id: string }[] }),
    supabase.from('departments').select('id, name'),
    supabase.from('ticket_queue_classes').select('queue_id, class_name'),
  ]);

  // The roster carries three kinds of grantee; the queue list shows two of them,
  // because a ROLE is a thing a school configures once and a department or a
  // named person is what somebody scanning this list is looking for.
  const { data: rosterStaff } = await supabase
    .from('staff')
    .select('id, first_name, last_name')
    .eq('status', 'active');

  const tally = <T extends { queue_id: string }>(rows: T[] | null) => {
    const map = new Map<string, number>();
    for (const row of rows ?? []) map.set(row.queue_id, (map.get(row.queue_id) ?? 0) + 1);
    return map;
  };

  const categoryCounts = tally(categories);
  const seatCounts = tally(seats);
  const slaCounts = tally(slas);
  const ticketCounts = tally(tickets as { id: string; queue_id: string }[] | null);
  const departmentName = new Map((departments ?? []).map((d) => [d.id, d.name]));

  // The departments and the people on each queue, off the same roster read the
  // counts use — one pass rather than a second query per queue.
  const staffName = new Map(
    (rosterStaff ?? []).map((person) => [
      person.id,
      [person.first_name, person.last_name].filter(Boolean).join(' '),
    ]),
  );

  type Seat = { id: string; name: string; kind: 'department' | 'staff' };
  const queueRaise = new Map<string, Seat[]>();
  const queueResolve = new Map<string, Seat[]>();

  for (const seat of seats ?? []) {
    // Roles are granted on the queue's own page and have no picker on the form,
    // so they are counted (`seatCount`) but not named in either list.
    const named: Seat | null = seat.department_id
      ? { id: seat.department_id, name: departmentName.get(seat.department_id) ?? 'Unknown', kind: 'department' }
      : seat.staff_id
        ? { id: seat.staff_id, name: staffName.get(seat.staff_id) ?? 'Unknown', kind: 'staff' }
        : null;
    if (!named) continue;

    /*
     * `can_manage` decides which list a seat belongs to, not `can_respond`.
     *
     * The form offers two shapes — raise, and resolve-and-assign — and manage is
     * the one that separates them. A seat with respond but not manage can only
     * have been made on the queue's own page; it is shown under resolve because
     * that is the closer of the two, and editing it here will grant manage too,
     * which the form says.
     */
    const list = seat.can_manage || seat.can_respond ? queueResolve : queueRaise;
    const key = seat.queue_id;
    list.set(key, [...(list.get(key) ?? []), named]);
  }

  const queueClassNames = new Map<string, string[]>();
  for (const row of queueClasses ?? []) {
    const list = queueClassNames.get(row.queue_id) ?? [];
    list.push(row.class_name);
    queueClassNames.set(row.queue_id, list);
  }

  return (queues ?? []).map((queue) => ({
    id: queue.id,
    code: queue.code,
    name: queue.name,
    description: queue.description,
    defaultPriority: queue.default_priority,
    openToStaff: queue.open_to_staff,
    openToParents: queue.open_to_parents,
    raise: (queueRaise.get(queue.id) ?? []).sort((a, b) => a.name.localeCompare(b.name)),
    resolve: (queueResolve.get(queue.id) ?? []).sort((a, b) => a.name.localeCompare(b.name)),
    classNames: (queueClassNames.get(queue.id) ?? []).sort((a, b) => a.localeCompare(b)),
    sortOrder: queue.sort_order,
    isActive: queue.is_active,
    categoryCount: categoryCounts.get(queue.id) ?? 0,
    seatCount: seatCounts.get(queue.id) ?? 0,
    slaCount: slaCounts.get(queue.id) ?? 0,
    openTickets: ticketCounts.get(queue.id) ?? 0,
  }));
}

export interface QueueSeatRow {
  id: string;
  kind: 'role' | 'department' | 'staff';
  granteeId: string;
  granteeLabel: string;
  canCreate: boolean;
  canRespond: boolean;
  canManage: boolean;
}

export interface QueueDetail extends QueueAdminRow {
  categories: { id: string; name: string; sortOrder: number; isActive: boolean }[];
  seats: QueueSeatRow[];
  slas: {
    priority: TicketPriority;
    responseMinutes: number;
    resolutionMinutes: number;
  }[];
}

export async function getQueueDetail(id: string): Promise<QueueDetail | null> {
  const supabase = await createClient();

  const all = await getQueuesAdmin();
  const summary = all.find((queue) => queue.id === id);
  if (!summary) return null;

  const [{ data: categories }, { data: seats }, { data: slas }] = await Promise.all([
    supabase
      .from('ticket_categories')
      .select('id, name, sort_order, is_active')
      .eq('queue_id', id)
      .order('sort_order'),
    supabase
      .from('ticket_queue_members')
      .select(
        `id, role_id, department_id, staff_id, can_create, can_respond, can_manage,
         role:roles!ticket_queue_members_role_id_fkey ( name ),
         department:departments!ticket_queue_members_department_id_fkey ( name ),
         staff:staff!ticket_queue_members_staff_id_fkey ( first_name, last_name )`,
      )
      .eq('queue_id', id),
    supabase
      .from('ticket_sla_policies')
      .select('priority, response_minutes, resolution_minutes')
      .eq('queue_id', id),
  ]);

  type Rel<T> = T | T[] | null;
  const one = <T,>(value: Rel<T>): T | null =>
    !value ? null : Array.isArray(value) ? (value[0] ?? null) : value;

  interface SeatQueryRow {
    id: string;
    role_id: string | null;
    department_id: string | null;
    staff_id: string | null;
    can_create: boolean;
    can_respond: boolean;
    can_manage: boolean;
    role: Rel<{ name: string }>;
    department: Rel<{ name: string }>;
    staff: Rel<{ first_name: string; last_name: string | null }>;
  }

  return {
    ...summary,
    categories: (categories ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      sortOrder: row.sort_order,
      isActive: row.is_active,
    })),
    seats: ((seats as unknown as SeatQueryRow[] | null) ?? []).map((row) => {
      const person = one(row.staff);
      const kind: QueueSeatRow['kind'] = row.staff_id
        ? 'staff'
        : row.department_id
          ? 'department'
          : 'role';
      return {
        id: row.id,
        kind,
        granteeId: row.staff_id ?? row.department_id ?? row.role_id ?? '',
        granteeLabel:
          kind === 'staff'
            ? (person ? [person.first_name, person.last_name].filter(Boolean).join(' ') : 'Unknown')
            : kind === 'department'
              ? (one(row.department)?.name ?? 'Unknown department')
              : (one(row.role)?.name ?? 'Unknown role'),
        canCreate: row.can_create,
        canRespond: row.can_respond,
        canManage: row.can_manage,
      };
    }),
    slas: (slas ?? []).map((row) => ({
      priority: row.priority,
      responseMinutes: row.response_minutes,
      resolutionMinutes: row.resolution_minutes,
    })),
  };
}
