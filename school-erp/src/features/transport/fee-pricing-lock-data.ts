import 'server-only';

import { loadCollectionRules } from '@/features/fees/collection-rules-data';
import { fullName } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import { selectAllIn } from '@/lib/supabase/select-all';

import {
  pricingCellKey as cellKey,
  pricingMoney as money,
  type BlockedCell,
  type PricingLock,
  type SettledPayer,
  type StopPricing,
} from '@/features/transport/fee-pricing-lock';

/**
 * The reads behind the lock — see `fee-pricing-lock.ts` for the rule itself
 * and for why the decision is kept pure and separate from these queries.
 */

/**
 * Read who has paid what, per stop, class and instalment.
 *
 * Allocations are read through LIVE receipts (`deleted_at is null`): a
 * cancelled receipt keeps its allocation rows, and counting those would lock a
 * cell against money the school gave back. Refund allocations are subtracted
 * for the same reason — a family refunded in full has bought nothing.
 */
export async function loadPricingLock(schoolId: string): Promise<PricingLock> {
  const supabase = await createClient();

  const [{ data: settingsRow }, rules, { data: stops }] = await Promise.all([
    supabase.from('school_settings').select('features').eq('school_id', schoolId).maybeSingle(),
    loadCollectionRules(schoolId),
    supabase.from('transport_stops').select('id, name, fee_type_id'),
  ]);

  const features = (settingsRow?.features as Record<string, unknown>) || {};
  const pricing = ((features.stop_installment_pricing as StopPricing) || {}) as StopPricing;

  const priced = (stops ?? []).filter((stop) => stop.fee_type_id);
  const stopByHead = new Map(priced.map((stop) => [stop.fee_type_id as string, stop]));

  const empty: PricingLock = {
    enabled: rules.lock_collected_pricing,
    pricing,
    settled: new Map(),
    payersByStop: new Map(),
  };

  // No stop carries a fee head yet, so nothing can have been paid against one.
  if (stopByHead.size === 0) return empty;

  const heads = [...stopByHead.keys()];

  /*
   * Allocations first, receipts second.
   *
   * The obvious order — read the school's live receipts, then their
   * allocations — reads every receipt the school has ever issued to find the
   * handful that touched a bus fare, and then posts thousands of ids back in
   * an `in(...)`, which PostgREST carries in the URL. Starting from the
   * transport heads bounds both queries by the thing actually being asked
   * about.
   */
  /*
   * Paged, because the heads are few and their allocation rows are not: one row
   * per instalment per receipt per rider, so a school with four hundred riders
   * billed in four instalments is sixteen hundred rows in the first year and
   * more in the second. PostgREST answers with 1,000 and does not say so, and
   * what is built from these rows is the LOCK — the answer to "may I re-price
   * this cell". A truncated read drops the families whose rows did not arrive
   * and the screen unlocks a price somebody has already paid.
   */
  const [allocations, refunds] = await Promise.all([
    selectAllIn<{
      receipt_id: string;
      fee_type_id: string;
      installment_id: string | null;
      amount: number;
    }>(
      heads,
      (chunk) =>
        supabase
          .from('fee_receipt_allocations')
          .select('receipt_id, fee_type_id, installment_id, amount')
          .in('fee_type_id', chunk),
      { label: 'transport.pricingLock.allocations' },
    ),
    selectAllIn<{
      refund_id: string;
      fee_type_id: string;
      installment_id: string | null;
      amount: number;
    }>(
      heads,
      (chunk) =>
        supabase
          .from('fee_refund_allocations')
          .select('refund_id, fee_type_id, installment_id, amount')
          .in('fee_type_id', chunk),
      { label: 'transport.pricingLock.refundAllocations' },
    ),
  ]);

  if (allocations.length === 0) return empty;

  /*
   * A cancelled receipt keeps its allocation rows, so the live ones are read
   * by id rather than assumed: counting a cancelled receipt would close a cell
   * against money the school gave back.
   */
  const receipts = await selectAllIn<{ id: string; student_id: string | null }>(
    [...new Set(allocations.map((row) => row.receipt_id))],
    (chunk) =>
      supabase.from('fee_receipts').select('id, student_id').in('id', chunk).is('deleted_at', null),
    { label: 'transport.pricingLock.receipts' },
  );

  const receiptStudent = new Map(receipts.map((row) => [row.id, row.student_id]));
  if (receiptStudent.size === 0) return empty;

  /** `${studentId}:${feeTypeId}:${instalmentId}` → net rupees settled. */
  const net = new Map<string, number>();
  const touchedStudents = new Set<string>();

  for (const row of allocations) {
    const studentId = receiptStudent.get(row.receipt_id);
    if (!studentId || !row.installment_id) continue;
    const key = `${studentId}:${row.fee_type_id}:${row.installment_id}`;
    net.set(key, (net.get(key) ?? 0) + money(row.amount));
    touchedStudents.add(studentId);
  }

  if (refunds.length > 0) {
    const refundRows = await selectAllIn<{ id: string; student_id: string }>(
      [...new Set(refunds.map((row) => row.refund_id))],
      (chunk) => supabase.from('fee_refunds').select('id, student_id').in('id', chunk),
      { label: 'transport.pricingLock.refunds' },
    );
    const refundStudent = new Map(refundRows.map((row) => [row.id, row.student_id]));

    for (const row of refunds) {
      const studentId = refundStudent.get(row.refund_id);
      if (!studentId || !row.installment_id) continue;
      const key = `${studentId}:${row.fee_type_id}:${row.installment_id}`;
      if (!net.has(key)) continue;
      net.set(key, Math.max(0, (net.get(key) ?? 0) - money(row.amount)));
    }
  }

  /* One `in (…)` per 200 ids rather than one carrying every payer: the names
     behind a year of transport receipts are thousands of uuids, which is a URL
     the proxy in front of PostgREST refuses. Order is irrelevant — the rows go
     straight into a Map keyed by id. */
  const students = await selectAllIn<{
    id: string;
    first_name: string | null;
    last_name: string | null;
    class_id: string | null;
    class_name: string | null;
  }>(
    [...touchedStudents],
    (chunk) =>
      supabase
        .from('students')
        .select('id, first_name, last_name, class_id, class_name')
        .in('id', chunk),
    { label: 'transport.pricingLock.payers' },
  );

  const studentById = new Map(students.map((row) => [row.id, row]));

  const settled = new Map<string, BlockedCell>();
  const payersByStop = new Map<string, SettledPayer[]>();

  for (const [key, paid] of net) {
    if (paid <= 0) continue;
    const [studentId, feeTypeId, installmentId] = key.split(':');
    const stop = stopByHead.get(feeTypeId);
    const student = studentById.get(studentId);
    if (!stop || !student) continue;

    // The grid is written under the class id and the class name both, so a
    // cell is looked up by whichever key the caller happens to hold.
    const classKeys = [student.class_id, student.class_name].filter(Boolean) as string[];
    const stored =
      classKeys
        .map((classKey) => pricing[stop.id]?.[classKey]?.[installmentId])
        .find((value) => typeof value === 'number') ?? 0;

    const payer: SettledPayer = {
      studentId,
      name: fullName(student.first_name, student.last_name),
      className: student.class_name,
      paid,
      pending: Math.max(0, stored - paid),
    };

    payersByStop.set(stop.id, [...(payersByStop.get(stop.id) ?? []), payer]);

    for (const classKey of classKeys) {
      const id = cellKey(stop.id, classKey, installmentId);
      const cell = settled.get(id);
      if (cell) {
        cell.payers.push(payer);
        cell.paid += paid;
      } else {
        settled.set(id, {
          stopId: stop.id,
          stopName: stop.name,
          className: student.class_name ?? 'Class not recorded',
          installmentId,
          currentAmount: stored,
          proposedAmount: stored,
          payers: [payer],
          paid,
        });
      }
    }
  }

  return { enabled: rules.lock_collected_pricing, pricing, settled, payersByStop };
}

/**
 * What a stop's prices are carrying, for the screen that has to decide.
 *
 * Per instalment: who has paid, how much, and what the price list still says
 * they owe. This is the answer to "can I touch this row", which nothing else
 * on the pricing screen can show.
 */
export interface StopPricingImpact {
  stopId: string;
  locked: boolean;
  cells: {
    className: string;
    installmentId: string;
    currentAmount: number;
    paid: number;
    payers: SettledPayer[];
  }[];
  /** Every family with money on this stop, and what is still open on it. */
  payers: SettledPayer[];
  totalPaid: number;
  totalPending: number;
}

export async function loadStopPricingImpact(
  schoolId: string,
  stopId: string,
): Promise<StopPricingImpact> {
  const lock = await loadPricingLock(schoolId);

  const cells = [...lock.settled.values()]
    .filter((cell) => cell.stopId === stopId)
    // The grid writes each cell under the class id AND the class name, so the
    // same money appears twice; one row per class is what a person reads.
    .filter(
      (cell, index, all) =>
        all.findIndex(
          (other) =>
            other.className === cell.className && other.installmentId === cell.installmentId,
        ) === index,
    )
    .map((cell) => ({
      className: cell.className,
      installmentId: cell.installmentId,
      currentAmount: cell.currentAmount,
      paid: cell.paid,
      payers: cell.payers,
    }));

  const payers = lock.payersByStop.get(stopId) ?? [];
  const byStudent = new Map<string, SettledPayer>();
  for (const payer of payers) {
    const seen = byStudent.get(payer.studentId);
    if (seen) {
      seen.paid += payer.paid;
      seen.pending += payer.pending;
    } else byStudent.set(payer.studentId, { ...payer });
  }

  const unique = [...byStudent.values()].sort((a, b) => b.paid - a.paid);

  return {
    stopId,
    locked: lock.enabled && cells.length > 0,
    cells,
    payers: unique,
    totalPaid: unique.reduce((sum, payer) => sum + payer.paid, 0),
    totalPending: unique.reduce((sum, payer) => sum + payer.pending, 0),
  };
}
