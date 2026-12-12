import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import {
  ALERT_EVENTS,
  ALERT_MODULE_LABELS,
  type AlertModule,
} from '@/features/communication/alert-catalogue';
import {
  COMMUNICATION_AUDIENCE_LABELS,
  COMMUNICATION_CHANNEL_LABELS,
} from '@/features/communication/schema';
import { findCommunicationReport } from './definitions';

/**
 * Every communication report, run on the server.
 *
 * ── Why one module and not one endpoint per report ─────────────────────────
 * Eighteen reports over five tables, and every one of them is "read some rows,
 * group them, name the columns". The transport module answers its reports from
 * a 1,700-line API route with a branch per path; this is the same idea with the
 * branching in one `switch` and the columns travelling WITH the rows, which is
 * what lets the client screen stay generic instead of carrying a column spec
 * per report that has to be kept in step with the query.
 *
 * ── Every read is RLS-scoped ───────────────────────────────────────────────
 * The caller's own client, never the service role: `message_log`,
 * `communications` and the alert log are all school-scoped by policy, and a
 * report that reached across tenants would be the worst possible bug in this
 * particular module. Nothing here filters by `school_id` by hand, because doing
 * so would suggest the policy was not trusted.
 *
 * ── Grouping is done here, not in SQL ──────────────────────────────────────
 * PostgREST cannot GROUP BY, and adding eighteen views for eighteen reports is
 * eighteen migrations to keep in step with a catalogue that will change. The
 * row counts are school-scale — a busy year is thousands, not millions — so the
 * grouping passes run in TypeScript over a bounded read. `MAX_ROWS` is what
 * keeps that promise honest, and a report that hits it says so rather than
 * quietly reporting on a prefix.
 */

/** The ceiling on any single read. A report that reaches it declares itself. */
const MAX_ROWS = 5000;

export type ReportFormat = 'text' | 'number' | 'percent' | 'date' | 'datetime';

export interface ReportColumn {
  key: string;
  label: string;
  format?: ReportFormat;
  align?: 'left' | 'right';
}

export type ReportCell = string | number | null;

export interface ReportResult {
  columns: ReportColumn[];
  rows: Record<string, ReportCell>[];
  /** The figures above the table. Named by the report, never guessed. */
  summary?: { label: string; value: string }[];
  /** "How to read this" — what the report does NOT count. */
  notes?: string[];
}

export interface ReportFilters {
  fromDate?: string;
  toDate?: string;
  channel?: string;
  status?: string;
  module?: string;
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

/** `toDate` is inclusive: "to 3 September" must include the 3rd, all day. */
function endOfDay(date: string): string {
  return `${date}T23:59:59.999`;
}

function startOfDay(date: string): string {
  return `${date}T00:00:00.000`;
}

function channelLabel(value: string): string {
  return (
    COMMUNICATION_CHANNEL_LABELS[value as keyof typeof COMMUNICATION_CHANNEL_LABELS] ?? value
  );
}

function audienceLabel(value: string): string {
  return (
    COMMUNICATION_AUDIENCE_LABELS[value as keyof typeof COMMUNICATION_AUDIENCE_LABELS] ?? value
  );
}

/**
 * A share, as a whole number.
 *
 * Zero attempted returns null rather than 0: "0% delivered" and "nothing was
 * attempted" are different answers, and printing the first for the second is
 * how a quiet month reads as a broken gateway.
 */
function rate(part: number, whole: number): number | null {
  if (whole <= 0) return null;
  return Math.round((part / whole) * 1000) / 10;
}

/** Title Case for a machine word — 'no_recipients' → 'No recipients'. */
function humanise(value: string): string {
  const spaced = value.replace(/[_.]/g, ' ').trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function truncated(count: number): string[] {
  return count >= MAX_ROWS
    ? [
        `Only the most recent ${MAX_ROWS.toLocaleString('en-IN')} records were read. Narrow the dates to see the rest.`,
      ]
    : [];
}

/** Rows keyed by one value, summed by a reducer — the whole grouping idiom. */
function groupBy<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows) {
    const value = key(row);
    const bucket = out.get(value);
    if (bucket) bucket.push(row);
    else out.set(value, [row]);
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Shared reads                                                               */
/* -------------------------------------------------------------------------- */

interface CampaignRow {
  id: string;
  title: string;
  channel: string;
  channels: string[] | null;
  audience: string;
  status: string;
  approval_status: string;
  sent_at: string | null;
  scheduled_for: string | null;
  created_at: string;
  delivered_count: number;
  failed_count: number;
  template_id: string | null;
  class_name: string | null;
  section: string | null;
  error: string | null;
}

async function readCampaigns(
  supabase: SupabaseClient,
  filters: ReportFilters,
  options: { dateColumn?: 'sent_at' | 'created_at' } = {},
): Promise<CampaignRow[]> {
  const dateColumn = options.dateColumn ?? 'created_at';

  let query = supabase
    .from('communications')
    .select(
      'id, title, channel, channels, audience, status, approval_status, sent_at, scheduled_for, created_at, delivered_count, failed_count, template_id, class_name, section, error',
    )
    .order(dateColumn, { ascending: false })
    .limit(MAX_ROWS);

  if (filters.fromDate) query = query.gte(dateColumn, startOfDay(filters.fromDate));
  if (filters.toDate) query = query.lte(dateColumn, endOfDay(filters.toDate));
  if (filters.status) query = query.eq('status', filters.status);

  const { data, error } = await query;
  if (error) throw new Error(error.message);

  const rows = (data ?? []) as CampaignRow[];

  /**
   * The channel filter is applied here, not in SQL.
   *
   * A campaign since 0143 carries a LIST of channels and keeps `channel` as
   * the first of them. Filtering on the scalar alone would drop a smart-mode
   * campaign that reached parents by SMS because its first channel was push —
   * a message the school demonstrably sent, missing from a report about what
   * it sent.
   */
  if (!filters.channel) return rows;
  return rows.filter(
    (row) => row.channel === filters.channel || (row.channels ?? []).includes(filters.channel!),
  );
}

interface LogRow {
  id: string;
  channel: string;
  purpose: string;
  recipient: string;
  status: string;
  provider: string | null;
  error: string | null;
  preview: string | null;
  created_at: string;
}

async function readMessageLog(
  supabase: SupabaseClient,
  filters: ReportFilters,
  options: { status?: string | string[] } = {},
): Promise<LogRow[]> {
  let query = supabase
    .from('message_log')
    .select('id, channel, purpose, recipient, status, provider, error, preview, created_at')
    .order('created_at', { ascending: false })
    .limit(MAX_ROWS);

  if (filters.fromDate) query = query.gte('created_at', startOfDay(filters.fromDate));
  if (filters.toDate) query = query.lte('created_at', endOfDay(filters.toDate));
  if (filters.channel) query = query.eq('channel', filters.channel);

  const status = options.status ?? filters.status;
  if (Array.isArray(status)) query = query.in('status', status);
  else if (status) query = query.eq('status', status);

  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []) as LogRow[];
}

interface AlertLogRow {
  id: string;
  event_key: string;
  fired_at: string;
  status: string;
  channels: string[] | null;
  recipients: number;
  sent: number;
  failed: number;
  skipped: number;
  detail: string | null;
}

async function readAlertLog(
  supabase: SupabaseClient,
  filters: ReportFilters,
  options: { status?: string[] } = {},
): Promise<AlertLogRow[]> {
  let query = supabase
    .from('communication_alert_log')
    .select('id, event_key, fired_at, status, channels, recipients, sent, failed, skipped, detail')
    .order('fired_at', { ascending: false })
    .limit(MAX_ROWS);

  if (filters.fromDate) query = query.gte('fired_at', startOfDay(filters.fromDate));
  if (filters.toDate) query = query.lte('fired_at', endOfDay(filters.toDate));
  if (options.status) query = query.in('status', options.status);
  else if (filters.status) query = query.eq('status', filters.status);

  const { data, error } = await query;
  if (error) throw new Error(error.message);

  const rows = (data ?? []) as AlertLogRow[];
  if (!filters.module) return rows;

  const inModule = new Set(
    ALERT_EVENTS.filter((event) => event.module === filters.module).map((event) => event.key),
  );
  return rows.filter((row) => inModule.has(row.event_key));
}

interface TemplateRow {
  id: string;
  name: string;
  title: string;
  channel: string;
  audience: string;
  category: string;
  event_key: string | null;
  sender_id: string | null;
  approval_status: string;
  dlt_template_id: string | null;
  approval_date: string | null;
  approval_note: string | null;
  is_active: boolean;
  created_at: string;
}

async function readTemplates(
  supabase: SupabaseClient,
  filters: ReportFilters,
): Promise<TemplateRow[]> {
  let query = supabase
    .from('communication_templates')
    .select(
      'id, name, title, channel, audience, category, event_key, sender_id, approval_status, dlt_template_id, approval_date, approval_note, is_active, created_at',
    )
    .order('name')
    .limit(MAX_ROWS);

  if (filters.channel) query = query.eq('channel', filters.channel);

  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []) as TemplateRow[];
}

/* -------------------------------------------------------------------------- */
/* The runner                                                                 */
/* -------------------------------------------------------------------------- */

export async function runCommunicationReport(
  supabase: SupabaseClient,
  reportId: string,
  filters: ReportFilters,
): Promise<ReportResult> {
  if (!findCommunicationReport(reportId)) {
    throw new Error('There is no report with that name.');
  }

  switch (reportId) {
    case 'campaign-register':
      return campaignRegister(supabase, filters);
    case 'channel-summary':
      return channelSummary(supabase, filters);
    case 'audience-summary':
      return audienceSummary(supabase, filters);
    case 'monthly-trend':
      return monthlyTrend(supabase, filters);
    case 'pending-queue':
      return pendingQueue(supabase, filters);
    case 'approval-trail':
      return approvalTrail(supabase, filters);

    case 'delivery-log':
      return deliveryLog(supabase, filters);
    case 'failed-deliveries':
      return failedDeliveries(supabase, filters);
    case 'failure-reasons':
      return failureReasons(supabase, filters);
    case 'unreachable-recipients':
      return unreachableRecipients(supabase, filters);
    case 'purpose-summary':
      return purposeSummary(supabase, filters);
    case 'provider-summary':
      return providerSummary(supabase, filters);

    case 'alert-firing-log':
      return alertFiringLog(supabase, filters);
    case 'alert-coverage':
      return alertCoverage(supabase, filters);
    case 'alert-failures':
      return alertFailures(supabase, filters);

    case 'template-register':
      return templateRegister(supabase, filters);
    case 'registration-status':
      return registrationStatus(supabase, filters);
    case 'template-usage':
      return templateUsage(supabase, filters);

    default:
      throw new Error('That report is in the catalogue but has no query behind it yet.');
  }
}

/* -------------------------------------------------------------------------- */
/* 1 — Campaigns                                                              */
/* -------------------------------------------------------------------------- */

async function campaignRegister(
  supabase: SupabaseClient,
  filters: ReportFilters,
): Promise<ReportResult> {
  const campaigns = await readCampaigns(supabase, filters);

  const delivered = campaigns.reduce((sum, row) => sum + (row.delivered_count ?? 0), 0);
  const failed = campaigns.reduce((sum, row) => sum + (row.failed_count ?? 0), 0);

  return {
    columns: [
      { key: 'date', label: 'Date', format: 'datetime' },
      { key: 'title', label: 'Campaign' },
      { key: 'channels', label: 'Channels' },
      { key: 'audience', label: 'Audience' },
      { key: 'status', label: 'Status' },
      { key: 'delivered', label: 'Delivered', format: 'number', align: 'right' },
      { key: 'failed', label: 'Failed', format: 'number', align: 'right' },
      { key: 'approval', label: 'Approval' },
    ],
    rows: campaigns.map((row) => ({
      // The date it went out where there is one; a draft is dated by when it
      // was written, which is the only date it has.
      date: row.sent_at ?? row.created_at,
      title: row.title,
      channels: (row.channels?.length ? row.channels : [row.channel]).map(channelLabel).join(', '),
      audience: row.class_name
        ? `${audienceLabel(row.audience)} · ${row.class_name}${row.section ? ` ${row.section}` : ''}`
        : audienceLabel(row.audience),
      status: humanise(row.status),
      delivered: row.delivered_count ?? 0,
      failed: row.failed_count ?? 0,
      approval: row.approval_status === 'not_required' ? '—' : humanise(row.approval_status),
    })),
    summary: [
      { label: 'Campaigns', value: campaigns.length.toLocaleString('en-IN') },
      { label: 'Deliveries', value: delivered.toLocaleString('en-IN') },
      { label: 'Failures', value: failed.toLocaleString('en-IN') },
      {
        label: 'Got through',
        value: rate(delivered, delivered + failed) === null ? '—' : `${rate(delivered, delivered + failed)}%`,
      },
    ],
    notes: [
      'One campaign is one row, however many people it reached. A notice to four hundred parents is one row and four hundred deliveries.',
      '“Delivered” means the provider accepted it, not that a parent read it.',
      ...truncated(campaigns.length),
    ],
  };
}

async function channelSummary(
  supabase: SupabaseClient,
  filters: ReportFilters,
): Promise<ReportResult> {
  const campaigns = await readCampaigns(supabase, filters);

  /**
   * A smart-mode campaign counts once against EACH channel it was allowed to
   * spend, because that is the question the row answers: "what did we send by
   * SMS". The campaign totals are not split between them — nothing in the
   * record says which of the four hundred went by which — so the delivered and
   * failed columns are attributed whole, and the note says so rather than
   * letting a reader add the column up and get more than the school sent.
   */
  const buckets = new Map<string, { campaigns: number; delivered: number; failed: number }>();
  for (const row of campaigns) {
    const channels = row.channels?.length ? row.channels : [row.channel];
    for (const channel of new Set(channels)) {
      const bucket = buckets.get(channel) ?? { campaigns: 0, delivered: 0, failed: 0 };
      bucket.campaigns += 1;
      bucket.delivered += row.delivered_count ?? 0;
      bucket.failed += row.failed_count ?? 0;
      buckets.set(channel, bucket);
    }
  }

  const rows = [...buckets.entries()]
    .map(([channel, bucket]) => ({
      channel: channelLabel(channel),
      campaigns: bucket.campaigns,
      delivered: bucket.delivered,
      failed: bucket.failed,
      share: rate(bucket.delivered, bucket.delivered + bucket.failed),
    }))
    .sort((a, b) => b.campaigns - a.campaigns);

  return {
    columns: [
      { key: 'channel', label: 'Channel' },
      { key: 'campaigns', label: 'Campaigns', format: 'number', align: 'right' },
      { key: 'delivered', label: 'Delivered', format: 'number', align: 'right' },
      { key: 'failed', label: 'Failed', format: 'number', align: 'right' },
      { key: 'share', label: 'Got through', format: 'percent', align: 'right' },
    ],
    rows,
    summary: [
      { label: 'Channels used', value: rows.length.toLocaleString('en-IN') },
      { label: 'Campaigns', value: campaigns.length.toLocaleString('en-IN') },
    ],
    notes: [
      'A campaign sent in smart mode is counted against every channel it was allowed to use. So the campaign column can add up to more than the number of campaigns.',
      'Delivery counts are per campaign. They are not split between its channels — the record does not say which person was reached on which.',
      ...truncated(campaigns.length),
    ],
  };
}

async function audienceSummary(
  supabase: SupabaseClient,
  filters: ReportFilters,
): Promise<ReportResult> {
  const campaigns = await readCampaigns(supabase, filters);
  const grouped = groupBy(campaigns, (row) => row.audience);

  const rows = [...grouped.entries()]
    .map(([audience, list]) => {
      const delivered = list.reduce((sum, row) => sum + (row.delivered_count ?? 0), 0);
      const failed = list.reduce((sum, row) => sum + (row.failed_count ?? 0), 0);
      return {
        audience: audienceLabel(audience),
        campaigns: list.length,
        delivered,
        failed,
        share: rate(delivered, delivered + failed),
        last: list.reduce<string | null>(
          (latest, row) => {
            const stamp = row.sent_at ?? row.created_at;
            return latest && latest > stamp ? latest : stamp;
          },
          null,
        ),
      };
    })
    .sort((a, b) => b.campaigns - a.campaigns);

  return {
    columns: [
      { key: 'audience', label: 'Audience' },
      { key: 'campaigns', label: 'Campaigns', format: 'number', align: 'right' },
      { key: 'delivered', label: 'Delivered', format: 'number', align: 'right' },
      { key: 'failed', label: 'Failed', format: 'number', align: 'right' },
      { key: 'share', label: 'Got through', format: 'percent', align: 'right' },
      { key: 'last', label: 'Last sent', format: 'datetime' },
    ],
    rows,
    summary: [{ label: 'Campaigns', value: campaigns.length.toLocaleString('en-IN') }],
    notes: [
      'The audience is the one CHOSEN when composing, not the list it resolved to. A class picked in March is counted as that class even if the class has since been renamed.',
      ...truncated(campaigns.length),
    ],
  };
}

async function monthlyTrend(
  supabase: SupabaseClient,
  filters: ReportFilters,
): Promise<ReportResult> {
  const campaigns = await readCampaigns(supabase, filters, { dateColumn: 'created_at' });
  const grouped = groupBy(campaigns, (row) => (row.sent_at ?? row.created_at).slice(0, 7));

  const rows = [...grouped.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([month, list]) => {
      const delivered = list.reduce((sum, row) => sum + (row.delivered_count ?? 0), 0);
      const failed = list.reduce((sum, row) => sum + (row.failed_count ?? 0), 0);
      return {
        month: new Date(`${month}-01T00:00:00`).toLocaleDateString('en-IN', {
          month: 'long',
          year: 'numeric',
        }),
        campaigns: list.length,
        sent: list.filter((row) => row.status === 'sent').length,
        delivered,
        failed,
        share: rate(delivered, delivered + failed),
      };
    });

  return {
    columns: [
      { key: 'month', label: 'Month' },
      { key: 'campaigns', label: 'Campaigns', format: 'number', align: 'right' },
      { key: 'sent', label: 'Actually sent', format: 'number', align: 'right' },
      { key: 'delivered', label: 'Deliveries', format: 'number', align: 'right' },
      { key: 'failed', label: 'Failures', format: 'number', align: 'right' },
      { key: 'share', label: 'Got through', format: 'percent', align: 'right' },
    ],
    rows,
    summary: [
      { label: 'Months with activity', value: rows.length.toLocaleString('en-IN') },
      { label: 'Campaigns', value: campaigns.length.toLocaleString('en-IN') },
    ],
    notes: [
      'A campaign is counted into the month it was SENT; one still in draft is counted into the month it was written.',
      'A month with no campaigns has no row. An empty run of months is a gap in this table, not a row of zeros.',
      ...truncated(campaigns.length),
    ],
  };
}

async function pendingQueue(
  supabase: SupabaseClient,
  filters: ReportFilters,
): Promise<ReportResult> {
  // Everything that is not `sent`. The date filter is deliberately not applied:
  // a draft from last term is exactly what this report exists to surface.
  const campaigns = (await readCampaigns(supabase, { channel: filters.channel })).filter(
    (row) => row.status !== 'sent',
  );

  const rows = campaigns.map((row) => ({
    written: row.created_at,
    title: row.title,
    channels: (row.channels?.length ? row.channels : [row.channel]).map(channelLabel).join(', '),
    audience: audienceLabel(row.audience),
    holding:
      row.approval_status === 'pending'
        ? 'Waiting for approval'
        : row.approval_status === 'rejected'
          ? 'Rejected — not sent'
          : row.status === 'failed'
            ? 'Send failed'
            : row.scheduled_for
              ? 'Scheduled'
              : 'Draft — nobody has pressed send',
    scheduled: row.scheduled_for,
    error: row.error,
  }));

  const waiting = rows.filter((row) => row.holding === 'Waiting for approval').length;
  const failed = rows.filter((row) => row.holding === 'Send failed').length;

  return {
    columns: [
      { key: 'written', label: 'Written', format: 'datetime' },
      { key: 'title', label: 'Campaign' },
      { key: 'channels', label: 'Channels' },
      { key: 'audience', label: 'Audience' },
      { key: 'holding', label: 'Why it is still here' },
      { key: 'scheduled', label: 'Goes out', format: 'datetime' },
      { key: 'error', label: 'Error' },
    ],
    rows,
    summary: [
      { label: 'Not sent', value: rows.length.toLocaleString('en-IN') },
      { label: 'Waiting for approval', value: waiting.toLocaleString('en-IN') },
      { label: 'Send failed', value: failed.toLocaleString('en-IN') },
    ],
    notes: [
      'The date filter does not apply here. A draft from last term is the thing this report exists to find, and a window would hide it.',
      'A rejected campaign stays listed: it is a message somebody wrote and nobody sent, which is worth knowing about.',
    ],
  };
}

async function approvalTrail(
  supabase: SupabaseClient,
  filters: ReportFilters,
): Promise<ReportResult> {
  let query = supabase
    .from('communication_approval_events')
    .select('id, communication_id, action, remark, title, actor_id, created_at')
    .order('created_at', { ascending: false })
    .limit(MAX_ROWS);

  if (filters.fromDate) query = query.gte('created_at', startOfDay(filters.fromDate));
  if (filters.toDate) query = query.lte('created_at', endOfDay(filters.toDate));

  const { data, error } = await query;
  if (error) throw new Error(error.message);

  const events = (data ?? []) as {
    id: string;
    communication_id: string;
    action: string;
    remark: string | null;
    title: string | null;
    actor_id: string | null;
    created_at: string;
  }[];

  // The people, in one read. A join through the FK would be one round trip too,
  // but `communication_approval_events` has no view guaranteeing the profile is
  // readable, and a missing name must not cost the row.
  const actorIds = [...new Set(events.map((row) => row.actor_id).filter(Boolean))] as string[];
  const names = new Map<string, string>();
  if (actorIds.length > 0) {
    const { data: profiles } = await supabase
      .from('profiles')
      .select('id, full_name')
      .in('id', actorIds);
    for (const profile of profiles ?? []) {
      names.set(profile.id as string, (profile.full_name as string) ?? '');
    }
  }

  /**
   * How long the campaign waited, measured against its own submission.
   *
   * Per campaign rather than per row: the gap that matters is between somebody
   * asking and somebody answering, and both ends are events on the same
   * `communication_id`.
   */
  const submittedAt = new Map<string, string>();
  for (const row of [...events].reverse()) {
    if (row.action === 'submitted') submittedAt.set(row.communication_id, row.created_at);
  }

  const rows = events.map((row) => {
    const submitted = submittedAt.get(row.communication_id);
    const decided = row.action === 'approved' || row.action === 'rejected';
    const hours =
      decided && submitted
        ? Math.round(
            ((new Date(row.created_at).getTime() - new Date(submitted).getTime()) / 3_600_000) * 10,
          ) / 10
        : null;

    return {
      when: row.created_at,
      action: humanise(row.action),
      title: row.title ?? '—',
      actor: row.actor_id ? (names.get(row.actor_id) || 'Unknown') : 'System',
      waited: hours !== null && hours >= 0 ? hours : null,
      remark: row.remark,
    };
  });

  return {
    columns: [
      { key: 'when', label: 'When', format: 'datetime' },
      { key: 'action', label: 'Act' },
      { key: 'title', label: 'Campaign, as it then read' },
      { key: 'actor', label: 'By' },
      { key: 'waited', label: 'Hours waited', format: 'number', align: 'right' },
      { key: 'remark', label: 'Remark' },
    ],
    rows,
    summary: [
      { label: 'Events', value: rows.length.toLocaleString('en-IN') },
      {
        label: 'Approved',
        value: rows.filter((row) => row.action === 'Approved').length.toLocaleString('en-IN'),
      },
      {
        label: 'Rejected',
        value: rows.filter((row) => row.action === 'Rejected').length.toLocaleString('en-IN'),
      },
    ],
    notes: [
      'The title is the wording AS IT STOOD at that moment. An approver’s edit is a separate event with the text it produced, so a later change cannot rewrite what was agreed to.',
      '“Hours waited” is measured from the campaign’s submission and is only filled on the decision itself.',
      ...truncated(events.length),
    ],
  };
}

/* -------------------------------------------------------------------------- */
/* 2 — Delivery                                                               */
/* -------------------------------------------------------------------------- */

async function deliveryLog(
  supabase: SupabaseClient,
  filters: ReportFilters,
): Promise<ReportResult> {
  const log = await readMessageLog(supabase, filters);

  const sent = log.filter((row) => row.status === 'sent').length;
  const failed = log.filter((row) => row.status === 'failed').length;
  const skipped = log.filter((row) => row.status === 'skipped').length;

  return {
    columns: [
      { key: 'when', label: 'When', format: 'datetime' },
      { key: 'channel', label: 'Channel' },
      { key: 'recipient', label: 'Sent to' },
      { key: 'purpose', label: 'What for' },
      { key: 'status', label: 'Outcome' },
      { key: 'provider', label: 'Gateway' },
      { key: 'error', label: 'Why not' },
    ],
    rows: log.map((row) => ({
      when: row.created_at,
      channel: channelLabel(row.channel),
      recipient: row.recipient,
      purpose: humanise(row.purpose),
      status:
        row.status === 'sent'
          ? 'Accepted by gateway'
          : row.status === 'failed'
            ? 'Refused'
            : 'Skipped — never attempted',
      provider: row.provider ?? '—',
      error: row.error,
    })),
    summary: [
      { label: 'Attempts logged', value: log.length.toLocaleString('en-IN') },
      { label: 'Accepted', value: sent.toLocaleString('en-IN') },
      { label: 'Refused', value: failed.toLocaleString('en-IN') },
      { label: 'Skipped', value: skipped.toLocaleString('en-IN') },
    ],
    notes: [
      '“Accepted by gateway” is the furthest this product can see. A provider that accepts a message and drops it downstream — an unregistered SMS, most often — is recorded here as accepted.',
      'A skipped row was never attempted. The reason is in the last column — usually no number or address on file for that person, or the channel not being switched on for the school at all.',
      'The notice board is not logged here. Nothing is delivered for a notice — it is posted, and read or not read.',
      ...truncated(log.length),
    ],
  };
}

async function failedDeliveries(
  supabase: SupabaseClient,
  filters: ReportFilters,
): Promise<ReportResult> {
  const log = await readMessageLog(supabase, filters, { status: 'failed' });

  return {
    columns: [
      { key: 'when', label: 'When', format: 'datetime' },
      { key: 'channel', label: 'Channel' },
      { key: 'recipient', label: 'Address refused' },
      { key: 'purpose', label: 'What for' },
      { key: 'provider', label: 'Gateway' },
      { key: 'error', label: 'What the gateway said' },
    ],
    rows: log.map((row) => ({
      when: row.created_at,
      channel: channelLabel(row.channel),
      recipient: row.recipient,
      purpose: humanise(row.purpose),
      provider: row.provider ?? '—',
      error: row.error ?? 'No reason recorded',
    })),
    summary: [{ label: 'Refusals', value: log.length.toLocaleString('en-IN') }],
    notes: [
      'A refusal is the gateway saying no. It is not the same as a message that was accepted and then never arrived — for that, see the DLT registration report.',
      'An empty table is the good answer here.',
      ...truncated(log.length),
    ],
  };
}

async function failureReasons(
  supabase: SupabaseClient,
  filters: ReportFilters,
): Promise<ReportResult> {
  const log = await readMessageLog(supabase, filters, { status: ['failed', 'skipped'] });
  const grouped = groupBy(log, (row) => row.error?.trim() || 'No reason recorded');

  const rows = [...grouped.entries()]
    .map(([reason, list]) => ({
      reason,
      attempts: list.length,
      channels: [...new Set(list.map((row) => channelLabel(row.channel)))].sort().join(', '),
      people: new Set(list.map((row) => row.recipient)).size,
      last: list.reduce<string>(
        (latest, row) => (latest > row.created_at ? latest : row.created_at),
        '',
      ),
    }))
    .sort((a, b) => b.attempts - a.attempts);

  return {
    columns: [
      { key: 'reason', label: 'Reason' },
      { key: 'attempts', label: 'Times', format: 'number', align: 'right' },
      { key: 'people', label: 'People affected', format: 'number', align: 'right' },
      { key: 'channels', label: 'Channels' },
      { key: 'last', label: 'Last seen', format: 'datetime' },
    ],
    rows,
    summary: [
      { label: 'Distinct reasons', value: rows.length.toLocaleString('en-IN') },
      { label: 'Attempts affected', value: log.length.toLocaleString('en-IN') },
    ],
    notes: [
      'Refusals and skips are counted together on purpose. Both end with somebody not told, and a school fixing this wants one list, not two.',
      'Reasons are grouped by the exact text the gateway returned, so two wordings of the same problem are two rows.',
      ...truncated(log.length),
    ],
  };
}

async function unreachableRecipients(
  supabase: SupabaseClient,
  filters: ReportFilters,
): Promise<ReportResult> {
  const log = await readMessageLog(supabase, filters, { status: 'skipped' });

  /**
   * Keyed on a sentinel, not a space.
   *
   * A recipient is usually a bare number or address, but nothing guarantees it
   * — and a key split on the first space would file "Anita Rao <a@b.c>" under
   * "Anita", silently merging two people's misses into one row.
   */
  const SEP = '\u0000';
  const grouped = groupBy(log, (row) => `${row.recipient}${SEP}${row.channel}`);

  const rows = [...grouped.entries()]
    .map(([key, list]) => {
      const [recipient, channel] = key.split(SEP);
      /**
       * The distinct reasons, not the first one.
       *
       * A person can be skipped in March because the school held no number and
       * in August because the gateway was switched off, and printing only the
       * older of the two sends somebody to fix the wrong thing.
       */
      const reasons = [...new Set(list.map((row) => row.error?.trim()).filter(Boolean))];

      return {
        recipient: recipient || '(no address on file)',
        channel: channelLabel(channel),
        missed: list.length,
        purposes: [...new Set(list.map((row) => humanise(row.purpose)))].sort().join(', '),
        reason: reasons.length > 0 ? reasons.join(' · ') : 'No reason recorded',
        last: list.reduce<string>(
          (latest, row) => (latest > row.created_at ? latest : row.created_at),
          '',
        ),
      };
    })
    .sort((a, b) => b.missed - a.missed);

  return {
    columns: [
      { key: 'recipient', label: 'Who' },
      { key: 'channel', label: 'Channel' },
      { key: 'missed', label: 'Messages missed', format: 'number', align: 'right' },
      { key: 'purposes', label: 'What they missed' },
      { key: 'reason', label: 'Why' },
      { key: 'last', label: 'Last missed', format: 'datetime' },
    ],
    rows,
    summary: [
      { label: 'People missed', value: rows.length.toLocaleString('en-IN') },
      { label: 'Messages missed', value: log.length.toLocaleString('en-IN') },
    ],
    notes: [
      'Nothing here was attempted and nothing failed. The send path stopped before the gateway, which is why none of it appears as an error anywhere else.',
      'Read the reason before acting on the row. “No number on file” is fixed on the student, parent or staff record; “not switched on” is a channel this school has not set up, and no amount of tidying records will change it.',
      'A blank “who” is a row where even the address field was empty at the time.',
      ...truncated(log.length),
    ],
  };
}

async function purposeSummary(
  supabase: SupabaseClient,
  filters: ReportFilters,
): Promise<ReportResult> {
  const log = await readMessageLog(supabase, filters);
  const grouped = groupBy(log, (row) => row.purpose);

  const rows = [...grouped.entries()]
    .map(([purpose, list]) => {
      const sent = list.filter((row) => row.status === 'sent').length;
      const failed = list.filter((row) => row.status === 'failed').length;
      const skipped = list.filter((row) => row.status === 'skipped').length;
      return {
        purpose: humanise(purpose),
        attempts: list.length,
        sent,
        failed,
        skipped,
        share: rate(sent, list.length),
      };
    })
    .sort((a, b) => b.attempts - a.attempts);

  return {
    columns: [
      { key: 'purpose', label: 'What it was for' },
      { key: 'attempts', label: 'Recipients', format: 'number', align: 'right' },
      { key: 'sent', label: 'Accepted', format: 'number', align: 'right' },
      { key: 'failed', label: 'Refused', format: 'number', align: 'right' },
      { key: 'skipped', label: 'Skipped', format: 'number', align: 'right' },
      { key: 'share', label: 'Reached', format: 'percent', align: 'right' },
    ],
    rows,
    summary: [
      { label: 'Purposes', value: rows.length.toLocaleString('en-IN') },
      { label: 'Recipients', value: log.length.toLocaleString('en-IN') },
    ],
    notes: [
      'The purpose is what the system was doing, not what the message said. “Communication send” is the office composing a notice. Everything else is a module sending on its own.',
      '“Reached” counts only the accepted share. Skipped people are still counted in the total, because they are people the school meant to tell.',
      ...truncated(log.length),
    ],
  };
}

async function providerSummary(
  supabase: SupabaseClient,
  filters: ReportFilters,
): Promise<ReportResult> {
  const log = await readMessageLog(supabase, filters);
  const grouped = groupBy(log, (row) => `${row.provider ?? '(none recorded)'} ${row.channel}`);

  const rows = [...grouped.entries()]
    .map(([key, list]) => {
      const [provider, channel] = key.split(' ');
      const sent = list.filter((row) => row.status === 'sent').length;
      const failed = list.filter((row) => row.status === 'failed').length;
      const attempted = sent + failed;
      return {
        provider,
        channel: channelLabel(channel),
        attempted,
        sent,
        failed,
        skipped: list.filter((row) => row.status === 'skipped').length,
        share: rate(sent, attempted),
      };
    })
    .sort((a, b) => b.attempted - a.attempted);

  return {
    columns: [
      { key: 'provider', label: 'Gateway' },
      { key: 'channel', label: 'Channel' },
      { key: 'attempted', label: 'Attempted', format: 'number', align: 'right' },
      { key: 'sent', label: 'Accepted', format: 'number', align: 'right' },
      { key: 'failed', label: 'Refused', format: 'number', align: 'right' },
      { key: 'skipped', label: 'Skipped', format: 'number', align: 'right' },
      { key: 'share', label: 'Accepted share', format: 'percent', align: 'right' },
    ],
    rows,
    summary: [{ label: 'Gateways', value: rows.length.toLocaleString('en-IN') }],
    notes: [
      '“Attempted” leaves out skipped rows. A person with no number was never offered to a gateway, and counting them against it would blame the provider for the school’s own record.',
      'A gateway of “(none recorded)” means the send happened before the provider was written down, or by a path that does not name one.',
      ...truncated(log.length),
    ],
  };
}

/* -------------------------------------------------------------------------- */
/* 3 — Automatic alerts                                                       */
/* -------------------------------------------------------------------------- */

function alertTitle(eventKey: string): { title: string; module: string } {
  const event = ALERT_EVENTS.find((candidate) => candidate.key === eventKey);
  if (!event) return { title: eventKey, module: '—' };
  return { title: event.title, module: ALERT_MODULE_LABELS[event.module].label };
}

const ALERT_STATUS_WORDS: Record<string, string> = {
  sent: 'Sent',
  nothing_sent: 'Ran, told nobody',
  off: 'Switched off',
  no_channel: 'No channel ticked',
  no_recipients: 'Nobody matched',
  error: 'Error',
};

async function alertFiringLog(
  supabase: SupabaseClient,
  filters: ReportFilters,
): Promise<ReportResult> {
  const log = await readAlertLog(supabase, filters);

  return {
    columns: [
      { key: 'when', label: 'Fired at', format: 'datetime' },
      { key: 'module', label: 'Module' },
      { key: 'alert', label: 'Alert' },
      { key: 'status', label: 'Outcome' },
      { key: 'channels', label: 'Channels' },
      { key: 'recipients', label: 'Matched', format: 'number', align: 'right' },
      { key: 'sent', label: 'Told', format: 'number', align: 'right' },
      { key: 'failed', label: 'Failed', format: 'number', align: 'right' },
      { key: 'detail', label: 'Detail' },
    ],
    rows: log.map((row) => {
      const meta = alertTitle(row.event_key);
      return {
        when: row.fired_at,
        module: meta.module,
        alert: meta.title,
        status: ALERT_STATUS_WORDS[row.status] ?? humanise(row.status),
        channels: (row.channels ?? []).map(channelLabel).join(', ') || '—',
        recipients: row.recipients ?? 0,
        sent: row.sent ?? 0,
        failed: row.failed ?? 0,
        detail: row.detail,
      };
    }),
    summary: [
      { label: 'Runs', value: log.length.toLocaleString('en-IN') },
      {
        label: 'People told',
        value: log.reduce((sum, row) => sum + (row.sent ?? 0), 0).toLocaleString('en-IN'),
      },
      {
        label: 'Told nobody',
        value: log.filter((row) => (row.sent ?? 0) === 0).length.toLocaleString('en-IN'),
      },
    ],
    notes: [
      'An alert this build has never heard of still shows its key rather than a blank. The run happened, whatever this version calls it.',
      '“Matched” is how many people the rule found; “told” is how many of them the gateway accepted.',
      ...truncated(log.length),
    ],
  };
}

async function alertCoverage(
  supabase: SupabaseClient,
  filters: ReportFilters,
): Promise<ReportResult> {
  const [{ data: rules }, { data: templates }, log] = await Promise.all([
    supabase
      .from('communication_alert_rules')
      .select('event_key, is_enabled, channels, audience, lead_days, send_hour'),
    supabase
      .from('communication_templates')
      .select('event_key, channel, is_active')
      .not('event_key', 'is', null),
    readAlertLog(supabase, {}),
  ]);

  const ruleByKey = new Map(
    ((rules ?? []) as {
      event_key: string;
      is_enabled: boolean;
      channels: string[];
      audience: string;
      lead_days: number;
      send_hour: number | null;
    }[]).map((rule) => [rule.event_key, rule]),
  );

  const textByKey = new Map<string, number>();
  for (const template of (templates ?? []) as { event_key: string; is_active: boolean }[]) {
    if (!template.is_active) continue;
    textByKey.set(template.event_key, (textByKey.get(template.event_key) ?? 0) + 1);
  }

  // Newest first from the read, so the first row seen for an event is its
  // latest firing.
  const lastFired = new Map<string, string>();
  for (const row of log) if (!lastFired.has(row.event_key)) lastFired.set(row.event_key, row.fired_at);

  const events = ALERT_EVENTS.filter(
    (event) => !filters.module || event.module === (filters.module as AlertModule),
  );

  const rows = events
    .map((event) => {
      const rule = ruleByKey.get(event.key);
      const on = Boolean(rule?.is_enabled);
      const channels = rule?.channels ?? [];
      const texts = textByKey.get(event.key) ?? 0;

      return {
        module: ALERT_MODULE_LABELS[event.module].label,
        alert: event.title,
        state: !on
          ? 'Off'
          : channels.length === 0
            ? 'On, but no channel'
            : texts === 0
              ? 'On, but no wording'
              : 'On',
        channels: channels.map(channelLabel).join(', ') || '—',
        audience: rule ? audienceLabel(rule.audience) : '—',
        timing: !rule
          ? '—'
          : rule.lead_days > 0
            ? `${rule.lead_days} day(s) before`
            : 'As it happens',
        texts,
        last: lastFired.get(event.key) ?? null,
      };
    })
    .filter((row) => {
      if (!filters.status) return true;
      if (filters.status === 'on') return row.state.startsWith('On');
      if (filters.status === 'off') return row.state === 'Off';
      if (filters.status === 'attention') return row.state.includes('but');
      return true;
    })
    .sort((a, b) => a.module.localeCompare(b.module) || a.alert.localeCompare(b.alert));

  const armed = rows.filter((row) => row.state.startsWith('On')).length;

  return {
    columns: [
      { key: 'module', label: 'Module' },
      { key: 'alert', label: 'Alert' },
      { key: 'state', label: 'State' },
      { key: 'channels', label: 'Channels' },
      { key: 'audience', label: 'Audience' },
      { key: 'timing', label: 'Timing' },
      { key: 'texts', label: 'Wordings on file', format: 'number', align: 'right' },
      { key: 'last', label: 'Last fired', format: 'datetime' },
    ],
    rows,
    summary: [
      { label: 'Alerts available', value: rows.length.toLocaleString('en-IN') },
      { label: 'Switched on', value: armed.toLocaleString('en-IN') },
      {
        label: 'On but incomplete',
        value: rows.filter((row) => row.state.includes('but')).length.toLocaleString('en-IN'),
      },
    ],
    notes: [
      'Every event this product can send is listed, whether or not this school has switched it on. A list of only the armed ones cannot answer "what else could we be sending".',
      '“On, but no wording” is the case worth acting on: the rule fires, finds no text to send, and tells nobody.',
      '“Last fired” looks at the whole alert log and ignores the date filter. The useful answer is when it last ran at all.',
    ],
  };
}

async function alertFailures(
  supabase: SupabaseClient,
  filters: ReportFilters,
): Promise<ReportResult> {
  const log = await readAlertLog(supabase, filters, {
    status: ['error', 'no_channel', 'no_recipients', 'nothing_sent'],
  });

  return {
    columns: [
      { key: 'when', label: 'Fired at', format: 'datetime' },
      { key: 'module', label: 'Module' },
      { key: 'alert', label: 'Alert' },
      { key: 'status', label: 'What went wrong' },
      { key: 'recipients', label: 'Matched', format: 'number', align: 'right' },
      { key: 'skipped', label: 'Skipped', format: 'number', align: 'right' },
      { key: 'detail', label: 'Detail' },
    ],
    rows: log.map((row) => {
      const meta = alertTitle(row.event_key);
      return {
        when: row.fired_at,
        module: meta.module,
        alert: meta.title,
        status: ALERT_STATUS_WORDS[row.status] ?? humanise(row.status),
        recipients: row.recipients ?? 0,
        skipped: row.skipped ?? 0,
        detail: row.detail,
      };
    }),
    summary: [{ label: 'Runs that told nobody', value: log.length.toLocaleString('en-IN') }],
    notes: [
      'These runs happened. Nothing here is an alert that failed to run — an alert that never ran leaves no row at all, which is what the coverage report is for.',
      '“Nobody matched” is often correct: an absence alert on a day with no absentees has nothing to say.',
      ...truncated(log.length),
    ],
  };
}

/* -------------------------------------------------------------------------- */
/* 4 — Templates                                                              */
/* -------------------------------------------------------------------------- */

const TEMPLATE_APPROVAL_WORDS: Record<string, string> = {
  none: 'Not registered',
  submitted: 'Awaiting approval',
  approved: 'Approved',
  rejected: 'Rejected',
};

async function templateRegister(
  supabase: SupabaseClient,
  filters: ReportFilters,
): Promise<ReportResult> {
  let templates = await readTemplates(supabase, filters);
  if (filters.status === 'active') templates = templates.filter((row) => row.is_active);
  if (filters.status === 'hidden') templates = templates.filter((row) => !row.is_active);

  return {
    columns: [
      { key: 'name', label: 'Template' },
      { key: 'title', label: 'Message title' },
      { key: 'channel', label: 'Channel' },
      { key: 'audience', label: 'Audience' },
      { key: 'module', label: 'Module' },
      { key: 'alert', label: 'Automatic alert' },
      { key: 'state', label: 'In the composer' },
    ],
    rows: templates.map((row) => ({
      name: row.name,
      title: row.title,
      channel: channelLabel(row.channel),
      audience: audienceLabel(row.audience),
      module: humanise(row.category),
      alert: row.event_key ? alertTitle(row.event_key).title : '—',
      state: row.is_active ? 'Yes' : 'Hidden',
    })),
    summary: [
      { label: 'Templates', value: templates.length.toLocaleString('en-IN') },
      {
        label: 'Behind an alert',
        value: templates.filter((row) => row.event_key).length.toLocaleString('en-IN'),
      },
      {
        label: 'Hidden',
        value: templates.filter((row) => !row.is_active).length.toLocaleString('en-IN'),
      },
    ],
    notes: [
      'A template named against an automatic alert is the wording that alert sends. The rest are offered in the composer for somebody to pick.',
      'Hidden templates are kept, not deleted — the campaigns sent from them still point here.',
    ],
  };
}

async function registrationStatus(
  supabase: SupabaseClient,
  filters: ReportFilters,
): Promise<ReportResult> {
  const templates = (await readTemplates(supabase, filters)).filter(
    (row) => row.channel === 'sms' || row.channel === 'whatsapp',
  );

  const rows = templates.map((row) => {
    const missing: string[] = [];
    if (row.approval_status !== 'approved') missing.push('not approved');
    if (!row.dlt_template_id) missing.push('no template ID');
    if (!row.sender_id) missing.push('no sender ID');

    return {
      name: row.name,
      channel: channelLabel(row.channel),
      sender: row.sender_id ?? '—',
      registration: TEMPLATE_APPROVAL_WORDS[row.approval_status] ?? humanise(row.approval_status),
      dlt: row.dlt_template_id ?? '—',
      approved: row.approval_date,
      carries: missing.length === 0 ? 'Yes' : 'No',
      missing: missing.length === 0 ? '—' : missing.join(', '),
      note: row.approval_note,
    };
  });

  const carrying = rows.filter((row) => row.carries === 'Yes').length;

  return {
    columns: [
      { key: 'name', label: 'Template' },
      { key: 'channel', label: 'Channel' },
      { key: 'carries', label: 'Can carry' },
      { key: 'missing', label: 'What is missing' },
      { key: 'registration', label: 'Registration' },
      { key: 'sender', label: 'Sender ID' },
      { key: 'dlt', label: 'DLT / template ID' },
      { key: 'approved', label: 'Approved on', format: 'date' },
      { key: 'note', label: 'What the operator said' },
    ],
    rows,
    summary: [
      { label: 'SMS & WhatsApp templates', value: rows.length.toLocaleString('en-IN') },
      { label: 'Can carry', value: carrying.toLocaleString('en-IN') },
      { label: 'Cannot', value: (rows.length - carrying).toLocaleString('en-IN') },
    ],
    notes: [
      'Only SMS and WhatsApp are listed. Email, push and the notice board need no registration, and rows for them would be a column of “not needed”.',
      'A message sent from a template that cannot carry is not refused. An Indian gateway accepts it and drops it later, so the sender sees “sent” and the family sees nothing.',
      'Approved with no template ID counts as cannot carry: the ID is what the gateway matches against.',
    ],
  };
}

async function templateUsage(
  supabase: SupabaseClient,
  filters: ReportFilters,
): Promise<ReportResult> {
  const [templates, campaigns] = await Promise.all([
    readTemplates(supabase, { channel: filters.channel }),
    readCampaigns(supabase, filters),
  ]);

  const used = new Map<string, { count: number; last: string }>();
  for (const campaign of campaigns) {
    if (!campaign.template_id) continue;
    const stamp = campaign.sent_at ?? campaign.created_at;
    const current = used.get(campaign.template_id);
    used.set(campaign.template_id, {
      count: (current?.count ?? 0) + 1,
      last: current && current.last > stamp ? current.last : stamp,
    });
  }

  const rows = templates
    .map((template) => {
      const usage = used.get(template.id);
      return {
        name: template.name,
        channel: channelLabel(template.channel),
        module: humanise(template.category),
        campaigns: usage?.count ?? 0,
        last: usage?.last ?? null,
        state: template.is_active ? 'In the composer' : 'Hidden',
      };
    })
    .sort((a, b) => b.campaigns - a.campaigns || a.name.localeCompare(b.name));

  const freeText = campaigns.filter((row) => !row.template_id).length;

  return {
    columns: [
      { key: 'name', label: 'Template' },
      { key: 'channel', label: 'Channel' },
      { key: 'module', label: 'Module' },
      { key: 'campaigns', label: 'Campaigns sent', format: 'number', align: 'right' },
      { key: 'last', label: 'Last used', format: 'datetime' },
      { key: 'state', label: 'State' },
    ],
    rows,
    summary: [
      { label: 'Templates', value: rows.length.toLocaleString('en-IN') },
      {
        label: 'Never used',
        value: rows.filter((row) => row.campaigns === 0).length.toLocaleString('en-IN'),
      },
      { label: 'Campaigns typed by hand', value: freeText.toLocaleString('en-IN') },
    ],
    notes: [
      'A campaign counts against a template only if it was composed FROM it. A campaign typed by hand that happens to use the same words counts as free text.',
      'The automatic alerts do not send campaigns. So a template behind an alert can be doing a great deal of work and still show zero here.',
      ...truncated(campaigns.length),
    ],
  };
}
