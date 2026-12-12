import 'server-only';

import { createClient } from '@/lib/supabase/server';
import { signStoredMany } from '@/lib/storage/signed';
import { fullName } from '@/lib/format';
import { likeOperand } from '@/lib/db/filter-text';
import { HELPDESK_BUCKET } from '@/features/helpdesk/storage';
import {
  openStatusSlugs,
  type TicketStatusOption,
} from '@/features/helpdesk/vocabulary';
import type { Json, TicketPriority, TicketRaisedAs } from '@/types/database';

/**
 * Every read the help desk does, staff side.
 *
 * `server-only`, so an accidental import from a `'use client'` component fails
 * at build rather than shipping a service client into the browser.
 *
 * ── Where the authorisation is ─────────────────────────────────────────────
 * In the database. Every select below runs on the caller's own session client
 * and `tickets_select` reduces it to what `can_see_ticket()` admits — so a
 * teacher asking for "all tickets" gets their own, and the desk manager gets the
 * school. There is no `.eq('school_id', …)` here because there is no query it
 * would narrow that RLS has not already narrowed, and a filter that looks like
 * the security is worse than none: it invites the next person to trust it.
 */

type Related<T> = T | T[] | null;

/** PostgREST answers an embedded one-to-one as an object or as a one-item array. */
function unwrap<T>(value: Related<T>): T | null {
  if (!value) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

interface PersonRef {
  first_name: string;
  last_name: string | null;
}

function personName(row: Related<PersonRef>): string | null {
  const person = unwrap(row);
  return person ? fullName(person.first_name, person.last_name) : null;
}

export interface Option {
  id: string;
  label: string;
}

/* -------------------------------------------------------------------------- */
/* The configured desk                                                        */
/* -------------------------------------------------------------------------- */

/**
 * The statuses, in the order Settings put them.
 *
 * Every screen that labels, colours, filters or moves a status reads this. There
 * is no code-level list — see `vocabulary.ts`.
 */
export async function getTicketStatuses(includeInactive = false): Promise<TicketStatusOption[]> {
  const supabase = await createClient();
  let query = supabase
    .from('ticket_statuses')
    .select('id, slug, name, color, is_default, is_terminal, is_active, progress_floor, sort_order')
    .order('sort_order');
  if (!includeInactive) query = query.eq('is_active', true);

  const { data } = await query;
  return (data ?? []).map((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    color: row.color,
    isDefault: row.is_default,
    isTerminal: row.is_terminal,
    isActive: row.is_active,
    progressFloor: row.progress_floor,
    sortOrder: row.sort_order,
  }));
}

export interface QueueOption extends Option {
  code: string;
  description: string | null;
  defaultPriority: TicketPriority;
  openToStaff: boolean;
  openToParents: boolean;
}

export async function getQueues(includeInactive = false): Promise<QueueOption[]> {
  const supabase = await createClient();
  let query = supabase
    .from('ticket_queues')
    .select('id, code, name, description, default_priority, open_to_staff, open_to_parents')
    .order('sort_order');
  if (!includeInactive) query = query.eq('is_active', true);

  const { data } = await query;
  return (data ?? []).map((row) => ({
    id: row.id,
    label: row.name,
    code: row.code,
    description: row.description,
    defaultPriority: row.default_priority,
    openToStaff: row.open_to_staff,
    openToParents: row.open_to_parents,
  }));
}

/**
 * Every active category grouped by queue.
 *
 * One read rather than one per queue, so the raise form can switch its category
 * select client-side when the queue changes instead of going back to the server
 * for a list of four names.
 */
export async function getCategoriesByQueue(): Promise<Record<string, Option[]>> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('ticket_categories')
    .select('id, name, queue_id')
    .eq('is_active', true)
    .order('sort_order');

  const byQueue: Record<string, Option[]> = {};
  for (const row of data ?? []) {
    (byQueue[row.queue_id] ??= []).push({ id: row.id, label: row.name });
  }
  return byQueue;
}

/** Every category, labelled with its queue — for the list's filter bar. */
export async function getAllCategories(): Promise<Option[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('ticket_categories')
    .select('id, name, queue:ticket_queues!ticket_categories_queue_id_school_id_fkey ( name )')
    .eq('is_active', true)
    .order('sort_order');

  type Row = { id: string; name: string; queue: Related<{ name: string }> };
  return ((data as unknown as Row[] | null) ?? []).map((row) => ({
    id: row.id,
    label: `${unwrap(row.queue)?.name ?? '—'} · ${row.name}`,
  }));
}

/** Staff who can be assigned work: active employees, in reading order. */
export async function getAssignableStaff(): Promise<Option[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('staff')
    .select('id, first_name, last_name, employee_no, department')
    .eq('status', 'active')
    .order('first_name');

  return (data ?? []).map((row) => ({
    id: row.id,
    label: [fullName(row.first_name, row.last_name), row.department]
      .filter(Boolean)
      .join(' · '),
  }));
}

export async function getDepartments(): Promise<Option[]> {
  const supabase = await createClient();
  const { data } = await supabase.from('departments').select('id, name').order('name');
  return (data ?? []).map((row) => ({ id: row.id, label: row.name }));
}

/**
 * The class NAMES a queue can be scoped to.
 *
 * Distinct names rather than `classes` rows, and deliberately across every
 * academic year the school has: `classes` is year-scoped, so "Grade 10" is a
 * different row each session, and a picker built from one year's rows would offer
 * a list that silently changes at rollover. A queue scoped to the NAME keeps
 * meaning the same thing — which is why `ticket_queue_classes` stores a name.
 */
export async function getClassNames(): Promise<string[]> {
  const supabase = await createClient();
  const { data } = await supabase.from('classes').select('name, sort_order').order('sort_order');

  const seen = new Map<string, { name: string; sortOrder: number }>();
  for (const row of data ?? []) {
    const key = row.name.trim().toLowerCase();
    if (!key) continue;
    // First occurrence wins, and `sort_order` carries the school's own idea of
    // which class comes first — alphabetical would put Grade 10 between 1 and 2.
    if (!seen.has(key)) seen.set(key, { name: row.name.trim(), sortOrder: row.sort_order });
  }

  return [...seen.values()]
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
    .map((entry) => entry.name);
}

export async function getRoles(): Promise<Option[]> {
  const supabase = await createClient();
  const { data } = await supabase.from('roles').select('id, name').order('name');
  return (data ?? []).map((row) => ({ id: row.id, label: row.name }));
}

/* -------------------------------------------------------------------------- */
/* Per-ticket capability                                                      */
/* -------------------------------------------------------------------------- */

/**
 * The two row-level answers the detail page renders from.
 *
 * Read from the same functions the RLS policies use, rather than re-derived from
 * the session's grants. The alternative is a status dropdown that opens because
 * the page thought the reader was an agent and then refuses every change because
 * the database disagreed — which is the single most reported defect in the desk
 * this module is modelled on.
 */
export interface TicketCapabilities {
  canRespond: boolean;
  canManage: boolean;
  isMine: boolean;
}

export async function getTicketCapabilities(ticketId: string): Promise<TicketCapabilities> {
  const supabase = await createClient();
  const [respond, manage, mine] = await Promise.all([
    supabase.rpc('can_respond_ticket', { p_ticket_id: ticketId }),
    supabase.rpc('can_manage_ticket', { p_ticket_id: ticketId }),
    supabase.rpc('ticket_is_mine', { p_ticket_id: ticketId }),
  ]);
  return {
    canRespond: Boolean(respond.data),
    canManage: Boolean(manage.data),
    isMine: Boolean(mine.data),
  };
}

/* -------------------------------------------------------------------------- */
/* The list                                                                   */
/* -------------------------------------------------------------------------- */

export interface TicketListRow {
  id: string;
  ticketNo: string;
  subject: string;
  status: string;
  progress: number;
  priority: TicketPriority;
  raisedAs: TicketRaisedAs;
  queueName: string | null;
  categoryName: string | null;
  assigneeName: string | null;
  raisedByName: string | null;
  aboutName: string | null;
  departmentName: string | null;
  createdAt: string;
  updatedAt: string;
  resolutionDueAt: string | null;
  resolvedAt: string | null;
  firstRespondedAt: string | null;
  responseDueAt: string | null;
  reopenedCount: number;
}

const LIST_SELECT = `
  id, ticket_no, subject, status, progress, priority, raised_as,
  created_at, updated_at, resolution_due_at, response_due_at, resolved_at,
  first_responded_at, reopened_count,
  queue:ticket_queues!tickets_queue_id_school_id_fkey ( name ),
  category:ticket_categories!tickets_category_id_school_id_fkey ( name ),
  assignee:staff!tickets_assigned_to_fkey ( first_name, last_name ),
  raiser:profiles!tickets_raised_by_fkey ( full_name ),
  student:students!tickets_student_id_fkey ( first_name, last_name ),
  about_staff:staff!tickets_staff_id_fkey ( first_name, last_name ),
  department:departments!tickets_department_id_fkey ( name )
`;

interface ListQueryRow {
  id: string;
  ticket_no: string;
  subject: string;
  status: string;
  progress: number;
  priority: TicketPriority;
  raised_as: TicketRaisedAs;
  created_at: string;
  updated_at: string;
  resolution_due_at: string | null;
  response_due_at: string | null;
  resolved_at: string | null;
  first_responded_at: string | null;
  reopened_count: number;
  queue: Related<{ name: string }>;
  category: Related<{ name: string }>;
  assignee: Related<PersonRef>;
  raiser: Related<{ full_name: string | null }>;
  student: Related<PersonRef>;
  about_staff: Related<PersonRef>;
  department: Related<{ name: string }>;
}

function mapListRow(row: ListQueryRow): TicketListRow {
  return {
    id: row.id,
    ticketNo: row.ticket_no,
    subject: row.subject,
    status: row.status,
    progress: Number(row.progress ?? 0),
    priority: row.priority,
    raisedAs: row.raised_as,
    queueName: unwrap(row.queue)?.name ?? null,
    categoryName: unwrap(row.category)?.name ?? null,
    assigneeName: personName(row.assignee),
    raisedByName: unwrap(row.raiser)?.full_name ?? null,
    // What the ticket is ABOUT, which is not always who raised it: a parent's
    // ticket names their child, and an HR ticket names the employee.
    aboutName: personName(row.student) ?? personName(row.about_staff),
    departmentName: unwrap(row.department)?.name ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    resolutionDueAt: row.resolution_due_at,
    responseDueAt: row.response_due_at,
    resolvedAt: row.resolved_at,
    firstRespondedAt: row.first_responded_at,
    reopenedCount: Number(row.reopened_count ?? 0),
  };
}

export interface TicketFilters {
  search?: string | null;
  status?: string | null;
  priority?: string | null;
  queueId?: string | null;
  categoryId?: string | null;
  assignedTo?: string | null;
  departmentId?: string | null;
  raisedAs?: string | null;
  /** `open` collapses to "every status that is not terminal". */
  bucket?: 'open' | 'overdue' | 'unassigned' | 'mine' | null;
  /** The caller's own `staff.id`, needed by `bucket: 'mine'`. */
  myStaffId?: string | null;
  from?: string | null;
  to?: string | null;
}

export async function getTickets(
  filters: TicketFilters = {},
  limit = 500,
): Promise<TicketListRow[]> {
  const supabase = await createClient();
  let query = supabase
    .from('tickets')
    .select(LIST_SELECT)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (filters.status) query = query.eq('status', filters.status);
  // The filters arrive as strings off the URL. An unknown value is not a risk
  // worth validating for — it simply matches no rows, which is the honest answer
  // to a hand-edited query parameter.
  if (filters.priority) query = query.eq('priority', filters.priority as TicketPriority);
  if (filters.queueId) query = query.eq('queue_id', filters.queueId);
  if (filters.categoryId) query = query.eq('category_id', filters.categoryId);
  if (filters.assignedTo) query = query.eq('assigned_to', filters.assignedTo);
  if (filters.departmentId) query = query.eq('department_id', filters.departmentId);
  if (filters.raisedAs) query = query.eq('raised_as', filters.raisedAs as TicketRaisedAs);
  if (filters.from) query = query.gte('created_at', `${filters.from}T00:00:00`);
  if (filters.to) query = query.lte('created_at', `${filters.to}T23:59:59`);

  if (filters.bucket === 'unassigned') query = query.is('assigned_to', null);
  if (filters.bucket === 'mine' && filters.myStaffId) {
    query = query.eq('assigned_to', filters.myStaffId);
  }

  if (filters.bucket === 'open' || filters.bucket === 'overdue' || filters.bucket === 'unassigned') {
    // "Open" is read off `is_terminal` rather than a fixed pair of words, so a
    // school's own "Waiting on Vendor" counts as open without being asked.
    const open = openStatusSlugs(await getTicketStatuses(true));
    if (open.length > 0) query = query.in('status', open);
  }
  if (filters.bucket === 'overdue') {
    query = query.not('resolution_due_at', 'is', null).lt('resolution_due_at', new Date().toISOString());
  }

  if (filters.search?.trim()) {
    const like = likeOperand(filters.search);
    query = query.or(`subject.ilike.${like},ticket_no.ilike.${like}`);
  }

  const { data } = await query;
  return ((data as unknown as ListQueryRow[] | null) ?? []).map(mapListRow);
}

/* -------------------------------------------------------------------------- */
/* One ticket                                                                 */
/* -------------------------------------------------------------------------- */

export interface TicketPost {
  id: string;
  authorId: string | null;
  authorName: string | null;
  body: string;
  createdAt: string;
}

export interface TicketFile {
  id: string;
  label: string;
  internal: boolean;
  sizeBytes: number | null;
  createdAt: string;
  uploadedByName: string | null;
  /** Who put it there, so the conversation can side it like a message. */
  uploadedById?: string | null;
  mimeType?: string | null;
  url: string | null;
}

export interface TicketEvent {
  id: string;
  action: string;
  changes: Json;
  actorName: string | null;
  createdAt: string;
}

/**
 * Who raised it, in enough detail to act on without leaving the page.
 *
 * ── Why this is fetched rather than inferred from `raised_as` ──────────────
 * Because "a parent raised this" is not enough to answer it. Whoever picks the
 * ticket up needs to know WHICH parent, of which child, in which class — or
 * which member of staff, in which department, on what extension. That is the
 * information the ticket form used to ask the reporter for, twice, and it was
 * always already on file: somebody who signed in has told us who they are.
 */
export interface TicketRaiser {
  name: string | null;
  /** `staff`, `parent`, `student` or `office` — the door, from the ticket. */
  kind: TicketRaisedAs;
  /** "Accounts", "LKG-A" — where they sit in the school. */
  placement: string | null;
  /** Employee number or admission number, for the office to look them up by. */
  reference: string | null;
  phone: string | null;
  email: string | null;
}

export interface TicketDetail extends TicketListRow {
  description: string | null;
  queueId: string;
  categoryId: string | null;
  assignedToId: string | null;
  raisedById: string | null;
  studentId: string | null;
  staffId: string | null;
  contactName: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  /** 0665 — the WhatsApp number it was raised from, when it was. */
  whatsappNumber: string | null;
  closedAt: string | null;
  raiser: TicketRaiser | null;
  messages: TicketPost[];
  notes: TicketPost[];
  files: TicketFile[];
  events: TicketEvent[];
}

/**
 * The raiser's own record, whichever kind of person they are.
 *
 * Three narrow reads rather than embeds on the ticket select: a `staff` embed
 * would be refused outright for a caller reading their own ticket without the
 * staff grant, and PostgREST answers a refused embed by failing the WHOLE row —
 * so the ticket itself would come back as nothing. Asked separately, a refusal
 * costs one null field instead of the page.
 */
async function loadRaiser(
  supabase: Awaited<ReturnType<typeof createClient>>,
  row: {
    raised_by: string | null;
    raised_as: TicketRaisedAs;
    contact_name: string | null;
    contact_phone: string | null;
    contact_email: string | null;
  },
): Promise<TicketRaiser | null> {
  if (!row.raised_by) {
    // The office logging a walk-in: there is no account, and the contact trio IS
    // the answer to "who raised this".
    return row.contact_name
      ? {
          name: row.contact_name,
          kind: row.raised_as,
          placement: null,
          reference: null,
          phone: row.contact_phone,
          email: row.contact_email,
        }
      : null;
  }

  const [{ data: profile }, { data: staffRow }, { data: guardian }] = await Promise.all([
    supabase.from('profiles').select('full_name').eq('id', row.raised_by).maybeSingle(),
    supabase
      .from('staff')
      .select('employee_no, department, first_name, last_name, phone, email')
      .eq('profile_id', row.raised_by)
      .maybeSingle(),
    supabase
      .from('guardians')
      .select('full_name, phone, email')
      .eq('profile_id', row.raised_by)
      .maybeSingle(),
  ]);

  if (staffRow) {
    return {
      name: fullName(staffRow.first_name, staffRow.last_name),
      kind: row.raised_as,
      placement: staffRow.department,
      reference: staffRow.employee_no,
      phone: staffRow.phone ?? row.contact_phone,
      email: staffRow.email ?? row.contact_email,
    };
  }

  if (guardian) {
    return {
      name: guardian.full_name,
      kind: row.raised_as,
      placement: null,
      reference: null,
      phone: guardian.phone ?? row.contact_phone,
      email: guardian.email ?? row.contact_email,
    };
  }

  return {
    name: profile?.full_name ?? row.contact_name,
    kind: row.raised_as,
    placement: null,
    reference: null,
    phone: row.contact_phone,
    email: row.contact_email,
  };
}

export async function getTicket(id: string): Promise<TicketDetail | null> {
  const supabase = await createClient();

  const { data } = await supabase
    .from('tickets')
    .select(
      `${LIST_SELECT},
       description, queue_id, category_id, assigned_to, raised_by, student_id, staff_id,
       contact_name, contact_phone, contact_email, closed_at, whatsapp_number`,
    )
    .eq('id', id)
    .maybeSingle();
  if (!data) return null;

  const row = data as unknown as ListQueryRow & {
    description: string | null;
    queue_id: string;
    category_id: string | null;
    assigned_to: string | null;
    raised_by: string | null;
    student_id: string | null;
    staff_id: string | null;
    contact_name: string | null;
    contact_phone: string | null;
    contact_email: string | null;
    closed_at: string | null;
    whatsapp_number: string | null;
  };

  /*
   * Four reads in parallel, and each of them can come back empty for a reason
   * rather than by accident: the notes are refused outright for the person who
   * raised the ticket, and the `note_added` activity lines are filtered out of
   * the trail for them too. That is the policy working, and the page renders the
   * absence as "no internal notes" for an agent and as nothing at all for a
   * family.
   */
  const [{ data: messages }, { data: notes }, { data: files }, { data: events }, raiser] =
    await Promise.all([
      supabase
        .from('ticket_messages')
        .select('id, author_id, body, created_at, author:profiles!ticket_messages_author_id_fkey ( full_name )')
        .eq('ticket_id', id)
        .order('created_at'),
      supabase
        .from('ticket_internal_notes')
        .select('id, author_id, body, created_at, author:profiles!ticket_internal_notes_author_id_fkey ( full_name )')
        .eq('ticket_id', id)
        .order('created_at'),
      supabase
        .from('ticket_attachments')
        .select(
          'id, label, note_id, size_bytes, mime_type, uploaded_by, storage_path, created_at, uploader:profiles!ticket_attachments_uploaded_by_fkey ( full_name )',
        )
        .eq('ticket_id', id)
        .order('created_at', { ascending: false }),
      supabase
        .from('ticket_activity_logs')
        .select('id, action, changes, created_at, actor:profiles!ticket_activity_logs_actor_id_fkey ( full_name )')
        .eq('ticket_id', id)
        .order('created_at', { ascending: false })
        .limit(200),
      loadRaiser(supabase, row),
    ]);

  /*
   * The embedded author, typed by hand.
   *
   * `TableDef` in `types/database.ts` declares `Relationships: []` for every
   * table, so PostgREST's generated types cannot name the join and infer a
   * `SelectQueryError` for the embed instead of a row. The relation is real — it
   * is the `author_id` foreign key, named explicitly in the select — so the cast
   * goes through `unknown` and is the same one every other feature in this
   * codebase makes at the same seam.
   */
  type Named = Related<{ full_name: string | null }>;
  const named = (value: unknown) => unwrap(value as Named)?.full_name ?? null;

  // One signing call for the whole list. A long thread was making a round trip
  // per file to build links to files that had not moved.
  const urls = await signStoredMany(
    HELPDESK_BUCKET,
    (files ?? []).map((file) => file.storage_path),
  );

  return {
    ...mapListRow(row),
    description: row.description,
    queueId: row.queue_id,
    categoryId: row.category_id,
    assignedToId: row.assigned_to,
    raisedById: row.raised_by,
    studentId: row.student_id,
    staffId: row.staff_id,
    contactName: row.contact_name,
    contactPhone: row.contact_phone,
    contactEmail: row.contact_email,
    whatsappNumber: row.whatsapp_number,
    closedAt: row.closed_at,
    raiser,
    messages: (messages ?? []).map((message) => ({
      id: message.id,
      authorId: message.author_id,
      authorName: named(message.author),
      body: message.body,
      createdAt: message.created_at,
    })),
    notes: (notes ?? []).map((note) => ({
      id: note.id,
      authorId: note.author_id,
      authorName: named(note.author),
      body: note.body,
      createdAt: note.created_at,
    })),
    files: (files ?? []).map((file) => ({
      id: file.id,
      label: file.label,
      internal: file.note_id !== null,
      sizeBytes: file.size_bytes,
      createdAt: file.created_at,
      uploadedByName: named(file.uploader),
      uploadedById: file.uploaded_by,
      mimeType: file.mime_type,
      url: urls.get(file.storage_path) ?? null,
    })),
    events: (events ?? []).map((event) => ({
      id: event.id,
      action: event.action,
      changes: event.changes,
      actorName: named(event.actor),
      createdAt: event.created_at,
    })),
  };
}
