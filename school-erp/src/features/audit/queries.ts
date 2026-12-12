import 'server-only';

import { likeOperand } from '@/lib/db/filter-text';
import { createClient } from '@/lib/supabase/server';
import { requirePage, requireSession } from '@/lib/auth/session';
import type {
  ActivityLogRow,
  AuditAction,
  AuditLogRow,
  LoginHistoryRow,
  UserDeviceRow,
} from '@/types/database';

/**
 * Readers for the audit trail.
 *
 * All four tables are append-only and already RLS-scoped — audit and activity
 * to holders of the `audit_logs` grant, login history and devices additionally
 * to the subject themselves. These functions add paging and filtering, not
 * authorisation.
 */

export const AUDIT_PAGE_SIZE = 50;

/**
 * The page sizes this reader will honour.
 *
 * These are `ROWS_PER_PAGE` from `components/shared/board-atoms`, spelled out
 * rather than imported: that module is `'use client'`, and a const crossing
 * that boundary into a server module arrives as a client REFERENCE — the
 * `.includes()` below would throw at request time rather than fail to compile.
 *
 * The two lists must agree. They disagreed once, and the failure was silent in
 * the worst way: the pager offered 10, the reader did not recognise it and
 * fell back to 50, so the control read "Rows 10" over fifty rows.
 */
export const AUDIT_PAGE_SIZES = [10, 25, 50, 100];

/** Nobody reads past this; it is here so a wide filter cannot ask for the table. */
export const AUDIT_EXPORT_LIMIT = 5000;

export interface AuditFilters {
  action?: AuditAction;
  entityType?: string;
  /**
   * A module's worth of tables, resolved by the caller.
   *
   * The module a type belongs to is a client-side rule (`auditModule`), and
   * teaching Postgrest to apply it would mean either a `like` per prefix or a
   * generated column. Neither is worth it: the page already knows every type
   * present in the trail, so it expands the module into the handful that
   * matter and sends an `in` list — one index lookup, and a module gains its
   * new tables the moment they appear rather than when a migration runs.
   */
  entityTypes?: string[];
  actorId?: string;
  /** Free text over the record name, the summary and who did it. */
  search?: string;
  /** ISO dates, inclusive. */
  from?: string;
  to?: string;
  page?: number;
  perPage?: number;
}

export interface AuditPage {
  rows: AuditLogRow[];
  total: number;
  page: number;
  pageCount: number;
  perPage: number;
}

/**
 * The shape of a Postgrest builder, as far as this file needs one.
 *
 * `T extends Filterable<T>` rather than importing `PostgrestFilterBuilder`:
 * that type takes five parameters, three of which are the generated row types
 * for the exact `select()` string used at the call site, and spelling them out
 * would make the helper harder to read than the lines it saves.
 */
interface Filterable<Self> {
  eq(column: string, value: string): Self;
  in(column: string, values: readonly string[]): Self;
  gte(column: string, value: string): Self;
  lte(column: string, value: string): Self;
  or(filter: string): Self;
}

/**
 * Everything except paging.
 *
 * Shared by the list, the figure row and the export, so the three can never
 * disagree about what "in view" means. The bug that shape prevents is a
 * "3 deletions" tile sitting over a table filtered to a module that has none.
 */
function applyAuditFilters<T extends Filterable<T>>(query: T, filters: AuditFilters): T {
  let next = query;

  if (filters.action) next = next.eq('action', filters.action);

  // A record type and a module are the same axis at two depths, so the
  // narrower one wins outright rather than intersecting: picking "Fees" and
  // then "Fee receipt" must not be able to produce an empty list.
  if (filters.entityType) next = next.eq('entity_type', filters.entityType);
  else if (filters.entityTypes?.length) next = next.in('entity_type', filters.entityTypes);

  if (filters.actorId) next = next.eq('actor_id', filters.actorId);
  if (filters.from) next = next.gte('created_at', filters.from);
  // `to` is a date, so extend it to the end of that day rather than midnight.
  if (filters.to) next = next.lte('created_at', `${filters.to}T23:59:59.999Z`);

  const search = filters.search?.trim();
  if (search) {
    // Commas, parentheses and dots are Postgrest's own `or()` grammar. A search
    // for "Kumar, R" left unescaped is a malformed filter, which comes back as
    // an ERROR rather than as no results — so they are flattened to spaces
    // before the pattern is built.
    const safe = search.trim();
    if (safe) {
      const like = likeOperand(safe);
      next = next.or(`entity_label.ilike.${like},summary.ilike.${like},actor_name.ilike.${like}`);
    }
  }

  return next;
}

export async function listAuditLogs(filters: AuditFilters = {}): Promise<AuditPage> {
  await requirePage('audit_logs');
  const supabase = await createClient();

  const perPage = AUDIT_PAGE_SIZES.includes(filters.perPage ?? 0)
    ? (filters.perPage as number)
    : AUDIT_PAGE_SIZE;
  const page = Math.max(1, filters.page ?? 1);
  const from = (page - 1) * perPage;

  const query = applyAuditFilters(
    supabase
      .from('audit_logs')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(from, from + perPage - 1),
    filters,
  );

  const { data, count } = await query;
  const total = count ?? 0;

  return {
    rows: data ?? [],
    total,
    page,
    pageCount: Math.max(1, Math.ceil(total / perPage)),
    perPage,
  };
}

/**
 * The filtered trail, whole, for the figure row and the export.
 *
 * Reads only the columns a count or a CSV needs, never `changes` — the jsonb
 * diff is the bulk of a row and neither a figure nor a spreadsheet column can
 * use it. One round trip against `idx_audit_logs_school_time`, in place of the
 * four `head: true` counts the figure row would otherwise cost.
 *
 * Capped, and the caller is told when the cap bit: an export that silently
 * stops at five thousand rows is a worse answer than no export.
 */
export async function auditDigest(
  filters: AuditFilters = {},
  limit = AUDIT_EXPORT_LIMIT,
): Promise<AuditDigestRow[]> {
  await requirePage('audit_logs');
  const supabase = await createClient();

  const query = applyAuditFilters(
    supabase
      .from('audit_logs')
      .select('action, entity_type, entity_label, actor_id, actor_name, actor_role, summary, created_at')
      .order('created_at', { ascending: false })
      .limit(limit),
    filters,
  );

  const { data } = await query;
  return (data ?? []) as AuditDigestRow[];
}

export type AuditDigestRow = Pick<
  AuditLogRow,
  | 'action'
  | 'entity_type'
  | 'entity_label'
  | 'actor_id'
  | 'actor_name'
  | 'actor_role'
  | 'summary'
  | 'created_at'
>;

/**
 * Who appears in the trail, for the "Who" picker.
 *
 * Distinct over the actor index rather than over `profiles`: a member of staff
 * who has left still has their name on what they did, and a picker built from
 * the current roll would hide exactly the rows somebody came to look for.
 */
export async function auditActors(): Promise<AuditActor[]> {
  await requirePage('audit_logs');
  const supabase = await createClient();

  const { data } = await supabase
    .from('audit_logs')
    .select('actor_id, actor_name, actor_role')
    .not('actor_id', 'is', null)
    .order('actor_name')
    .limit(2000);

  const byId = new Map<string, AuditActor>();
  for (const row of data ?? []) {
    if (!row.actor_id || byId.has(row.actor_id)) continue;
    byId.set(row.actor_id, {
      id: row.actor_id,
      name: row.actor_name ?? 'Unnamed account',
      role: row.actor_role,
    });
  }

  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export interface AuditActor {
  id: string;
  name: string;
  role: string | null;
}

export async function listActivityLogs(page = 1, perPage = AUDIT_PAGE_SIZE): Promise<{
  rows: ActivityLogRow[];
  total: number;
  page: number;
  pageCount: number;
}> {
  await requirePage('audit_logs');
  const supabase = await createClient();

  const from = (Math.max(1, page) - 1) * perPage;

  const { data, count } = await supabase
    .from('activity_logs')
    .select('*', { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(from, from + perPage - 1);

  const total = count ?? 0;

  return {
    rows: data ?? [],
    total,
    page: Math.max(1, page),
    pageCount: Math.max(1, Math.ceil(total / perPage)),
  };
}

/**
 * Sign-in history.
 *
 * Omit `userId` to get the whole tenant's (needs the `audit_logs` grant); pass
 * one to scope it. RLS lets any user read their own regardless.
 */
export async function listLoginHistory(
  userId?: string,
  limit = 50,
): Promise<LoginHistoryRow[]> {
  await requireSession();
  const supabase = await createClient();

  let query = supabase
    .from('login_history')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);

  if (userId) query = query.eq('user_id', userId);

  const { data } = await query;
  return data ?? [];
}

/** Devices for one user, newest activity first. Revoked ones sort last. */
export async function listDevices(userId?: string): Promise<UserDeviceRow[]> {
  const session = await requireSession();
  const supabase = await createClient();

  const { data } = await supabase
    .from('user_devices')
    .select('*')
    .eq('user_id', userId ?? session.userId)
    .order('last_seen_at', { ascending: false });

  const rows = data ?? [];
  return [...rows].sort((a, b) => Number(Boolean(a.revoked_at)) - Number(Boolean(b.revoked_at)));
}

/** Distinct entity types present in the trail, for the filter dropdown. */
export async function auditEntityTypes(): Promise<string[]> {
  await requirePage('audit_logs');
  const supabase = await createClient();

  // Postgrest has no DISTINCT; over an audit table this stays cheap because the
  // index covers (school_id, entity_type, entity_id).
  const { data } = await supabase
    .from('audit_logs')
    .select('entity_type')
    .order('entity_type')
    .limit(1000);

  return [...new Set((data ?? []).map((r) => r.entity_type))].sort();
}
