import 'server-only';

import { dayAfter, schoolToday } from '@/lib/school-time';
import { createClient } from '@/lib/supabase/server';
import type { DashPoint, DashSlice } from '@/types/database';

/**
 * What the fee dashboard knows beyond `fees_dashboard()`.
 *
 * The RPC totals the year: collected, receipts, fines, by month, by mode, by
 * class, and the challan and refund counts. That answers "how much has come in"
 * and stops. Everything here answers the questions a bursar asks *next* — which
 * heads the money actually landed on, who took it, what is sitting in a queue
 * waiting for a signature, which cheques are still uncleared, and what was
 * back-dated. None of those can be read off a total.
 *
 * ── Two horizons, named separately ─────────────────────────────────────────
 * Year figures come from the RPC, because SQL can sum a whole session without
 * PostgREST's 1000-row cap turning a correct total into a quietly wrong one.
 * Anything that needs a receipt's own columns — who keyed it, when it was keyed
 * against the day it is dated, what it settled — is computed over a BOUNDED
 * recent window instead, and every panel built from it says so on its face.
 * A "top collector of the year" that silently sampled the first thousand
 * receipts would be the most trusted wrong number on the page.
 *
 * Both horizons are scoped to the SAME session. The window is short, not wide:
 * it narrows how far back the analysis reaches, never which year it is about.
 *
 * ── Why the queues are counted, not listed ─────────────────────────────────
 * Waivers, concessions, cancellations and refunds each have their own screen
 * that lists them properly. The dashboard's job is to say a queue is not empty
 * and hand the reader to the screen that works it, so these are counts and sums
 * over small status-filtered reads, never a page of rows the dashboard would
 * then have to render.
 */

/** How far back the receipt-level analysis reaches. A month of counter work. */
export const RECENT_DAYS = 30;

/** A ceiling high enough for a month at a large school, low enough to be a page. */
const WINDOW_LIMIT = 5000;

/** Small status-filtered reads. A school past this in one session is not real. */
const QUEUE_LIMIT = 2000;

export interface CollectorRow {
  id: string;
  name: string;
  receipts: number;
  amount: number;
}

export interface QueueStat {
  n: number;
  amount: number;
}

export interface FeeDashboardAnalytics {
  /** The bounded horizon every `recent` figure below is measured over. */
  window: {
    from: string;
    to: string;
    days: number;
    /** True when the window holds more receipts than one page — figures are partial. */
    truncated: boolean;
  };

  recent: {
    receipts: number;
    collected: number;
    /** Receipted but not earned — deposits and parked change (0281). */
    heldOnAccount: number;
    /** Fees settled out of balances banked on an earlier day (0281). */
    fromWallet: number;
    fines: number;
    /** Mean live receipt, or 0 when nothing came in. */
    average: number;
    largest: number;
    /** Receipts dated before the day they were keyed — see `paid_on` (0277). */
    backdated: number;
    cancelled: QueueStat;
    /** Money in per day across the window, oldest first. */
    byDay: DashPoint[];
    /** Which days of the week the counter is actually busy. */
    byWeekday: DashPoint[];
    /** Who took the money, largest first. */
    byCollector: CollectorRow[];
    /**
     * Collected in the window by nobody the row names.
     *
     * `created_by` is null on anything imported, seeded or written by a
     * migration. A leaderboard that quietly omitted it would report a fraction
     * of the window's money as though it were all of it.
     */
    withoutCollector: number;
    /** What the money settled, by head, largest first. */
    byHead: DashSlice[];
    /** Collected in the window that no allocation attributes to a head. */
    unattributed: number;
  };

  /** Waiting on a signature. Each one is somebody blocked. */
  queues: {
    waivers: QueueStat;
    concessions: QueueStat;
    cancellations: QueueStat;
    /** Refunds approved but not yet counted anywhere else on the page. */
    refundsApproved: QueueStat;
  };

  /** Raised case by case, outside every price list (0271). */
  adhoc: QueueStat;

  /** Paper the school is physically holding (0279). */
  instruments: {
    open: number;
    faceValue: number;
    /** Face value not yet drawn against by any receipt. */
    unused: number;
  };

  /** Cheques the bank sent back (0179). Cancellations nobody at the school chose. */
  bounced: QueueStat;

  /** Challans whose `valid_till` has passed and which are still unpaid. */
  challansExpired: QueueStat;
}

/** `days` before `date`, as another 'YYYY-MM-DD'. UTC, so no zone can shift it. */
function daysBefore(date: string, days: number): string {
  const at = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(at)) return date;
  return new Date(at - days * 86_400_000).toISOString().slice(0, 10);
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** A short axis label for a 'YYYY-MM-DD' — "04 Aug", matching what SQL emits. */
function dayLabel(date: string): string {
  const at = new Date(`${date}T00:00:00Z`);
  return `${date.slice(8, 10)} ${at.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })}`;
}

function sum(rows: { amount: number | string | null }[]): number {
  return rows.reduce((total, row) => total + (Number(row.amount) || 0), 0);
}

/**
 * The whole of the extra analysis, in as few round trips as the shape allows.
 *
 * `sessionId` scopes EVERYTHING, the recent window included.
 *
 * The day book scopes by day rather than by year, and it is right to: a receipt
 * keyed this morning against last year's session is still this morning's
 * counter work. This page is not the day book. Every other figure on it — the
 * hero, the monthly trend, today's total — comes from `fees_dashboard()` for
 * one session, and an unscoped window put two different answers to "how much
 * came in today" a hundred pixels apart. A bursar who spots that stops
 * believing the page, which costs more than the receipts it would have shown.
 */
export async function loadFeeDashboardAnalytics(
  sessionId: string | null,
): Promise<FeeDashboardAnalytics> {
  const supabase = await createClient();

  const to = schoolToday();
  const from = daysBefore(to, RECENT_DAYS - 1);

  /**
   * Scoped to the year on screen, or unscoped when the school has no session
   * selected. Written out per query rather than through a helper: postgrest-js
   * types a filtered builder differently from an unfiltered one, and a helper
   * that took both would have to widen the result type to `any` — which is the
   * thing that lets a renamed column reach production as `undefined`.
   */
  const bounced = supabase
    .from('fee_receipts')
    .select('amount')
    .not('bounced_at', 'is', null)
    .limit(QUEUE_LIMIT);
  const windowReceipts = supabase
    .from('fee_receipts')
    .select(
      'id, amount, fine_amount, paid_on, created_at, created_by, deleted_at, payment_mode, wallet_credit',
      { count: 'exact' },
    )
    .gte('paid_on', from)
    .lte('paid_on', to)
    .order('paid_on')
    .limit(WINDOW_LIMIT);
  const waivers = supabase
    .from('fee_waivers')
    .select('amount, status')
    .eq('status', 'pending')
    .limit(QUEUE_LIMIT);
  const refunds = supabase
    .from('fee_refunds')
    .select('amount, status')
    .eq('status', 'approved')
    .limit(QUEUE_LIMIT);
  const adhoc = supabase.from('fee_adhoc_charges').select('amount').limit(QUEUE_LIMIT);
  const challans = supabase
    .from('fee_challans')
    .select('amount')
    .eq('status', 'issued')
    .not('valid_till', 'is', null)
    // Unpaid, and past the date the bank was told to stop accepting it.
    .lt('valid_till', to)
    .limit(QUEUE_LIMIT);

  const [
    windowResult,
    waiverResult,
    concessionResult,
    cancellationResult,
    refundResult,
    adhocResult,
    instrumentResult,
    bouncedResult,
    challanResult,
  ] = await Promise.all([
    sessionId ? windowReceipts.eq('academic_session_id', sessionId) : windowReceipts,

    sessionId ? waivers.eq('academic_session_id', sessionId) : waivers,

    // No session column on a concession — a discount follows the student, and
    // the year it applies to is the one the fee it discounts belongs to.
    supabase
      .from('student_fee_concessions')
      .select('id, status')
      .eq('status', 'pending')
      .limit(QUEUE_LIMIT),

    supabase
      .from('fee_cancellation_requests')
      .select('amount, status')
      .eq('status', 'pending')
      .limit(QUEUE_LIMIT),

    sessionId ? refunds.eq('academic_session_id', sessionId) : refunds,
    sessionId ? adhoc.eq('academic_session_id', sessionId) : adhoc,

    supabase
      .from('fee_instruments')
      .select('amount, utilised_amount, balance_amount')
      .is('closed_at', null)
      .limit(QUEUE_LIMIT),

    sessionId ? bounced.eq('academic_session_id', sessionId) : bounced,
    sessionId ? challans.eq('academic_session_id', sessionId) : challans,
  ]);

  const windowRows = windowResult.data ?? [];
  const live = windowRows.filter((row) => row.deleted_at === null);
  const cancelled = windowRows.filter((row) => row.deleted_at !== null);

  /* ---- The counter, day by day ----------------------------------------- */

  const perDay = new Map<string, number>();
  for (let cursor = from; cursor <= to; cursor = dayAfter(cursor)) perDay.set(cursor, 0);

  const perWeekday = new Array<number>(7).fill(0);
  const perCollector = new Map<string, { receipts: number; amount: number }>();

  let collected = 0;
  /*
   * The two wallet figures (0281), tracked in the same pass rather than in a
   * second one over the same rows.
   *
   *   held      — receipted, but not earned. A deposit, or the change off a
   *               payment the clerk put on account instead of forcing into an
   *               instalment. It is inside `collected`, because it did reach
   *               the drawer, and it settles nothing.
   *   fromWallet— settled out of a balance banked on some earlier day. Also
   *               inside `collected`, and NOT money that arrived today.
   *
   * `collected` deliberately keeps counting both, because it is the counter's
   * own figure — what was receipted, which is what `byDay` and `byCollector`
   * are breaking down. The day book's `net` is the drawer's figure and excludes
   * the second; the fee card's `received` is the income figure and excludes the
   * first. Three questions, three answers, each stated where it is asked.
   */
  let held = 0;
  let fromWallet = 0;
  let fines = 0;
  let largest = 0;
  let backdated = 0;
  let withoutCollector = 0;

  for (const row of live) {
    const amount = Number(row.amount) || 0;
    collected += amount;
    held += Number(row.wallet_credit) || 0;
    if (row.payment_mode === 'wallet') fromWallet += amount;
    fines += Number(row.fine_amount) || 0;
    if (amount > largest) largest = amount;

    perDay.set(row.paid_on, (perDay.get(row.paid_on) ?? 0) + amount);
    perWeekday[new Date(`${row.paid_on}T00:00:00Z`).getUTCDay()] += amount;

    // The receipt is dated before the day its row was written: somebody keyed
    // yesterday's cash this morning. Legitimate and worth being able to see.
    if (row.created_at.slice(0, 10) > row.paid_on) backdated += 1;

    if (row.created_by) {
      const at = perCollector.get(row.created_by) ?? { receipts: 0, amount: 0 };
      at.receipts += 1;
      at.amount += amount;
      perCollector.set(row.created_by, at);
    } else {
      withoutCollector += amount;
    }
  }

  /* ---- Who took it ------------------------------------------------------ */

  const collectorIds = [...perCollector.keys()];
  const liveIds = live.map((row) => row.id);

  const [{ data: profiles }, { data: allocations }] = await Promise.all([
    collectorIds.length
      ? supabase.from('profiles').select('id, full_name').in('id', collectorIds)
      : Promise.resolve({ data: [] as { id: string; full_name: string | null }[] }),
    liveIds.length
      ? supabase
          .from('fee_receipt_allocations')
          .select('fee_type_id, amount, fine_amount')
          // Chunked at the same ceiling the window is: a URL carrying five
          // thousand uuids is refused by the proxy long before Postgres sees it.
          .in('receipt_id', liveIds.slice(0, 1000))
          .limit(WINDOW_LIMIT)
      : Promise.resolve({ data: [] as { fee_type_id: string; amount: number; fine_amount: number }[] }),
  ]);

  const nameOf = new Map((profiles ?? []).map((row) => [row.id, row.full_name]));

  const byCollector: CollectorRow[] = collectorIds
    .map((id) => ({
      id,
      name: nameOf.get(id) ?? 'Removed user',
      receipts: perCollector.get(id)!.receipts,
      amount: perCollector.get(id)!.amount,
    }))
    .sort((a, b) => b.amount - a.amount);

  /* ---- What it settled -------------------------------------------------- */

  const perHead = new Map<string, number>();
  let allocated = 0;
  for (const row of allocations ?? []) {
    const value = (Number(row.amount) || 0) + (Number(row.fine_amount) || 0);
    allocated += value;
    perHead.set(row.fee_type_id, (perHead.get(row.fee_type_id) ?? 0) + value);
  }

  const headIds = [...perHead.keys()];
  // Retired heads included: money collected against a head the school has since
  // withdrawn still has to appear under its own name, or the breakdown is short
  // by exactly that head and says nothing about it.
  const { data: heads } = headIds.length
    ? await supabase.from('fee_types').select('id, name').in('id', headIds)
    : { data: [] as { id: string; name: string }[] };

  const headName = new Map((heads ?? []).map((row) => [row.id, row.name]));

  const byHead: DashSlice[] = headIds
    .map((id) => ({ id, name: headName.get(id) ?? 'Removed fee head', value: perHead.get(id)! }))
    .sort((a, b) => b.value - a.value);

  /* ---- The paper on the shelf ------------------------------------------- */

  const instruments = instrumentResult.data ?? [];

  return {
    window: {
      from,
      to,
      days: RECENT_DAYS,
      truncated: (windowResult.count ?? 0) > windowRows.length,
    },

    recent: {
      receipts: live.length,
      collected,
      fines,
      average: live.length > 0 ? Math.round(collected / live.length) : 0,
      largest,
      backdated,
      cancelled: { n: cancelled.length, amount: sum(cancelled) },
      byDay: [...perDay.entries()].map(([date, value]) => ({ label: dayLabel(date), value })),
      byWeekday: WEEKDAYS.map((label, index) => ({ label, value: perWeekday[index] })),
      byCollector,
      withoutCollector,
      byHead,
      heldOnAccount: held,
      fromWallet,
      /**
       * Money receipted that settles nothing and is not being deliberately
       * held.
       *
       * `held` is subtracted (0281) because a deposit is unattributed BY
       * DESIGN — that is what makes it a deposit — and counting it here would
       * put a school's advances under a heading that means "we cannot account
       * for this", which is the opposite of what it is.
       *
       * Never negative: an allocation total above the receipt total would be a
       * data fault, and a page reporting "-₹300 unattributed" teaches nobody.
       */
      unattributed: Math.max(0, collected - held - allocated),
    },

    queues: {
      waivers: { n: waiverResult.data?.length ?? 0, amount: sum(waiverResult.data ?? []) },
      concessions: { n: concessionResult.data?.length ?? 0, amount: 0 },
      cancellations: {
        n: cancellationResult.data?.length ?? 0,
        amount: sum(cancellationResult.data ?? []),
      },
      refundsApproved: {
        n: refundResult.data?.length ?? 0,
        amount: sum(refundResult.data ?? []),
      },
    },

    adhoc: { n: adhocResult.data?.length ?? 0, amount: sum(adhocResult.data ?? []) },

    instruments: {
      open: instruments.length,
      faceValue: sum(instruments),
      unused: instruments.reduce((total, row) => total + (Number(row.balance_amount) || 0), 0),
    },

    bounced: { n: bouncedResult.data?.length ?? 0, amount: sum(bouncedResult.data ?? []) },

    challansExpired: {
      n: challanResult.data?.length ?? 0,
      amount: sum(challanResult.data ?? []),
    },
  };
}
