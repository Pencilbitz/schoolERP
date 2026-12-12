import 'server-only';

import { createClient } from '@/lib/supabase/server';
import { signStoredMany } from '@/lib/storage/signed';
import { HELPDESK_BUCKET } from '@/features/helpdesk/storage';
import type { TicketStatusOption } from '@/features/helpdesk/vocabulary';
import type { Json, TicketPriority } from '@/types/database';

/**
 * What a family sees.
 *
 * A separate module from `queries.ts` for one reason worth stating: the staff
 * reads embed `staff` and `departments`, and a parent's session holds no grant on
 * either — PostgREST answers an embed the caller cannot read with an error on the
 * WHOLE row, not with a null column. So a family asking for the staff shape gets
 * an empty list and a page that says "you have raised no tickets" over a ticket
 * they raised this morning.
 *
 * The narrower select is therefore not an optimisation. It is the difference
 * between the page working and the page lying.
 *
 * Everything else about it is the same: RLS decides which rows come back, and
 * there is no `.eq('school_id', …)` here because `tickets_select` has already
 * done it through `can_see_ticket()`.
 */

type Related<T> = T | T[] | null;

function unwrap<T>(value: Related<T>): T | null {
  if (!value) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

/** The statuses, for labelling a family's own ticket. Readable by the portal grant. */
export async function getPortalTicketStatuses(): Promise<TicketStatusOption[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('ticket_statuses')
    .select('id, slug, name, color, is_default, is_terminal, is_active, progress_floor, sort_order')
    .order('sort_order');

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

export interface PortalQueue {
  id: string;
  name: string;
  description: string | null;
  categories: { id: string; label: string }[];
}

/**
 * The queues a family may raise into, with their categories.
 *
 * The `open_to_parents` filter is in the RLS policy as well as here. Both, on
 * purpose: the policy is the rule, and the explicit filter is what stops an
 * inactive-but-parent-open queue appearing for an admin previewing the portal —
 * whose staff grant admits every row.
 */
export async function getPortalQueues(): Promise<PortalQueue[]> {
  const supabase = await createClient();

  const [{ data: queues }, { data: categories }] = await Promise.all([
    supabase
      .from('ticket_queues')
      .select('id, name, description')
      .eq('is_active', true)
      .eq('open_to_parents', true)
      .order('sort_order'),
    supabase
      .from('ticket_categories')
      .select('id, name, queue_id')
      .eq('is_active', true)
      .order('sort_order'),
  ]);

  const byQueue = new Map<string, { id: string; label: string }[]>();
  for (const row of categories ?? []) {
    const list = byQueue.get(row.queue_id) ?? [];
    list.push({ id: row.id, label: row.name });
    byQueue.set(row.queue_id, list);
  }

  return (queues ?? []).map((queue) => ({
    id: queue.id,
    name: queue.name,
    description: queue.description,
    categories: byQueue.get(queue.id) ?? [],
  }));
}

export interface PortalTicketRow {
  id: string;
  ticketNo: string;
  subject: string;
  status: string;
  priority: TicketPriority;
  queueName: string | null;
  categoryName: string | null;
  aboutChild: string | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  /** How many replies are on it, so a row can say "2 replies" without fetching them. */
  replyCount: number;
}

interface PortalListRow {
  id: string;
  ticket_no: string;
  subject: string;
  status: string;
  priority: TicketPriority;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  queue: Related<{ name: string }>;
  category: Related<{ name: string }>;
  student: Related<{ first_name: string; last_name: string | null }>;
  messages: { count: number }[] | null;
}

const PORTAL_SELECT = `
  id, ticket_no, subject, status, priority, created_at, updated_at, resolved_at,
  queue:ticket_queues!tickets_queue_id_school_id_fkey ( name ),
  category:ticket_categories!tickets_category_id_school_id_fkey ( name ),
  student:students!tickets_student_id_fkey ( first_name, last_name ),
  messages:ticket_messages ( count )
`;

function mapPortalRow(row: PortalListRow): PortalTicketRow {
  const child = unwrap(row.student);
  return {
    id: row.id,
    ticketNo: row.ticket_no,
    subject: row.subject,
    status: row.status,
    priority: row.priority,
    queueName: unwrap(row.queue)?.name ?? null,
    categoryName: unwrap(row.category)?.name ?? null,
    aboutChild: child ? [child.first_name, child.last_name].filter(Boolean).join(' ') : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    resolvedAt: row.resolved_at,
    replyCount: row.messages?.[0]?.count ?? 0,
  };
}

/**
 * Every ticket this family can see.
 *
 * Deliberately NOT filtered to the active child. A guardian's tickets are a
 * family's correspondence with the school — one about the bus, one about a fee,
 * one about the eldest's homework — and hiding two thirds of them because the
 * switcher happens to be on a different child would make the list look like it
 * had lost them. The child's name is shown on the rows that have one.
 */
export async function getPortalTickets(): Promise<PortalTicketRow[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('tickets')
    .select(PORTAL_SELECT)
    .order('created_at', { ascending: false })
    .limit(100);

  return ((data as unknown as PortalListRow[] | null) ?? []).map(mapPortalRow);
}

export interface PortalTicketPost {
  id: string;
  authorName: string | null;
  /** True when this family wrote it, so the thread can side the bubbles. */
  fromUs: boolean;
  body: string;
  createdAt: string;
}

export interface PortalTicketFile {
  id: string;
  label: string;
  sizeBytes: number | null;
  createdAt: string;
  url: string | null;
  mimeType: string | null;
  /** True when this family put it there, so the thread can side it. */
  fromUs: boolean;
}

export interface PortalTicketDetail extends PortalTicketRow {
  description: string | null;
  reopenedCount: number;
  messages: PortalTicketPost[];
  files: PortalTicketFile[];
  events: { id: string; action: string; changes: Json; createdAt: string }[];
}

export async function getPortalTicket(
  id: string,
  viewerProfileId: string,
): Promise<PortalTicketDetail | null> {
  const supabase = await createClient();

  const { data } = await supabase
    .from('tickets')
    .select(`${PORTAL_SELECT}, description, reopened_count`)
    .eq('id', id)
    .maybeSingle();
  if (!data) return null;

  const row = data as unknown as PortalListRow & {
    description: string | null;
    reopened_count: number;
  };

  const [{ data: messages }, { data: files }, { data: events }] = await Promise.all([
    supabase
      .from('ticket_messages')
      .select('id, author_id, body, created_at, author:profiles!ticket_messages_author_id_fkey ( full_name )')
      .eq('ticket_id', id)
      .order('created_at'),
    supabase
      .from('ticket_attachments')
      .select('id, label, size_bytes, mime_type, uploaded_by, storage_path, created_at')
      .eq('ticket_id', id)
      .order('created_at', { ascending: false }),
    /*
     * The trail, minus the lines a family has no business reading. The POLICY
     * already withholds `ticket.note_added`; this also drops the assignment and
     * queue moves, which are the desk's internal housekeeping and would read to a
     * parent as their complaint being passed around. What is left is the story
     * they care about: raised, answered, status moved, resolved.
     */
    supabase
      .from('ticket_activity_logs')
      .select('id, action, changes, created_at')
      .eq('ticket_id', id)
      .in('action', [
        'ticket.created',
        'ticket.status_changed',
        'ticket.message_posted',
        'ticket.reopened_by_reply',
        'ticket.attachment_added',
      ])
      .order('created_at', { ascending: false })
      .limit(60),
  ]);

  const urls = await signStoredMany(
    HELPDESK_BUCKET,
    (files ?? []).map((file) => file.storage_path),
  );

  // Cast through `unknown` for the reason given in `queries.ts`: TableDef
  // declares no relationships, so the generated types read an embed as an error.
  type Named = Related<{ full_name: string | null }>;

  return {
    ...mapPortalRow(row),
    description: row.description,
    reopenedCount: Number(row.reopened_count ?? 0),
    messages: (messages ?? []).map((message) => ({
      id: message.id,
      authorName: unwrap(message.author as unknown as Named)?.full_name ?? null,
      fromUs: message.author_id === viewerProfileId,
      body: message.body,
      createdAt: message.created_at,
    })),
    files: (files ?? []).map((file) => ({
      id: file.id,
      label: file.label,
      sizeBytes: file.size_bytes,
      createdAt: file.created_at,
      url: urls.get(file.storage_path) ?? null,
      mimeType: file.mime_type,
      fromUs: file.uploaded_by === viewerProfileId,
    })),
    events: (events ?? []).map((event) => ({
      id: event.id,
      action: event.action,
      changes: event.changes,
      createdAt: event.created_at,
    })),
  };
}
