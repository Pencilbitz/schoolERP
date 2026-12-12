import 'server-only';

import { likeOperand } from '@/lib/db/filter-text';
import { createClient } from '@/lib/supabase/server';
import { requirePage, requireTenant } from '@/lib/auth/session';
import type { ChatKeywordFilterRow, ChatMonitorRow, ChatReportRow, ChatReportStatus } from '@/types/database';

/**
 * Readers for chat moderation (0157) and monitoring (0156) admin screens.
 * Reads reuse the `communication_chat` grant that already gates
 * `createGroupConversation` — resolving a report or configuring a keyword
 * filter is an action on chat content, not a read of an append-only trail
 * (that stays `audit_logs`, see 0155's header). Monitor assignment reuses
 * `audit_logs` instead — see 0156's header for why.
 */

export const MODERATION_PAGE_SIZE = 25;

/** Kept in step with `ROWS_PER_PAGE` in `components/shared/board-atoms` — a
    server-paged board that rejects a size its own footer offers does it
    silently, and the reader just sees the page not change. */
export const MODERATION_PAGE_SIZES = [10, 25, 50, 100];

/** Which reports a moderator is looking at. */
export type ReportSource = 'all' | 'system' | 'human';

export interface ModerationFilters {
  status?: ChatReportStatus;
  source?: ReportSource;
  /** Matches the message snapshot, who wrote it, the thread, or the reason. */
  search?: string;
  page?: number;
  perPage?: number;
}

/**
 * One row of the queue, with every name it needs already resolved.
 *
 * `senderName` is the snapshot (0379) and not a join: the person who wrote a
 * message can leave the school between the report and the review, and a queue
 * that then shows a blank where the author was is a queue nobody can act on.
 * `reporterName` and `resolvedByName` ARE joins — both are members of staff or
 * a family the moderator can look up, and neither is the fact being judged.
 */
export interface ModerationReport extends ChatReportRow {
  reporterName: string | null;
  resolvedByName: string | null;
  /** How many reports in total sit on this same message, this status included. */
  duplicateCount: number;
  /** Every report id on this message with the same status — what a decision acts on. */
  siblingIds: string[];
}

export interface FlaggedReportsPage {
  rows: ModerationReport[];
  total: number;
  page: number;
  perPage: number;
  pageCount: number;
  /** Open / resolved / dismissed across the whole school, for the rail's counts. */
  tallies: Record<ChatReportStatus, number>;
  /** Open reports the keyword filter raised by itself, rather than a person. */
  openAutomatic: number;
  /** Open reports older than a week — the ones a queue quietly accumulates. */
  openStale: number;
}

const STALE_AFTER_DAYS = 7;

export async function listFlaggedReports(filters: ModerationFilters = {}): Promise<FlaggedReportsPage> {
  await requirePage('communication_chat');
  const supabase = await createClient();

  const status = filters.status ?? 'open';
  const source = filters.source ?? 'all';
  const search = (filters.search ?? '').trim();
  const requestedPerPage = filters.perPage ?? MODERATION_PAGE_SIZE;
  const perPage = MODERATION_PAGE_SIZES.includes(requestedPerPage) ? requestedPerPage : MODERATION_PAGE_SIZE;
  const page = Math.max(1, filters.page ?? 1);
  const from = (page - 1) * perPage;

  const staleBefore = new Date(Date.now() - STALE_AFTER_DAYS * 24 * 60 * 60 * 1000).toISOString();

  let listing = supabase.from('chat_reports').select('*', { count: 'exact' }).eq('status', status);

  // `reporter_id is null` is what "the keyword filter raised this, not a
  // person" means — see 0157's header. It is the single most useful cut of
  // this queue, because the two kinds want opposite reading: a human report is
  // a complaint to answer, an automatic one is usually a word list to tune.
  if (source === 'system') listing = listing.is('reporter_id', null);
  if (source === 'human') listing = listing.not('reporter_id', 'is', null);

  if (search) {
    const term = likeOperand(search);
    listing = listing.or(
      `message_preview.ilike.${term},sender_name.ilike.${term},conversation_name.ilike.${term},reason.ilike.${term}`,
    );
  }

  const [listed, open, resolved, dismissed, automatic, stale] = await Promise.all([
    listing.order('created_at', { ascending: false }).range(from, from + perPage - 1),
    supabase.from('chat_reports').select('id', { count: 'exact', head: true }).eq('status', 'open'),
    supabase.from('chat_reports').select('id', { count: 'exact', head: true }).eq('status', 'resolved'),
    supabase.from('chat_reports').select('id', { count: 'exact', head: true }).eq('status', 'dismissed'),
    supabase.from('chat_reports').select('id', { count: 'exact', head: true }).eq('status', 'open').is('reporter_id', null),
    supabase
      .from('chat_reports')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'open')
      .lt('created_at', staleBefore),
  ]);

  const rows = listed.data ?? [];
  const total = listed.count ?? 0;

  // Both name lookups in one round trip. A page of 25 reports is very often 25
  // rows naming three or four people between them.
  const personIds = [
    ...new Set(
      rows.flatMap((row) => [row.reporter_id, row.resolved_by]).filter((id): id is string => Boolean(id)),
    ),
  ];
  const { data: people } = personIds.length > 0
    ? await supabase.from('profiles').select('id, full_name').in('id', personIds)
    : { data: [] as { id: string; full_name: string | null }[] };
  const nameById = new Map((people ?? []).map((p) => [p.id, p.full_name]));

  // How many reports sit on each message at this status. A message four people
  // reported is four identical rows, and a moderator who decides it has decided
  // all four — the ids travel with the row so the decision can say so.
  const messageIds = [...new Set(rows.map((row) => row.message_id))];
  const { data: siblings } = messageIds.length > 0
    ? await supabase.from('chat_reports').select('id, message_id').eq('status', status).in('message_id', messageIds)
    : { data: [] as { id: string; message_id: string }[] };

  const siblingsByMessage = new Map<string, string[]>();
  for (const row of siblings ?? []) {
    const list = siblingsByMessage.get(row.message_id) ?? [];
    list.push(row.id);
    siblingsByMessage.set(row.message_id, list);
  }

  return {
    rows: rows.map((row) => ({
      ...row,
      reporterName: row.reporter_id ? nameById.get(row.reporter_id) ?? null : null,
      resolvedByName: row.resolved_by ? nameById.get(row.resolved_by) ?? null : null,
      duplicateCount: siblingsByMessage.get(row.message_id)?.length ?? 1,
      siblingIds: siblingsByMessage.get(row.message_id) ?? [row.id],
    })),
    total,
    page,
    perPage,
    pageCount: Math.max(1, Math.ceil(total / perPage)),
    tallies: {
      open: open.count ?? 0,
      resolved: resolved.count ?? 0,
      dismissed: dismissed.count ?? 0,
    },
    openAutomatic: automatic.count ?? 0,
    openStale: stale.count ?? 0,
  };
}

export async function listKeywordFilters(): Promise<ChatKeywordFilterRow[]> {
  await requirePage('communication_chat');
  const supabase = await createClient();

  const { data } = await supabase.from('chat_keyword_filters').select('*').order('keyword');
  return data ?? [];
}

export interface ModerationContextLine {
  id: string;
  body: string | null;
  createdAt: string;
  senderName: string;
  isTarget: boolean;
  isDeleted: boolean;
}

/**
 * The exchange a flagged message sits in.
 *
 * Read through `moderation_message_context` (0379) rather than `messages`,
 * because a moderator is almost never a participant of the conversation they
 * are judging and `messages_select` would hand back nothing. That is exactly
 * why the gate is `edit` rather than the module's `view`: stepping past
 * `messages_select` is a moderator's privilege, and `view` is merely what
 * using chat at all requires. The RPC re-checks it, and additionally refuses a
 * message that is not the subject of a report.
 */
export async function getReportContext(messageId: string, span = 4): Promise<ModerationContextLine[]> {
  await requirePage('communication_chat', 'edit');
  const supabase = await createClient();

  const { data, error } = await supabase.rpc('moderation_message_context', {
    p_message_id: messageId,
    p_span: span,
  });
  if (error || !data) return [];

  return data.map((line) => ({
    id: line.id,
    body: line.body,
    createdAt: line.created_at,
    senderName: line.sender_name,
    isTarget: line.is_target,
    isDeleted: line.is_deleted,
  }));
}

export interface ChatMonitorWithNames extends ChatMonitorRow {
  monitorName: string | null;
  scopeName: string | null;
}

/** Every monitor assignment in the school, with the monitor's and scope's display name resolved. */
export async function listChatMonitors(): Promise<ChatMonitorWithNames[]> {
  await requirePage('audit_logs');
  const supabase = await createClient();

  const { data: monitors } = await supabase.from('chat_monitors').select('*').order('created_at', { ascending: false });
  const rows = monitors ?? [];
  if (rows.length === 0) return [];

  const profileIds = [...new Set(rows.map((r) => r.monitor_profile_id))];
  const sectionIds = [...new Set(rows.filter((r) => r.scope_kind === 'section').map((r) => r.section_id).filter((v): v is string => v !== null))];
  const departmentIds = [...new Set(rows.filter((r) => r.scope_kind === 'department').map((r) => r.department_id).filter((v): v is string => v !== null))];

  const [{ data: profiles }, { data: sections }, { data: departments }] = await Promise.all([
    profileIds.length > 0 ? supabase.from('profiles').select('id, full_name').in('id', profileIds) : Promise.resolve({ data: [] as { id: string; full_name: string | null }[] }),
    sectionIds.length > 0
      ? supabase.from('conversations').select('sync_section_id, name').eq('group_kind', 'class').in('sync_section_id', sectionIds)
      : Promise.resolve({ data: [] as { sync_section_id: string | null; name: string | null }[] }),
    departmentIds.length > 0
      ? supabase.from('conversations').select('sync_department_id, name').eq('group_kind', 'department').in('sync_department_id', departmentIds)
      : Promise.resolve({ data: [] as { sync_department_id: string | null; name: string | null }[] }),
  ]);

  const nameByProfile = new Map((profiles ?? []).map((p) => [p.id, p.full_name]));
  const nameBySection = new Map((sections ?? []).map((s) => [s.sync_section_id, s.name]));
  const nameByDepartment = new Map((departments ?? []).map((d) => [d.sync_department_id, d.name]));

  return rows.map((row) => ({
    ...row,
    monitorName: nameByProfile.get(row.monitor_profile_id) ?? null,
    scopeName:
      row.scope_kind === 'school'
        ? 'The whole school'
        : row.scope_kind === 'section'
          ? (nameBySection.get(row.section_id) ?? null)
          : (nameByDepartment.get(row.department_id) ?? null),
  }));
}

export interface ScopeOption {
  id: string;
  label: string;
}

/**
 * Every section, labeled "Class — Section" the same way sync_section_chat_group
 * names its group. Shared by the monitor-assignment screen (audit_logs) and
 * the broadcast-list dialog (communication_chat) — gated only on a valid
 * session, since a class/section name isn't sensitive; the actions that
 * actually act on a scope (saveMonitor, createBroadcast) hold their own gate.
 */
export async function listSectionScopeOptions(): Promise<ScopeOption[]> {
  await requireTenant();
  const supabase = await createClient();

  const { data: sections } = await supabase.from('sections').select('id, name, class_id').order('name');
  const classIds = [...new Set((sections ?? []).map((s) => s.class_id))];
  const { data: classes } = classIds.length > 0
    ? await supabase.from('classes').select('id, name').in('id', classIds)
    : { data: [] as { id: string; name: string }[] };
  const classNameById = new Map((classes ?? []).map((c) => [c.id, c.name]));

  return (sections ?? []).map((s) => ({
    id: s.id,
    label: `${classNameById.get(s.class_id) ?? 'Class'} - ${s.name}`,
  }));
}

export async function listDepartmentScopeOptions(): Promise<ScopeOption[]> {
  await requireTenant();
  const supabase = await createClient();

  const { data } = await supabase.from('departments').select('id, name').order('name');
  return (data ?? []).map((d) => ({ id: d.id, label: d.name }));
}

/** Staff who may be assigned as a monitor or added to a broadcast list. */
export async function listStaffCandidates(): Promise<{ id: string; fullName: string }[]> {
  await requirePage('audit_logs');
  const supabase = await createClient();

  const { data } = await supabase
    .from('profiles')
    .select('id, full_name')
    .in('role', ['admin', 'staff', 'teacher'])
    .order('full_name');
  return (data ?? []).map((p) => ({ id: p.id, fullName: p.full_name ?? 'Unknown' }));
}
