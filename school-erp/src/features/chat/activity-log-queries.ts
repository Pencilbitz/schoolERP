import 'server-only';

import { likeOperand } from '@/lib/db/filter-text';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import { requirePage } from '@/lib/auth/session';
import type { ChatConversationLabel } from '@/features/chat/activity-catalogue';
import type { ChatActivityLogRow } from '@/types/database';

/**
 * Readers for `chat_activity_log` (0155) — append-only, RLS-scoped to
 * `audit_logs` grant holders, same as the platform audit trail. These
 * functions add paging and filtering, not authorisation.
 */

export const CHAT_ACTIVITY_PAGE_SIZE = 50;

/** Keep in step with `ROWS_PER_PAGE` in `components/shared/board-atoms` — the
    pager offers these four, and a size this reader does not list is silently
    ignored rather than honoured. */
export const CHAT_ACTIVITY_PAGE_SIZES = [10, 25, 50, 100];

/** Nobody reads past this; it caps the figure row and the export together. */
export const CHAT_ACTIVITY_DIGEST_LIMIT = 5000;

export interface ChatActivityFilters {
  eventType?: string;
  /** An AREA's worth of event types, expanded by the caller. */
  eventTypes?: string[];
  conversationId?: string;
  actorId?: string;
  /** Free text over the record label, who did it, and the event's own name. */
  search?: string;
  /** ISO dates, inclusive. */
  from?: string;
  to?: string;
  page?: number;
  perPage?: number;
}

export interface ChatActivityPage {
  rows: ChatActivityLogRow[];
  total: number;
  page: number;
  pageCount: number;
  perPage: number;
}

/**
 * Everything except paging.
 *
 * Shared by the list and the digest, so the figures over the table can never
 * describe a different set of rows from the table itself.
 */
interface Filterable<Self> {
  eq(column: string, value: string): Self;
  in(column: string, values: readonly string[]): Self;
  gte(column: string, value: string): Self;
  lte(column: string, value: string): Self;
  or(filter: string): Self;
}

function applyChatFilters<T extends Filterable<T>>(query: T, filters: ChatActivityFilters): T {
  let next = query;

  // An event type and an area are the same axis at two depths, so the narrower
  // one wins outright rather than intersecting.
  if (filters.eventType) next = next.eq('event_type', filters.eventType);
  else if (filters.eventTypes?.length) next = next.in('event_type', filters.eventTypes);

  if (filters.conversationId) next = next.eq('conversation_id', filters.conversationId);
  if (filters.actorId) next = next.eq('actor_id', filters.actorId);
  if (filters.from) next = next.gte('created_at', filters.from);
  // `to` is a date, so extend it to the end of that day rather than midnight.
  if (filters.to) next = next.lte('created_at', `${filters.to}T23:59:59.999Z`);

  const search = filters.search?.trim();
  if (search) {
    // Commas, parentheses and dots are Postgrest's own `or()` grammar, and an
    // unescaped one comes back as an ERROR rather than as no results.
    const safe = search.replace(/\s+/g, ' ').trim();
    if (safe) {
      const like = likeOperand(safe);
      /* `event_type` is searched through a pattern with `_` where the words
         were, because the sanitiser above just flattened the dots the column
         is full of: somebody typing "message sent" — or "message.sent" — means
         the same row, and `message_sent` as a LIKE pattern matches
         `message.sent` since `_` stands for any single character. */
      const eventLike = likeOperand(safe.replace(/ /g, '_'));
      next = next.or(
        `entity_label.ilike.${like},actor_name.ilike.${like},event_type.ilike.${eventLike}`,
      );
    }
  }

  return next;
}

export async function listChatActivity(
  filters: ChatActivityFilters = {},
): Promise<ChatActivityPage> {
  await requirePage('audit_logs');
  const supabase = await createClient();

  const perPage = CHAT_ACTIVITY_PAGE_SIZES.includes(filters.perPage ?? 0)
    ? (filters.perPage as number)
    : CHAT_ACTIVITY_PAGE_SIZE;
  const page = Math.max(1, filters.page ?? 1);
  const from = (page - 1) * perPage;

  const { data, count } = await applyChatFilters(
    supabase
      .from('chat_activity_log')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(from, from + perPage - 1),
    filters,
  );

  const rows = data ?? [];
  const total = count ?? 0;

  return {
    rows,
    total,
    page,
    pageCount: Math.max(1, Math.ceil(total / perPage)),
    perPage,
  };
}

/**
 * The filtered trail, slim, for the figure row and the export.
 *
 * Reads five columns rather than `*` — `meta` is a jsonb blob that can run to
 * a page per row, and neither a count nor a CSV column needs it.
 */
export type ChatActivityDigestRow = Pick<
  ChatActivityLogRow,
  'event_type' | 'actor_id' | 'actor_name' | 'entity_label' | 'conversation_id' | 'created_at'
>;

export async function chatActivityDigest(
  filters: ChatActivityFilters = {},
  limit = CHAT_ACTIVITY_DIGEST_LIMIT,
): Promise<ChatActivityDigestRow[]> {
  await requirePage('audit_logs');
  const supabase = await createClient();

  const { data } = await applyChatFilters(
    supabase
      .from('chat_activity_log')
      .select('event_type, actor_id, actor_name, entity_label, conversation_id, created_at')
      .order('created_at', { ascending: false })
      .limit(limit),
    filters,
  );

  return (data ?? []) as ChatActivityDigestRow[];
}

/**
 * The event types present, for the filter.
 *
 * Ordered by `created_at` and not by `event_type`: Postgrest has no DISTINCT,
 * so this is a windowed scan either way, and ordering alphabetically means the
 * window is the alphabetically-first thousand rows — on a busy school that is
 * every `block.created` and no `message.sent`, which is the wrong half of the
 * table and silently so. Ordering by time makes the window "recently seen",
 * which is what a filter list should offer.
 */
export async function chatActivityEventTypes(): Promise<string[]> {
  await requirePage('audit_logs');
  const supabase = await createClient();

  const { data } = await supabase
    .from('chat_activity_log')
    .select('event_type')
    .order('created_at', { ascending: false })
    .limit(CHAT_ACTIVITY_DIGEST_LIMIT);

  return [...new Set((data ?? []).map((row) => row.event_type))].sort();
}

export interface ChatActivityActor {
  id: string;
  name: string;
}

/** Who appears in the trail, for the Who filter. */
export async function chatActivityActors(): Promise<ChatActivityActor[]> {
  await requirePage('audit_logs');
  const supabase = await createClient();

  const { data } = await supabase
    .from('chat_activity_log')
    .select('actor_id, actor_name')
    .not('actor_id', 'is', null)
    .order('actor_name')
    .limit(2000);

  const byId = new Map<string, ChatActivityActor>();
  for (const row of data ?? []) {
    if (!row.actor_id || byId.has(row.actor_id)) continue;
    byId.set(row.actor_id, { id: row.actor_id, name: row.actor_name ?? 'Unnamed account' });
  }

  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Every conversation in the school, by id — through the service client,
 * deliberately.
 *
 * ── Why this cannot use the caller's client ───────────────────────────────
 * `conversations_select` reads
 * `school_id = current_school_id() AND (is_conversation_participant(id) OR
 * is_conversation_monitor(id))`. The person reading an oversight screen is, by
 * the nature of the job, in none of the conversations they are auditing — so
 * the tenant client returns an empty set and every row on the screen prints
 * its conversation as a raw UUID. That is what the screen used to do.
 *
 * ── Why widening it is the right call, and how far it is widened ──────────
 * The grant that opened this page is `audit_logs`, whose whole purpose is
 * oversight of things the holder did not take part in — and the trail ALREADY
 * shows them a group's name in `entity_label` on every sync row. What is read
 * here is four columns of NAMING: id, name, kind, group kind. No message, no
 * participant, no preview. The school is pinned from the session rather than
 * taken from a parameter, so a conversation belonging to another tenant cannot
 * be named even if an id from one were somehow asked for.
 *
 * ── Why the whole school rather than the ids on screen ────────────────────
 * The export writes the whole filtered match, which is up to five thousand
 * rows and a few hundred distinct conversations. Sending those back as an
 * `in()` list is an eleven-kilobyte URL; a school's conversation table is a
 * few hundred rows of four short columns. One bounded query serves the page,
 * the figures and the file, and none of the three can name a conversation
 * differently from the other two.
 */
export async function conversationLabels(): Promise<Record<string, ChatConversationLabel>> {
  const session = await requirePage('audit_logs');

  const { data } = await createAdminClient()
    .from('conversations')
    .select('id, name, kind, group_kind')
    .eq('school_id', session.schoolId)
    .limit(5000);

  const labels: Record<string, ChatConversationLabel> = {};
  for (const row of data ?? []) {
    labels[row.id] = { id: row.id, name: row.name, kind: row.kind, groupKind: row.group_kind };
  }

  return labels;
}
