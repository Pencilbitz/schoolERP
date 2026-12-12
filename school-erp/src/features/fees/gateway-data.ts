import 'server-only';

import { createClient } from '@/lib/supabase/server';
import type {
  FeePaymentOrderRow,
  GatewayAdjustmentRow,
  GatewaySettlementRow,
} from '@/types/database';

/**
 * Everything the payment-gateway module reads, and the arithmetic it agrees on.
 *
 * ── Why one module and not a loader per page ───────────────────────────────
 * Because the five screens are five views of ONE question — "does the money in
 * the bank match the money the software says was collected" — and a figure that
 * differs between two of them destroys the answer. The overview says ₹11,222
 * settled; the settlements page says ₹11,220; the bursar now trusts neither and
 * goes back to the spreadsheet they were using before.
 *
 * So the totals are computed once, here, from the same rows, and every page
 * renders what this returns. Anything a screen wants to show that is not
 * derivable from these types is a change here, not a second query over there.
 *
 * ── The names a screen may use ─────────────────────────────────────────────
 * Deliberately not the gateway's vocabulary. "Captured", "settled" and
 * "reconciled" mean different things at different providers, and the office does
 * not use any of them. The words below are the ones a bursar uses:
 *
 *   collected   money families paid through the gateway
 *   arrived     money the gateway actually put in the bank
 *   deducted    what it kept on the way (fee, tax, chargebacks)
 *   awaiting    collected, but not yet in any payout
 *   unreceipted collected, and no receipt exists for it  ← the alarming one
 */

/** A payment, with the names it needs to be readable in a table. */
export interface GatewayTransaction {
  id: string;
  studentName: string;
  /** Needed by the resolve dialog, which offers this child's own adhoc charges. */
  studentId: string;
  className: string | null;
  amount: number;
  status: FeePaymentOrderRow['status'];
  /**
   * The gateway's charge, when the school passed it on (0315).
   *
   * `amount` is what the PARENT paid; a receipt for this payment is written for
   * `amount - convenienceFee`, because the surcharge was never the school's
   * money. Carried so a screen offering to re-allocate the payment can name the
   * figure it will actually put on a line.
   */
  convenienceFee: number;
  provider: string;
  providerOrderId: string | null;
  providerPaymentId: string | null;
  description: string | null;
  failureReason: string | null;
  /** The account the school said this money belongs to. */
  bankName: string | null;
  /** The gateway-side destination it was split into, if any. */
  destinationName: string | null;
  gatewayName: string | null;
  /** Null while it is still awaiting settlement. */
  settlementId: string | null;
  settlementUtr: string | null;
  /** The day the payout carrying this payment reached the bank. */
  settlementDate: string | null;
  /**
   * How the family paid — card, UPI, netbanking.
   *
   * Not a column: no gateway tells us before the payment happens, and the
   * schema has never had somewhere to put it. Read out of `last_event`, which
   * is the webhook body the adapter stored verbatim, so it is present on
   * anything settled through a webhook and null on everything else. Worth
   * surfacing because "which card was it" is the first question asked when a
   * family disputes a charge.
   */
  method: string | null;
  /**
   * What the family said they were paying for, with the heads named.
   *
   * From the order's `intent`, which is what the fee card put there when the
   * order was raised. It is the only record of a family's intention for a
   * payment that never became a receipt — so it is what a clerk resolving one
   * reads before deciding what the money buys.
   */
  charges: { label: string; amount: number }[];
  receiptId: string | null;
  receiptNo: string | null;
  createdAt: string;
  settledAt: string | null;
}

export interface GatewaySettlement extends GatewaySettlementRow {
  bankName: string | null;
  gatewayName: string | null;
  destinationName: string | null;
  /**
   * What the payments assigned to this payout add up to.
   *
   * The whole point of the settlements screen: `gross_amount` is what the
   * gateway SAYS the payout contained, and this is what our own records say
   * went into it. A difference is either an unassigned payment or a payment the
   * gateway settled that this system never raised — both worth knowing, and
   * neither visible from either number alone.
   */
  matchedAmount: number;
  matchedCount: number;
}

export interface GatewayAdjustment extends GatewayAdjustmentRow {
  gatewayName: string | null;
  settlementUtr: string | null;
}

export interface GatewayTotals {
  /** Money families paid, whatever became of it. */
  collected: number;
  collectedCount: number;
  /** Money that reached a bank account, as the payouts report it. */
  arrived: number;
  /** What the gateway kept: fee + tax + adjustments. A positive number. */
  deducted: number;
  /** Paid, but in no payout yet. Ordinary for a day or two; a worry after that. */
  awaiting: number;
  awaitingCount: number;
  /** Paid, and no receipt exists. The number this module was built to surface. */
  unreceipted: number;
  unreceiptedCount: number;
  failedCount: number;
  pendingCount: number;
}

export interface GatewayBoard {
  transactions: GatewayTransaction[];
  settlements: GatewaySettlement[];
  adjustments: GatewayAdjustment[];
  totals: GatewayTotals;
  banks: { id: string; name: string }[];
  gateways: { id: string; name: string }[];
  /** True when the school has never taken an online payment at all. */
  neverUsed: boolean;
}

function money(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

/** Paise-safe rounding, applied once at the end of every sum. */
function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * One read for the whole module.
 *
 * ── Why the joins are Maps and not PostgREST embeds ────────────────────────
 * The same reason `loadBankingBoard` gives: `Database` here declares tables and
 * not the relations between them, so an embed is untyped. Four small reads and
 * a Map is more code and less guessing.
 */
export async function loadGatewayBoard(options?: {
  /** ISO date. Filters transactions and payouts by when they happened. */
  from?: string | null;
  to?: string | null;
}): Promise<GatewayBoard> {
  const supabase = await createClient();

  const from = options?.from ?? null;
  const to = options?.to ?? null;

  let orderQuery = supabase
    .from('fee_payment_orders')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(500);

  if (from) orderQuery = orderQuery.gte('created_at', from);
  // `to` is a date and `created_at` a timestamp, so an inclusive upper bound has
  // to reach the end of that day. `lte('2026-09-04')` silently means midnight
  // and drops everything taken during the day the bursar asked about.
  if (to) orderQuery = orderQuery.lte('created_at', `${to}T23:59:59.999Z`);

  let settlementQuery = supabase
    .from('gateway_settlements')
    .select('*')
    .order('settled_on', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false });

  if (from) settlementQuery = settlementQuery.gte('settled_on', from);
  if (to) settlementQuery = settlementQuery.lte('settled_on', to);

  const [
    { data: orderData },
    { data: settlementData },
    { data: adjustmentData },
    { data: bankData },
    { data: gatewayData },
  ] = await Promise.all([
    orderQuery,
    settlementQuery,
    supabase
      .from('gateway_adjustments')
      .select('*')
      .order('occurred_on', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
      .limit(500),
    supabase.from('bank_accounts').select('id, name').order('name'),
    /*
     * Through the definer function — `payment_gateways` answers to
     * `integrations` and this module answers to `fees`, so reading the table
     * directly would name no merchant account on a school running two.
     */
    supabase.rpc('payment_gateway_options'),
  ]);

  const orders = (orderData ?? []) as FeePaymentOrderRow[];
  const settlementRows = (settlementData ?? []) as GatewaySettlementRow[];
  const adjustmentRows = (adjustmentData ?? []) as GatewayAdjustmentRow[];

  const banks = (bankData ?? []) as { id: string; name: string }[];
  const bankName = new Map(banks.map((row) => [row.id, row.name]));

  const gateways = ((gatewayData ?? []) as { id: string; name: string }[]).map((row) => ({
    id: row.id,
    name: row.name,
  }));
  const gatewayName = new Map(gateways.map((row) => [row.id, row.name]));

  const settlementByUtr = new Map(settlementRows.map((row) => [row.id, row.utr]));

  /* The names behind the ids the orders carry. */
  const studentIds = [...new Set(orders.map((row) => row.student_id).filter(Boolean))];
  const receiptIds = [...new Set(orders.map((row) => row.receipt_id).filter((id): id is string => !!id))];
  const destinationIds = [
    ...new Set(
      [...orders.map((row) => row.linked_account_id), ...settlementRows.map((row) => row.linked_account_id)]
        .filter((id): id is string => !!id),
    ),
  ];

  const [{ data: studentData }, { data: receiptData }, { data: destinationData }] = await Promise.all([
    studentIds.length
      ? supabase.from('students').select('id, first_name, last_name, class_name').in('id', studentIds)
      : Promise.resolve({ data: [] }),
    receiptIds.length
      ? supabase.from('fee_receipts').select('id, receipt_no').in('id', receiptIds)
      : Promise.resolve({ data: [] }),
    /*
     * Destinations through the definer function too (0310). A bursar may see
     * which account money settles through without holding the merchant account.
     */
    destinationIds.length
      ? supabase.rpc('payment_linked_account_options')
      : Promise.resolve({ data: [] }),
  ]);

  const students = new Map(
    ((studentData ?? []) as { id: string; first_name: string; last_name: string | null; class_name: string | null }[]).map(
      (row) => [row.id, row],
    ),
  );
  const receipts = new Map(
    ((receiptData ?? []) as { id: string; receipt_no: string | null }[]).map((row) => [row.id, row.receipt_no]),
  );
  const destinations = new Map(
    ((destinationData ?? []) as { id: string; name: string }[]).map((row) => [row.id, row.name]),
  );

  /* The fee heads named in any order's intent, so a charge can be labelled. */
  const headIds = [
    ...new Set(
      orders.flatMap((row) =>
        (Array.isArray(row.intent) ? row.intent : [])
          .map((line) =>
            typeof line === 'object' && line !== null
              ? (line as { fee_type_id?: unknown }).fee_type_id
              : null,
          )
          .filter((id): id is string => typeof id === 'string'),
      ),
    ),
  ];

  const { data: headData } = headIds.length
    ? await supabase.from('fee_types').select('id, name').in('id', headIds)
    : { data: [] };
  const headName = new Map(
    ((headData ?? []) as { id: string; name: string }[]).map((row) => [row.id, row.name]),
  );

  const settlementDates = new Map(settlementRows.map((row) => [row.id, row.settled_on]));

  const transactions: GatewayTransaction[] = orders.map((row) => {
    const student = students.get(row.student_id);

    /*
     * `last_event` is the raw webhook body. Every field is checked rather than
     * asserted — it is somebody else's JSON, its shape differs per provider,
     * and a wrong assumption here would throw while rendering a money screen.
     */
    const event = (row.last_event ?? null) as Record<string, unknown> | null;
    const entity =
      event && typeof event === 'object'
        ? ((event as { payload?: { payment?: { entity?: Record<string, unknown> } } }).payload
            ?.payment?.entity ?? null)
        : null;
    const method =
      entity && typeof entity.method === 'string' && entity.method.trim() !== ''
        ? entity.method
        : null;

    const charges = (Array.isArray(row.intent) ? row.intent : [])
      .filter(
        (line): line is { fee_type_id: string; installment_id: string | null; amount: number } =>
          typeof line === 'object' &&
          line !== null &&
          typeof (line as { fee_type_id?: unknown }).fee_type_id === 'string' &&
          typeof (line as { amount?: unknown }).amount === 'number',
      )
      .map((line) => ({
        label: headName.get(line.fee_type_id) ?? 'A fee head that no longer exists',
        amount: money(line.amount),
      }));

    return {
      id: row.id,
      studentName: student
        ? `${student.first_name}${student.last_name ? ` ${student.last_name}` : ''}`
        : 'A student who has since been removed',
      studentId: row.student_id,
      className: student?.class_name ?? null,
      amount: money(row.amount),
      convenienceFee: money(row.convenience_fee),
      status: row.status,
      provider: row.provider,
      providerOrderId: row.provider_order_id,
      providerPaymentId: row.provider_payment_id,
      description: row.description,
      failureReason: row.failure_reason,
      bankName: row.bank_account_id ? (bankName.get(row.bank_account_id) ?? null) : null,
      destinationName: row.linked_account_id ? (destinations.get(row.linked_account_id) ?? null) : null,
      gatewayName: row.gateway_id ? (gatewayName.get(row.gateway_id) ?? null) : null,
      settlementId: row.settlement_id,
      settlementUtr: row.settlement_id ? (settlementByUtr.get(row.settlement_id) ?? null) : null,
      settlementDate: row.settlement_id ? (settlementDates.get(row.settlement_id) ?? null) : null,
      method,
      charges,
      receiptId: row.receipt_id,
      receiptNo: row.receipt_id ? (receipts.get(row.receipt_id) ?? null) : null,
      createdAt: row.created_at,
      settledAt: row.settled_at,
    };
  });

  /* What our own records say went into each payout — see `matchedAmount`. */
  const matched = new Map<string, { sum: number; count: number }>();
  for (const row of orders) {
    if (!row.settlement_id || row.status !== 'paid') continue;
    const seen = matched.get(row.settlement_id) ?? { sum: 0, count: 0 };
    matched.set(row.settlement_id, {
      sum: seen.sum + money(row.amount),
      count: seen.count + 1,
    });
  }

  const settlements: GatewaySettlement[] = settlementRows.map((row) => ({
    ...row,
    gross_amount: money(row.gross_amount),
    fee_amount: money(row.fee_amount),
    tax_amount: money(row.tax_amount),
    adjustment_amount: money(row.adjustment_amount),
    net_amount: money(row.net_amount),
    bankName: row.bank_account_id ? (bankName.get(row.bank_account_id) ?? null) : null,
    gatewayName: row.gateway_id ? (gatewayName.get(row.gateway_id) ?? null) : null,
    destinationName: row.linked_account_id ? (destinations.get(row.linked_account_id) ?? null) : null,
    matchedAmount: round(matched.get(row.id)?.sum ?? 0),
    matchedCount: matched.get(row.id)?.count ?? 0,
  }));

  const adjustments: GatewayAdjustment[] = adjustmentRows.map((row) => ({
    ...row,
    amount: money(row.amount),
    gatewayName: row.gateway_id ? (gatewayName.get(row.gateway_id) ?? null) : null,
    settlementUtr: row.settlement_id ? (settlementByUtr.get(row.settlement_id) ?? null) : null,
  }));

  const paid = transactions.filter((row) => row.status === 'paid');
  const unreceipted = paid.filter((row) => row.receiptId === null);
  const awaiting = paid.filter((row) => row.settlementId === null);

  /*
   * What the gateway kept, counted ONCE.
   *
   * ── The double count this shape exists to avoid ────────────────────────
   * A settlement report gives both a summary and its line items, and this
   * schema stores both: `fee_amount`/`tax_amount` on the payout, and
   * `gateway_adjustments` rows of kind `fee`/`tax` itemising the same money.
   * Summing the two counted every commission twice — the first version of this
   * reported ₹4,125.99 kept on a fixture where the true figure was ₹3,477.68,
   * and it looked plausible enough to ship.
   *
   * So the PAYOUT's own columns are authoritative — they are what the gateway
   * reported for that payout, and what the bank line has to match — and the
   * adjustments table is read as the itemisation of them. `adjustment_amount`
   * is signed, so subtracting it adds a chargeback to what was kept.
   *
   * Adjustments attached to NO payout are the exception and are added: a
   * monthly platform fee debited on its own is money kept that no payout
   * column accounts for.
   *
   * Reported positive, because that is how it is read — "the gateway kept ₹278".
   */
  const totals: GatewayTotals = {
    collected: round(paid.reduce((sum, row) => sum + row.amount, 0)),
    collectedCount: paid.length,
    arrived: round(settlements.reduce((sum, row) => sum + row.net_amount, 0)),
    deducted: round(
      settlements.reduce(
        (sum, row) => sum + row.fee_amount + row.tax_amount - row.adjustment_amount,
        0,
      ) - adjustments.filter((row) => row.settlement_id === null).reduce((sum, row) => sum + row.amount, 0),
    ),
    awaiting: round(awaiting.reduce((sum, row) => sum + row.amount, 0)),
    awaitingCount: awaiting.length,
    unreceipted: round(unreceipted.reduce((sum, row) => sum + row.amount, 0)),
    unreceiptedCount: unreceipted.length,
    failedCount: transactions.filter((row) => row.status === 'failed').length,
    pendingCount: transactions.filter((row) => row.status === 'created').length,
  };

  return {
    transactions,
    settlements,
    adjustments,
    totals,
    banks,
    gateways,
    /*
     * Distinguishes "no online payments in this period" from "this school does
     * not take online payments". They look identical on screen and lead to
     * completely different next actions — one is a date filter, the other is a
     * setup step — so the empty state has to know which it is looking at.
     */
    neverUsed: orders.length === 0 && !from && !to,
  };
}
