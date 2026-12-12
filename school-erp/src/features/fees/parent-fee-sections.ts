import 'server-only';

import { cache } from 'react';

import type { ChallanLine } from '@/features/fees/challan-print';
import { loadMyChildsPaidHeads, type PaidHeadLine } from '@/features/fees/parent-fee-detail';
import { schoolTakesOnlinePayments } from '@/features/fees/payment-order';
import { createClient } from '@/lib/supabase/server';
import type { PaymentMode } from '@/types/database';

/**
 * The reads and the arithmetic the family's fee screens share.
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * `/parent/fees` was one route holding eight panels. It is now an options menu
 * and five pages, and four of those pages need some part of the same two
 * registers — the bills the office raised and the receipts it issued.
 *
 * The QUERIES are the obvious reason to write this down once. The DERIVATIONS
 * are the important one. Seven of them decide what the family is told about
 * their own money, and two decide it in a way that is easy to get subtly wrong:
 *
 *   * `settledButBilled` — the school HAS a fee record and it says nothing is
 *     left, yet an open slip is still on file. Measured on a real child: a ₹250
 *     excursion charge settled by receipt RCP0024 whose challan CHL0004 the
 *     office never closed, so the bill read "19 days late". Sending that parent
 *     to pay it again is the worst thing these screens could do.
 *   * `officeOnly` — there is no fee record to consult at all. The demand is
 *     real, it simply cannot be raised as a gateway order.
 *
 * Re-implemented per page, those two would drift, and the drift would show up
 * as one screen inviting a payment another screen says is already settled. So
 * every page reads them from here and none of them does the sum itself.
 *
 * ── `cache()`, and what it does and does not buy ───────────────────────────
 * Per-request memoisation only: two components on ONE page asking for the
 * bills make one round trip. It does NOT span a navigation, so walking the
 * menu → "Pay fees" reads twice. That is correct and is the point of the
 * split — each page loads what it needs and nothing else, and the four pages
 * that never touch the fee card no longer pay for it.
 */

/** A bill the office raised, as the family's screens read it. */
export interface ParentFeeBill {
  id: string;
  challan_no: string | null;
  amount: number;
  status: string;
  valid_till: string | null;
  created_at: string;
  /** The breakdown the slip was printed with — stored on the row, so it cannot
      drift from the document in the family's hand. */
  lines: ChallanLine[];
}

/** A receipt, with what it settled and how it arrived. */
export interface ParentFeeReceipt {
  id: string;
  receipt_no: string | null;
  fee_for: string | null;
  amount: number;
  payment_mode: PaymentMode;
  paid_on: string;
  /** The heads this receipt settled, from its allocations. */
  heads: PaidHeadLine[];
  /** The legs of a split payment (0317). Empty for a single-mode receipt. */
  parts: { mode: PaymentMode; amount: number }[];
}

/**
 * Every bill on this child, split into the ones that can still be acted on and
 * the ones that are finished.
 *
 * `issued` is the only status a family can do anything about. Everything else —
 * paid, cancelled, superseded — is kept, because a parent holding a retired
 * challan needs to find out it was replaced rather than pay it.
 */
export const loadMyChildsBills = cache(async (studentId: string) => {
  const supabase = await createClient();
  const { data } = await supabase
    .from('fee_challans')
    .select('id, challan_no, amount, status, valid_till, created_at, lines')
    .eq('student_id', studentId)
    .order('created_at', { ascending: false });

  const all: ParentFeeBill[] = (data ?? []).map((row) => ({
    id: row.id,
    challan_no: row.challan_no,
    amount: Number(row.amount),
    status: row.status,
    valid_till: row.valid_till,
    created_at: row.created_at,
    lines: (row.lines as unknown as ChallanLine[] | null) ?? [],
  }));

  return { open: all.filter((row) => row.status === 'issued'), closed: all.filter((row) => row.status !== 'issued') };
});

/**
 * The receipt rows alone — no allocations, no split-payment legs.
 *
 * For the callers that need only the money and the count: the menu's badge and
 * the standing arithmetic. The receipts page itself wants the folded version
 * below, and `cache()` means asking for both on one page costs one round trip.
 */
export const loadMyChildsReceiptRows = cache(async (studentId: string) => {
  const supabase = await createClient();
  const { data } = await supabase
    .from('fee_receipts')
    /* Cancelled receipts are excluded throughout — `deleted_at` is how a
       receipt is withdrawn, and showing a family one the school has voided
       produces exactly the argument these screens exist to prevent. */
    .select('id, receipt_no, fee_for, amount, payment_mode, paid_on, deleted_at')
    .eq('student_id', studentId)
    .is('deleted_at', null)
    .order('created_at', { ascending: false });

  return data ?? [];
});

/**
 * The receipts, each opened out into what it settled and how it arrived.
 *
 * The tender read is a second round trip rather than a join, and only when
 * there are receipts to ask about. `payment_mode` on the row names the LARGEST
 * part, so a ₹10,000 payment that was ₹2,000 cash and ₹8,000 transfer reads
 * "online" — true of most of it, and the version of the truth that makes a
 * parent ring the office to say they also paid cash.
 */
export const loadMyChildsReceipts = cache(async (studentId: string): Promise<ParentFeeReceipt[]> => {
  const [rows, paidHeads] = await Promise.all([
    loadMyChildsReceiptRows(studentId),
    loadMyChildsPaidHeads(studentId),
  ]);
  if (rows.length === 0) return [];

  const supabase = await createClient();
  const { data: tenders } = await supabase
    .from('fee_receipt_tenders')
    .select('receipt_id, seq, payment_mode, amount')
    .in(
      'receipt_id',
      rows.map((row) => row.id),
    )
    .order('seq');

  const partsOf = new Map<string, { mode: PaymentMode; amount: number }[]>();
  for (const leg of tenders ?? []) {
    const bag = partsOf.get(leg.receipt_id) ?? [];
    bag.push({ mode: leg.payment_mode, amount: Number(leg.amount) });
    partsOf.set(leg.receipt_id, bag);
  }

  return rows.map((row) => ({
    id: row.id,
    receipt_no: row.receipt_no,
    fee_for: row.fee_for,
    amount: Number(row.amount),
    payment_mode: row.payment_mode,
    paid_on: row.paid_on,
    heads: paidHeads.get(row.id) ?? [],
    parts: partsOf.get(row.id) ?? [],
  }));
});

/**
 * Does the school take money online at all.
 *
 * Asked of the SCHOOL, not of the family: online payment has to be switched on
 * and at least one gateway account has to hold usable credentials. A school
 * that runs no merchant account gets screens with no Pay button on them, which
 * is a better answer than a button that explains itself only after it has been
 * tapped.
 */
export const takesOnlinePayments = cache(async (schoolId: string) =>
  schoolTakesOnlinePayments(schoolId),
);

/** Everything the band and the menu say about where this family stands. */
export interface ParentFeeStanding {
  /** The figure to lead with. The CARD's year total where there is one. */
  toPay: number;
  owing: boolean;
  /** What the card wants now, as against across the whole year. */
  dueNow: number;
  yearDue: number;
  /** The open challans' total — the office's formal demands. */
  billed: number;
  /** How many of them. The band's footing strip counts bills, not rupees. */
  openBillCount: number;
  received: number;
  /** Anything overdue, by either book. */
  late: boolean;
  /** The soonest last-date on an open bill. */
  nextBillDate: string | null;
  nextDueOn: string | null;
  overdueCount: number;
  /** An open slip the card says is already settled — never invite payment. */
  settledButBilled: boolean;
  /** A real demand with no fee record behind it — the office must take it. */
  officeOnly: boolean;
  /** No bills, no receipts, no price list. A genuinely empty account. */
  nothingAtAll: boolean;
}

/**
 * Where this family stands, from the three books — PURE, so it can be read in
 * a test and cannot quietly make a round trip.
 *
 * ── Which book speaks ──────────────────────────────────────────────────────
 * The open challans are the office's formal demands and they keep their own
 * list, but they are a subset of the year by construction: a school that raises
 * a slip per term has months of instalments standing behind the one slip in the
 * family's hand. Leading with the challan total is what once showed ₹1,200 over
 * a button that would charge ₹28,550 — and, the other way round and far worse,
 * showed a bill over a button that refused.
 *
 * So the CARD decides, and the challan total is the fallback for exactly one
 * case: the card says nothing is left and the office has an open slip anyway.
 */
export function feeStanding(input: {
  yearDue: number;
  dueNow: number;
  overdueCount: number;
  nextDueOn: string | null;
  cardHeadCount: number;
  cardPayable: number;
  bills: { open: ParentFeeBill[]; closed: ParentFeeBill[] };
  receipts: { amount: number }[];
  today: string;
}): ParentFeeStanding {
  const { open, closed } = input.bills;
  const billed = open.reduce((sum, row) => sum + row.amount, 0);
  const received = input.receipts.reduce((sum, row) => sum + Number(row.amount), 0);

  const dated = open.map((row) => row.valid_till).filter((date): date is string => Boolean(date));
  const nextBillDate = dated.length > 0 ? [...dated].sort()[0] : null;
  const billsLate = dated.filter((date) => date < input.today).length;

  const toPay = input.yearDue > 0 ? input.yearDue : billed;
  const settledButBilled = input.cardHeadCount > 0 && input.yearDue <= 0 && billed > 0;

  return {
    toPay,
    owing: toPay > 0,
    dueNow: input.dueNow,
    yearDue: input.yearDue,
    billed,
    openBillCount: open.length,
    received,
    late: input.overdueCount > 0 || billsLate > 0,
    nextBillDate,
    nextDueOn: input.nextDueOn,
    overdueCount: input.overdueCount,
    settledButBilled,
    officeOnly: input.yearDue <= 0 && billed > 0 && !settledButBilled,
    nothingAtAll:
      open.length + closed.length === 0 && input.receipts.length === 0 && input.cardPayable === 0,
  };
}
