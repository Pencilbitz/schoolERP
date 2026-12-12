import 'server-only';

import { NOTHING_COLLECTED, type Collected } from '@/features/fees/collection-lock';
import { createClient } from '@/lib/supabase/server';

/**
 * Reading what has been collected, at the grain a lock is decided on.
 *
 * The rule itself — and every sentence it produces — is in `collection-lock.ts`,
 * which is pure so the screens can import it too. This file is only the half
 * that touches receipts.
 *
 * ── Every question is asked of the receipt ─────────────────────────────────
 * An allocation names the head and the instalment; the receipt carries the
 * student's class and session; the student carries their fee category. Between
 * them that is exactly the four axes a price list is keyed on, which is what
 * makes the lock as narrow as it is:
 *
 *   fee head            `fee_receipt_allocations.fee_type_id`
 *   instalment          `fee_receipt_allocations.installment_id`
 *   class and session   `fee_receipts.class_id`, `.academic_session_id`
 *   fee category        `students.fee_category_id`
 *
 * ── Live receipts only ─────────────────────────────────────────────────────
 * A cancelled receipt keeps its allocation rows (0053) and a bounced cheque is
 * a cancellation with a reason nobody at the school chose (0179). Neither is
 * money the school holds, so neither locks anything — counting them would
 * freeze a price list because of a payment that was reversed, which is the one
 * case where re-pricing is exactly what the school needs to do.
 *
 * ── The one thing this cannot see ──────────────────────────────────────────
 * The category is resolved through the student's CURRENT `fee_category_id`,
 * because that is the only place it is recorded — an allocation says which head
 * and which instalment, never which price list. A child moved from General to
 * RTE in November therefore takes their lock with them: General's tuition price
 * for that class becomes editable again and RTE's does not. The class and the
 * head are unaffected, so a figure somebody paid can never be re-priced
 * silently; the worst case is one cell unlocking a term early. Stamping the
 * structure item on the allocation is what would close that, and it is a
 * migration rather than a read.
 */

/** One allocation, flattened with the receipt facts a lock is decided on. */
interface AllocationFact {
  feeTypeId: string;
  installmentId: string | null;
  amount: number;
  receiptId: string;
  classId: string | null;
  /** Null on an enquiry's application fee — money, but nobody on the roll yet. */
  studentId: string | null;
  sessionId: string | null;
}

interface AllocationJoin {
  fee_type_id: string;
  installment_id: string | null;
  amount: number | string | null;
  receipt_id: string;
  fee_receipts: {
    class_id: string | null;
    student_id: string | null;
    academic_session_id: string | null;
  } | null;
}

interface AllocationFilter {
  feeTypeId?: string;
  classId?: string;
  sessionId?: string;
  installmentIds?: string[];
}

/**
 * The allocations of every LIVE receipt matching a filter.
 *
 * `!inner` on the receipt is what makes `deleted_at` filterable at all: an
 * outer join lets a cancelled receipt's lines through with a null parent, and
 * those are precisely the rows that must not count.
 */
async function liveAllocations(filter: AllocationFilter): Promise<AllocationFact[]> {
  const supabase = await createClient();

  let query = supabase
    .from('fee_receipt_allocations')
    .select(
      'fee_type_id, installment_id, amount, receipt_id, fee_receipts!inner(class_id, student_id, academic_session_id, deleted_at)',
    )
    .is('fee_receipts.deleted_at', null);

  if (filter.feeTypeId) query = query.eq('fee_type_id', filter.feeTypeId);
  if (filter.classId) query = query.eq('fee_receipts.class_id', filter.classId);
  if (filter.sessionId) query = query.eq('fee_receipts.academic_session_id', filter.sessionId);
  if (filter.installmentIds) query = query.in('installment_id', filter.installmentIds);

  // A null answer is tolerated here for the same reason it is everywhere else
  // in this module: a screen that has never been migrated should render as
  // "nothing collected", which is true, rather than 500. It fails OPEN, so the
  // server-side refusals below are the belt and the database triggers the
  // braces — no lock is the only safe way to be wrong about a read.
  const { data } = await query;

  return ((data ?? []) as unknown as AllocationJoin[]).map((row) => ({
    feeTypeId: row.fee_type_id,
    installmentId: row.installment_id,
    amount: Number(row.amount) || 0,
    receiptId: row.receipt_id,
    classId: row.fee_receipts?.class_id ?? null,
    studentId: row.fee_receipts?.student_id ?? null,
    sessionId: row.fee_receipts?.academic_session_id ?? null,
  }));
}

/** Fold a set of allocations into one figure. */
function tally(rows: AllocationFact[]): Collected {
  const receipts = new Set<string>();
  const students = new Set<string>();
  let amount = 0;

  for (const row of rows) {
    receipts.add(row.receiptId);
    if (row.studentId) students.add(row.studentId);
    amount += row.amount;
  }

  return {
    receipts: receipts.size,
    students: students.size,
    // Rounded once, at the end. A sum off a numeric column comes back as a
    // float, and a lock reporting ₹11,999.999999 reads as a bug in the figure
    // rather than a rule about it.
    amount: Math.round(amount * 100) / 100,
  };
}

/** Which fee category each of these students is in today. */
async function categoriesOf(rows: AllocationFact[]): Promise<Map<string, string | null>> {
  const ids = [...new Set(rows.map((row) => row.studentId).filter(Boolean) as string[])];
  if (ids.length === 0) return new Map();

  const supabase = await createClient();
  const { data } = await supabase.from('students').select('id, fee_category_id').in('id', ids);

  return new Map(
    ((data ?? []) as { id: string; fee_category_id: string | null }[]).map((row) => [
      row.id,
      row.fee_category_id,
    ]),
  );
}

/**
 * Does this allocation belong to the price list of `categoryId`?
 *
 * A student with no category recorded counts toward EVERY category of their
 * class. They were billed from whichever list the engine resolved for them and
 * with nothing recorded there is no saying which, so the safe reading is that
 * any of them could be the one. Unlocking a price somebody has already paid is
 * the failure this rule exists to prevent; leaving a cell locked a term longer
 * than it strictly had to be is not.
 */
function inCategory(
  row: AllocationFact,
  categoryId: string,
  byStudent: Map<string, string | null>,
): boolean {
  if (!row.studentId) return true;
  const category = byStudent.get(row.studentId);
  return !category || category === categoryId;
}

function group<TKey>(
  rows: AllocationFact[],
  key: (row: AllocationFact) => TKey | null,
): Map<TKey, Collected> {
  const buckets = new Map<TKey, AllocationFact[]>();
  for (const row of rows) {
    const bucket = key(row);
    if (bucket === null) continue;
    const list = buckets.get(bucket) ?? [];
    list.push(row);
    buckets.set(bucket, list);
  }
  return new Map([...buckets].map(([bucket, list]) => [bucket, tally(list)]));
}

/* -------------------------------------------------------------------------- */
/* One price list: class × category                                           */
/* -------------------------------------------------------------------------- */

/** What has been collected in one price list, head by head. */
export async function collectionByHead(
  classId: string,
  categoryId: string,
  sessionId: string,
): Promise<Map<string, Collected>> {
  if (!sessionId) return new Map();

  const rows = await liveAllocations({ classId, sessionId });
  if (rows.length === 0) return new Map();

  const byStudent = await categoriesOf(rows);
  const mine = rows.filter((row) => inCategory(row, categoryId, byStudent));

  return group(mine, (row) => row.feeTypeId);
}

/** The same question about one cell of the grid — what an action refuses on. */
export async function collectionForItem(
  classId: string,
  categoryId: string,
  feeTypeId: string,
  sessionId: string,
): Promise<Collected> {
  if (!sessionId) return NOTHING_COLLECTED;

  const rows = await liveAllocations({ classId, sessionId, feeTypeId });
  if (rows.length === 0) return NOTHING_COLLECTED;

  const byStudent = await categoriesOf(rows);
  return tally(rows.filter((row) => inCategory(row, categoryId, byStudent)));
}

/**
 * Every class that has taken money under one category, this session.
 *
 * What the category editor's class map is locked against: unticking a class
 * that has already been billed from this category's price list would leave
 * those receipts pointing at a list the school no longer offers there.
 */
export async function collectionByCategoryClass(
  categoryId: string,
  sessionId: string,
): Promise<Map<string, Collected>> {
  if (!sessionId) return new Map();

  const rows = await liveAllocations({ sessionId });
  if (rows.length === 0) return new Map();

  const byStudent = await categoriesOf(rows);
  const mine = rows.filter((row) => inCategory(row, categoryId, byStudent));

  return group(mine, (row) => row.classId);
}

/* -------------------------------------------------------------------------- */
/* One head                                                                   */
/* -------------------------------------------------------------------------- */

export interface HeadCollection {
  /** Everything ever taken under this head, in any session. */
  total: Collected;
  /** Class id → what this head has taken there, in the SELECTED session. */
  byClass: Map<string, Collected>;
  /** Fee categories that have paid under it, in any session. */
  categoryIds: Set<string>;
}

/**
 * What a fee head has collected, at the two grains its editor needs.
 *
 * The two questions on that screen are scoped differently, which is why this
 * returns both. Whether the head may still be turned into an adhoc one is about
 * every rupee ever taken under it — a receipt from 2025-26 is just as much a
 * receipt. Whether Class V may be unticked is about this year's class map,
 * which is the only map that screen edits.
 *
 * The category map is NOT session scoped, and neither is `categoryIds`: 0188
 * made a head's exclusion from a category a standing answer rather than an
 * annual one, so the lock on it has to stand across years too.
 */
export async function collectionForHead(
  feeTypeId: string,
  sessionId: string,
): Promise<HeadCollection> {
  const rows = await liveAllocations({ feeTypeId });

  if (rows.length === 0) {
    return { total: NOTHING_COLLECTED, byClass: new Map(), categoryIds: new Set() };
  }

  const byStudent = await categoriesOf(rows);

  const categoryIds = new Set<string>();
  for (const row of rows) {
    const category = row.studentId ? byStudent.get(row.studentId) : null;
    if (category) categoryIds.add(category);
  }

  return {
    total: tally(rows),
    byClass: group(
      rows.filter((row) => row.sessionId === sessionId),
      (row) => row.classId,
    ),
    categoryIds,
  };
}

/* -------------------------------------------------------------------------- */
/* Instalments                                                                */
/* -------------------------------------------------------------------------- */

/**
 * What each of these instalments has settled.
 *
 * Keyed by instalment rather than by plan: a schedule whose first term has been
 * collected still has three terms nobody has touched, and those stay editable.
 */
export async function collectionByInstallment(
  installmentIds: string[],
): Promise<Map<string, Collected>> {
  if (installmentIds.length === 0) return new Map();

  const rows = await liveAllocations({ installmentIds });
  return group(rows, (row) => row.installmentId);
}

/**
 * Every head, in every class, that has taken money this session — and which fee
 * categories the payers were in.
 *
 * ── Why this exists beside `collectionByHead` ─────────────────────────────
 * That one answers for ONE price list, which is right for a screen showing one.
 * The builder writes a hundred at once, and asking per pair would be a hundred
 * round trips before the first row is written — on the action a school runs on
 * its busiest configuration day.
 *
 * The category rule is the same one `inCategory` states and must stay the same:
 * a payer with no category recorded counts toward EVERY category of their
 * class, because they were billed from whichever list the engine resolved and
 * nothing on the record says which. Unlocking a price somebody has already paid
 * is the failure the lock exists to prevent; leaving a cell locked longer than
 * it strictly had to be is not.
 *
 * Keyed `class:head`. The caller supplies the category, because which
 * categories exist in a class is the caller's map, not this file's.
 */
export async function collectedHeadsForSession(
  sessionId: string,
): Promise<Map<string, { categoryIds: Set<string>; anyWithoutCategory: boolean }>> {
  const out = new Map<string, { categoryIds: Set<string>; anyWithoutCategory: boolean }>();
  if (!sessionId) return out;

  const rows = await liveAllocations({ sessionId });
  if (rows.length === 0) return out;

  const byStudent = await categoriesOf(rows);

  for (const row of rows) {
    if (!row.classId) continue;
    const key = `${row.classId}:${row.feeTypeId}`;
    const entry = out.get(key) ?? { categoryIds: new Set<string>(), anyWithoutCategory: false };

    const category = row.studentId ? byStudent.get(row.studentId) : null;
    if (category) entry.categoryIds.add(category);
    else entry.anyWithoutCategory = true;

    out.set(key, entry);
  }

  return out;
}

/** The lock test for one cell, against the map above. */
export function isPairLocked(
  map: Map<string, { categoryIds: Set<string>; anyWithoutCategory: boolean }>,
  classId: string,
  categoryId: string,
  feeTypeId: string,
): boolean {
  const entry = map.get(`${classId}:${feeTypeId}`);
  if (!entry) return false;
  return entry.anyWithoutCategory || entry.categoryIds.has(categoryId);
}
