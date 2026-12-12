import 'server-only';

import { dayRange, startOfMonth, schoolToday } from '@/lib/school-time';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { PAYMENT_MODES } from '@/features/fees/collection-rules';
import type { PaymentMode } from '@/types/database';

/**
 * Fee reports — what came in over a period, broken down the ways a school asks.
 *
 * ── What this reports on, and what it does not ─────────────────────────────
 * Everything here is the COLLECTION side: receipts, what they settled, and what
 * went back out. That is exact and cheap, because a receipt is a record of a
 * thing that happened and its allocations say which heads it cleared.
 *
 * It deliberately does not aggregate the DEMAND side — what the school charged
 * across every class — because that is not stored anywhere. A student's bill is
 * computed from their fee category, the class price list, the schedule and
 * every concession that reaches them; the only honest way to total it for a
 * whole school is to compute it per student. `loadClassDues` already does that
 * one class at a time and the Fee Dues screen shows it. A number here that
 * silently sampled, cached or approximated it would be the most trusted figure
 * on the page and the one most likely to be wrong.
 *
 * ── Why unattributed money gets its own line ───────────────────────────────
 * A receipt taken as a round figure "towards fees" clears no named head. It is
 * real money and it belongs in the total, but adding it to Tuition because
 * Tuition is the biggest head would be the application inventing an answer the
 * school never gave. So the head breakdown carries it as its own row, and the
 * two figures reconcile.
 *
 * ── Why cancelled receipts are excluded but counted ────────────────────────
 * A cancelled receipt is money the school has stopped claiming, so it cannot
 * sit in "collected". But a period where ₹40,000 was reversed is a period
 * somebody should look at, so the count and the amount are reported beside the
 * total rather than dropped.
 */

/** A page of receipts big enough for a month at a large school. */
const LIMIT = 5000;

export interface ReportSlice {
  key: string;
  name: string;
  /** Fee money, excluding penalty. */
  amount: number;
  /** Late fees collected against this slice. */
  fine: number;
  count: number;
}

export interface LedgerSlice extends ReportSlice {
  /**
   * Income, or money the school is holding.
   *
   * Carried on the slice so the screen can total the two apart without
   * re-reading the ledgers. Null on the "Not mapped" row, which is the whole
   * point of that row: nobody has said which it is.
   */
  group: 'income' | 'liability' | null;
}

export interface FeeReports {
  from: string;
  to: string;
  /** True when the range holds more receipts than one page, so totals are partial. */
  truncated: boolean;

  /** Live receipts only — this is the figure that reconciles to the bank. */
  collected: number;
  /** How much of `collected` was penalty rather than fee. */
  fineCollected: number;
  receiptCount: number;

  /** Reversed inside the range: taken and given back. */
  cancelledAmount: number;
  cancelledCount: number;
  refundedAmount: number;
  refundCount: number;

  byHead: ReportSlice[];
  /**
   * The same money, grouped the way an accountant reads it (0187).
   *
   * Several heads land in one ledger, and the collapse is not one a report can
   * guess — which is why it is a mapping a school records rather than something
   * derived from names. A head nobody has mapped is grouped under "Not mapped"
   * rather than dropped: a total that quietly omits a head is the failure this
   * whole module is written against.
   */
  byLedger: LedgerSlice[];
  /** Collected that no allocation attributes to a head. */
  unattributed: number;
  byClass: ReportSlice[];
  byMode: ReportSlice[];
  byDay: { date: string; amount: number }[];
}

function sortDown(rows: ReportSlice[]): ReportSlice[] {
  return rows.sort((a, b) => b.amount + b.fine - (a.amount + a.fine));
}

export async function loadFeeReports(
  requestedFrom?: string | null,
  requestedTo?: string | null,
): Promise<FeeReports> {
  await requirePage('fees');
  const supabase = await createClient();

  // Defaults to this month rather than today: a report opened with one day in
  // it looks broken, and "how are we doing" is a monthly question.
  const today = schoolToday();
  const { from, to, startsAt, endsBefore } = dayRange(
    requestedFrom || startOfMonth(today),
    requestedTo || today,
  );

  const { data: receiptRows, count } = await supabase
    .from('fee_receipts')
    .select(
      'id, amount, fine_amount, payment_mode, paid_on, deleted_at, class_id, student_id',
      { count: 'exact' },
    )
    // The day the money arrived, on the same rule the Day Book now follows
    // (0277): a collection report for August has to include August's cash
    // whenever somebody got round to keying it.
    .gte('paid_on', from)
    .lte('paid_on', to)
    .order('paid_on')
    .limit(LIMIT);

  const receipts = receiptRows ?? [];
  const live = receipts.filter((row) => row.deleted_at === null);
  const cancelled = receipts.filter((row) => row.deleted_at !== null);

  const liveIds = live.map((row) => row.id);

  const [{ data: allocations }, { data: types }, { data: classes }, { data: refunds }] =
    await Promise.all([
      liveIds.length
        ? supabase
            .from('fee_receipt_allocations')
            .select('receipt_id, fee_type_id, amount, fine_amount')
            .in('receipt_id', liveIds)
        : Promise.resolve({ data: [] }),
      // Unfiltered on purpose. A receipt allocated last year against a head
      // since retired still has to appear in last year's report under its own
      // name, and dropping it would make the by-head total disagree with the
      // collected figure directly above it.
      supabase.from('fee_types').select('id, name, ledger_id'),
      supabase.from('classes').select('id, name, sort_order').order('sort_order'),
      // Refunds count against the period they were APPROVED in, not the period
      // of the receipt they reverse: the money left the school on the later day
      // and that is the day the bank statement shows it.
      supabase
        .from('fee_refunds')
        .select('amount, decided_at, status')
        .eq('status', 'approved')
        .gte('decided_at', startsAt)
        .lt('decided_at', endsBefore),
    ]);

  const typeName = new Map((types ?? []).map((row) => [row.id, row.name]));
  const ledgerOfType = new Map((types ?? []).map((row) => [row.id, row.ledger_id]));
  const className = new Map((classes ?? []).map((row) => [row.id, row.name]));

  // Retired ledgers included, for the same reason retired heads are.
  const { data: ledgerRows } = await supabase
    .from('fee_ledgers')
    .select('id, name, ledger_group')
    .order('sort_order')
    .order('name');
  const ledgerById = new Map((ledgerRows ?? []).map((row) => [row.id, row]));

  /* ---- Collected ------------------------------------------------------- */
  const collected = live.reduce((sum, row) => sum + Number(row.amount), 0);
  const fineCollected = live.reduce((sum, row) => sum + Number(row.fine_amount ?? 0), 0);

  /* ---- By head, and by the ledger each head is reported under ----------- */
  const heads = new Map<string, ReportSlice>();
  const ledgers = new Map<string, LedgerSlice>();
  const UNMAPPED = 'unmapped';
  let allocatedTotal = 0;

  for (const row of allocations ?? []) {
    const amount = Number(row.amount);
    const fine = Number(row.fine_amount ?? 0);
    allocatedTotal += amount + fine;

    const slice = heads.get(row.fee_type_id) ?? {
      key: row.fee_type_id,
      name: typeName.get(row.fee_type_id) ?? 'Removed fee head',
      amount: 0,
      fine: 0,
      count: 0,
    };
    slice.amount += amount;
    slice.fine += fine;
    slice.count += 1;
    heads.set(row.fee_type_id, slice);

    /**
     * The same rupee again, under the account it is reported in.
     *
     * Built from the SAME loop rather than by re-grouping `heads` afterwards,
     * so the two totals cannot drift: every allocation is added to exactly one
     * head and exactly one ledger, and `allocatedTotal` is counted once.
     *
     * A head with no ledger falls into one visible bucket. It is never
     * silently dropped — an accountant reading a ledger report that is short by
     * one head's collection has no way of knowing it is short.
     */
    const ledgerId = ledgerOfType.get(row.fee_type_id) ?? null;
    const ledger = ledgerId ? (ledgerById.get(ledgerId) ?? null) : null;
    const key = ledger?.id ?? UNMAPPED;

    const into = ledgers.get(key) ?? {
      key,
      name: ledger?.name ?? 'Not mapped to a ledger',
      group: ledger ? (ledger.ledger_group as 'income' | 'liability') : null,
      amount: 0,
      fine: 0,
      count: 0,
    };
    into.amount += amount;
    into.fine += fine;
    into.count += 1;
    ledgers.set(key, into);
  }

  /* ---- By class and by mode -------------------------------------------- */
  const byClassMap = new Map<string, ReportSlice>();
  const byModeMap = new Map<string, ReportSlice>();
  const byDayMap = new Map<string, number>();

  for (const row of live) {
    const amount = Number(row.amount);
    const fine = Number(row.fine_amount ?? 0);

    const classKey = row.class_id ?? 'none';
    const klass = byClassMap.get(classKey) ?? {
      key: classKey,
      name: row.class_id ? (className.get(row.class_id) ?? 'Removed class') : 'No class',
      amount: 0,
      fine: 0,
      count: 0,
    };
    // `amount` already includes the fine, so the fee part is the difference —
    // adding both would double-count every penalty in the class total.
    klass.amount += amount - fine;
    klass.fine += fine;
    klass.count += 1;
    byClassMap.set(classKey, klass);

    const mode = byModeMap.get(row.payment_mode) ?? {
      key: row.payment_mode,
      name: row.payment_mode,
      amount: 0,
      fine: 0,
      count: 0,
    };
    mode.amount += amount - fine;
    mode.fine += fine;
    mode.count += 1;
    byModeMap.set(row.payment_mode, mode);

    // `paid_on` is already the school's own calendar day (0277), so there is no
    // offset arithmetic left to do — and no timezone left to get wrong.
    byDayMap.set(row.paid_on, (byDayMap.get(row.paid_on) ?? 0) + amount);
  }

  const knownModes = new Set<string>(PAYMENT_MODES as readonly string[]);
  for (const slice of byModeMap.values()) {
    if (!knownModes.has(slice.key)) slice.name = slice.key;
  }

  return {
    from,
    to,
    truncated: (count ?? 0) > LIMIT,

    collected,
    fineCollected,
    receiptCount: live.length,

    cancelledAmount: cancelled.reduce((sum, row) => sum + Number(row.amount), 0),
    cancelledCount: cancelled.length,
    refundedAmount: (refunds ?? []).reduce((sum, row) => sum + Number(row.amount), 0),
    refundCount: (refunds ?? []).length,

    byHead: sortDown([...heads.values()]),
    byLedger: sortDown([...ledgers.values()]) as LedgerSlice[],
    unattributed: Math.max(0, collected - allocatedTotal),
    byClass: sortDown([...byClassMap.values()]),
    byMode: sortDown([...byModeMap.values()]),
    byDay: [...byDayMap.entries()]
      .map(([date, amount]) => ({ date, amount }))
      .sort((a, b) => a.date.localeCompare(b.date)),
  };
}

export type { PaymentMode };
