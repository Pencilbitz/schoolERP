import { chatEventArea, type ChatActivityArea } from '@/features/chat/activity-catalogue';
import type { ChatActivityFilters } from '@/features/chat/activity-log-queries';

/**
 * The screen's state, and the one place it is read out of the address bar.
 *
 * ── Why the periods come from the audit screen ────────────────────────────
 * They are the same seven presets, resolved the same way, on the sibling tab
 * of the same section of Settings — and a second copy is how "Last 7 days"
 * ends up meaning six days here and seven next door. `PERIODS` is re-exported
 * below so this module stays the only import the board needs.
 */
import {
  ALL,
  PERIODS,
  periodRange,
  type PeriodKey,
} from '@/app/(dashboard)/settings/audit/query';

export { ALL, PERIODS, periodRange };
export type { PeriodKey };

export interface ChatActivityQuery {
  q: string;
  area: ChatActivityArea | typeof ALL;
  event: string;
  actor: string;
  /** One conversation, reached by clicking through from a row. */
  conversation: string;
  /** The three acts that are not "chat happening" — see CHAT_SENSITIVE_EVENTS. */
  sensitive: boolean;
  period: PeriodKey;
  /** Always concrete `yyyy-MM-dd`, even when a preset put them there. */
  from: string;
  to: string;
  page: number;
  per: number;
}

const PERIOD_KEYS: PeriodKey[] = ['all', 'today', '7d', '30d', '90d', 'month', 'custom'];

const DEFAULT_PER = 50;

/** Reads the address bar. Every unreadable value falls back to "no filter". */
export function parseChatActivityQuery(
  params: URLSearchParams | Record<string, string | undefined>,
): ChatActivityQuery {
  const read = (key: string): string => {
    const value = params instanceof URLSearchParams ? params.get(key) : params[key];
    return value?.trim() ?? '';
  };

  const page = Number(read('page') || '1');
  const per = Number(read('per') || String(DEFAULT_PER));
  const period = read('period') as PeriodKey;

  return {
    q: read('q'),
    area: (read('area') || ALL) as ChatActivityQuery['area'],
    event: read('event') || ALL,
    actor: read('actor') || ALL,
    conversation: read('conversation'),
    sensitive: read('sensitive') === '1',
    period: PERIOD_KEYS.includes(period) ? period : 'all',
    from: read('from'),
    to: read('to'),
    page: Number.isFinite(page) && page > 0 ? page : 1,
    per: Number.isFinite(per) && per > 0 ? per : DEFAULT_PER,
  };
}

/** Writes it back, dropping anything at its default so links stay readable. */
export function chatActivityQueryToParams(query: ChatActivityQuery): URLSearchParams {
  const params = new URLSearchParams();
  const set = (key: string, value: string) => {
    if (value && value !== ALL) params.set(key, value);
  };

  set('q', query.q.trim());
  set('area', query.area);
  set('event', query.event);
  set('actor', query.actor);
  set('conversation', query.conversation);
  if (query.sensitive) params.set('sensitive', '1');
  if (query.period !== 'all') set('period', query.period);
  set('from', query.from);
  set('to', query.to);
  if (query.page > 1) params.set('page', String(query.page));
  if (query.per !== DEFAULT_PER) params.set('per', String(query.per));

  return params;
}

/**
 * The screen's state as a database filter.
 *
 * `eventTypes` is the whole list present in this school's trail; an AREA is
 * expanded against it here rather than in SQL, because which area an event
 * belongs to is a rule this app owns and the database has never been told. An
 * area with nothing in it sends an impossible filter on purpose — an empty
 * table is the honest answer to "show me Oversight" in a school where nobody
 * has ever monitored a thread.
 */
export function chatActivityFiltersFrom(
  query: ChatActivityQuery,
  eventTypes: string[],
  sensitiveEvents: string[],
): ChatActivityFilters {
  const filters: ChatActivityFilters = { page: query.page, perPage: query.per };

  if (query.q.trim()) filters.search = query.q.trim();
  if (query.actor !== ALL) filters.actorId = query.actor;
  if (query.conversation) filters.conversationId = query.conversation;
  if (query.from) filters.from = query.from;
  if (query.to) filters.to = query.to;

  /* Three narrowings on ONE axis, so they intersect rather than override.
     A chip that says "Worth a second look" over a table that is not filtered
     to it is precisely the lie the chip strip exists to prevent — so when a
     single event is chosen while the switch is on, the switch still applies,
     and an event that is not one of the six honestly returns nothing. The
     board keeps that from happening by accident: the switch clears an
     incompatible event, and the picker only offers the six while it is on. */
  if (query.event !== ALL) {
    if (query.sensitive && !sensitiveEvents.includes(query.event)) {
      filters.eventTypes = ['__none__'];
    } else {
      filters.eventType = query.event;
    }
  } else {
    const pool = query.sensitive
      ? eventTypes.filter((type) => sensitiveEvents.includes(type))
      : eventTypes;
    const narrowed =
      query.area === ALL ? pool : pool.filter((type) => chatEventArea(type) === query.area);

    // Only send the list when it is actually a narrowing: an `in` carrying
    // every type in the trail is a longer way of writing no filter at all, and
    // it goes stale the moment a new event type is recorded mid-page.
    if (query.sensitive || query.area !== ALL) {
      filters.eventTypes = narrowed.length > 0 ? narrowed : ['__none__'];
    }
  }

  return filters;
}
