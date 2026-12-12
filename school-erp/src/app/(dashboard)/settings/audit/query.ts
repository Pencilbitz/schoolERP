import { format, subDays, startOfMonth } from 'date-fns';

import { auditModule, type AuditModuleKey } from '@/features/audit/catalogue';
import type { AuditFilters } from '@/features/audit/queries';
import type { AuditAction } from '@/types/database';

/**
 * The screen's state, and the one place it is read out of the address bar.
 *
 * Filters live in the URL because an audit finding is a thing people send each
 * other: "this link, third row down". Parsing that URL in three components is
 * how the export ends up filtered differently from the table it sits above, so
 * it happens once, here, and both the server page and the client boards use
 * the same two functions.
 */

/** Radix will not accept an empty string as a `SelectItem` value. */
export const ALL = '__all__';

export type PeriodKey = 'all' | 'today' | '7d' | '30d' | '90d' | 'month' | 'custom';

export interface AuditQuery {
  q: string;
  module: AuditModuleKey | typeof ALL;
  entity: string;
  action: AuditAction | typeof ALL;
  actor: string;
  period: PeriodKey;
  /** Always concrete `yyyy-MM-dd`, even when a preset put them there. */
  from: string;
  to: string;
  page: number;
  per: number;
}

/**
 * The presets, and the dates each one means.
 *
 * ── Why a preset resolves to real dates rather than staying a keyword ─────
 * "Last 7 days" evaluated on the server is seven days ending at the SERVER's
 * midnight, and the server is UTC while the school is in IST. A change made at
 * nine on Monday evening falls on Monday for the clerk who made it and on
 * Tuesday for the query — so a range picked here is turned into two dates by
 * the browser that picked it, and the server only ever sees the dates.
 *
 * `format`, not `toISOString`: the latter converts to UTC first, so local
 * midnight in IST serialises as the previous day.
 */
export const PERIODS: Array<{ key: PeriodKey; label: string; range?: () => [string, string] }> = [
  { key: 'all', label: 'Any time' },
  { key: 'today', label: 'Today', range: () => [iso(new Date()), iso(new Date())] },
  { key: '7d', label: 'Last 7 days', range: () => [iso(subDays(new Date(), 6)), iso(new Date())] },
  { key: '30d', label: 'Last 30 days', range: () => [iso(subDays(new Date(), 29)), iso(new Date())] },
  { key: '90d', label: 'Last 90 days', range: () => [iso(subDays(new Date(), 89)), iso(new Date())] },
  { key: 'month', label: 'This month', range: () => [iso(startOfMonth(new Date())), iso(new Date())] },
  { key: 'custom', label: 'Custom range…' },
];

function iso(date: Date): string {
  return format(date, 'yyyy-MM-dd');
}

export function periodRange(period: PeriodKey): [string, string] | null {
  return PERIODS.find((entry) => entry.key === period)?.range?.() ?? null;
}

const PERIOD_KEYS = PERIODS.map((period) => period.key);

/** Reads the address bar. Every unreadable value falls back to "no filter". */
export function parseAuditQuery(params: URLSearchParams | Record<string, string | undefined>): AuditQuery {
  const read = (key: string): string => {
    const value = params instanceof URLSearchParams ? params.get(key) : params[key];
    return value?.trim() ?? '';
  };

  const page = Number(read('page') || '1');
  const per = Number(read('per') || '50');
  const period = read('period') as PeriodKey;

  return {
    q: read('q'),
    module: (read('module') || ALL) as AuditQuery['module'],
    entity: read('entity') || ALL,
    action: (read('action') || ALL) as AuditQuery['action'],
    actor: read('actor') || ALL,
    period: PERIOD_KEYS.includes(period) ? period : 'all',
    from: read('from'),
    to: read('to'),
    page: Number.isFinite(page) && page > 0 ? page : 1,
    per: Number.isFinite(per) && per > 0 ? per : 50,
  };
}

/** Writes it back, dropping anything at its default so links stay readable. */
export function auditQueryToParams(query: AuditQuery): URLSearchParams {
  const params = new URLSearchParams();
  const set = (key: string, value: string) => {
    if (value && value !== ALL) params.set(key, value);
  };

  set('q', query.q.trim());
  set('module', query.module);
  set('entity', query.entity);
  set('action', query.action);
  set('actor', query.actor);
  if (query.period !== 'all') set('period', query.period);
  set('from', query.from);
  set('to', query.to);
  if (query.page > 1) params.set('page', String(query.page));
  if (query.per !== 50) params.set('per', String(query.per));

  return params;
}

/**
 * The screen's state as a database filter.
 *
 * `entityTypes` is the whole distinct list from the trail; the module is
 * expanded against it here rather than in SQL, because which module a table
 * belongs to is a rule this app owns and the database has never been told.
 * A module with no types present sends an impossible filter on purpose — an
 * empty table is the honest answer to "show me Library" in a school that has
 * never touched the library.
 */
export function auditFiltersFrom(query: AuditQuery, entityTypes: string[]): AuditFilters {
  const filters: AuditFilters = {
    page: query.page,
    perPage: query.per,
  };

  if (query.q.trim()) filters.search = query.q.trim();
  if (query.action !== ALL) filters.action = query.action;
  if (query.actor !== ALL) filters.actorId = query.actor;
  if (query.from) filters.from = query.from;
  if (query.to) filters.to = query.to;

  if (query.entity !== ALL) {
    filters.entityType = query.entity;
  } else if (query.module !== ALL) {
    const types = entityTypes.filter((type) => auditModule(type) === query.module);
    filters.entityTypes = types.length > 0 ? types : ['__none__'];
  }

  return filters;
}
