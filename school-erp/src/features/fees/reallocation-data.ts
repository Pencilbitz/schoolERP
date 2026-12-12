import 'server-only';

import {
  planReallocation,
  planRefunds,
  splitAcrossReceipts,
  lineKey,
  type AllocationWrite,
  type PaidLine,
  type RefundWrite,
  type TargetLine,
} from '@/features/fees/reallocation';
import { loadStudentFeeCard, type StudentFeeCard } from '@/features/fees/student-fee-data';
import { formatCurrency } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';

/**
 * The two bills, side by side, before anybody agrees to anything.
 *
 * ── Why both cards are computed by the real loader ─────────────────────────
 * `loadStudentFeeCard` is what the fee card, the counter and every receipt
 * render from. The prospective bill is the same function with the category
 * overridden, so the preview cannot promise a figure the card will contradict
 * one second later. A cheaper "sum the new structure's items" would be wrong
 * about concessions, pro rata, tax, optional heads and the head narrowings —
 * every one of which a real school has.
 *
 * ── Why the plan is built here and not in the action ───────────────────────
 * What the screen shows and what gets written have to be the same thing. The
 * preview carries its own allocation rows and refund rows, the action re-builds
 * them from the same loader and refuses to write if they have drifted, and the
 * database re-checks the invariants underneath both. Three chances to notice
 * that the money moved between the reading and the writing.
 */

/** How each line fared across the move. */
export type Disposition = 'carried' | 'dropped' | 'added';

export interface ReallocationRow {
  key: string;
  feeTypeId: string;
  feeTypeName: string;
  installmentId: string | null;
  installmentName: string | null;
  adhocChargeId: string | null;
  dueOn: string | null;
  disposition: Disposition;
  /** What the old price list charged for this line, and what it had settled. */
  previousPayable: number;
  previousPaid: number;
  /** What the new one charges, what the collected money lands on, what is left. */
  newPayable: number;
  newPaid: number;
  newPending: number;
  sortOrder: number;
}

export interface PreviewReceipt {
  id: string;
  receiptNo: string | null;
  amount: number;
  claimed: number;
  paidOn: string;
}

export interface ReallocationPreview {
  student: { id: string; name: string; admissionNo: string | null; className: string | null };
  fromCategory: { id: string | null; name: string | null };
  toCategory: { id: string | null; name: string | null };

  /** True when money has come in and the move is more than a column write. */
  hasCollection: boolean;

  previousPayable: number;
  newPayable: number;
  collected: number;
  reallocated: number;
  /** Collected that the new price list has no room for. Leaves as a voucher. */
  excess: number;
  pending: number;
  /** How much of what was paid does not stay on the line it was paid for. */
  moved: number;

  rows: ReallocationRow[];
  receipts: PreviewReceipt[];

  /** Exactly what will be written, carried so the action can compare. */
  allocations: AllocationWrite[];
  refunds: RefundWrite[];

  /** Reasons the move cannot go ahead at all, said in a sentence. */
  blockers: string[];
  /** Things somebody should read before confirming, that do not stop them. */
  warnings: string[];
  /** What the new price list itself is missing — straight from the card. */
  problems: string[];
}

function paise(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

/** Every line of a card, flattened, in the order the card lists them. */
function cardLines(card: StudentFeeCard) {
  return card.heads.flatMap((head, headIndex) =>
    head.instalments.map((line, lineIndex) => ({
      feeTypeId: line.feeTypeId,
      feeTypeName: head.name,
      installmentId: line.installmentId,
      installmentName: line.name,
      adhocChargeId: line.adhocChargeId,
      dueOn: line.dueOn,
      /**
       * What the line asks for, less what has been forgiven.
       *
       * `payable` and not `net`: a family owes the tax the school charges on
       * top (0270). Waivers come off because an approved write-off is money the
       * school has decided not to collect, and leaving it in the capacity would
       * hold back collected cash to cover a debt that no longer exists.
       */
      capacity: Math.max(0, paise(line.payable - line.waived)),
      payable: paise(line.payable),
      paid: paise(line.paid),
      sortOrder: headIndex * 1000 + lineIndex,
    })),
  );
}

export async function loadReallocationPreview(
  studentId: string,
  toCategoryId: string | null,
): Promise<ReallocationPreview | null> {
  const current = await loadStudentFeeCard(studentId);
  if (!current) return null;

  const supabase = await createClient();

  const [next, { data: row }, { data: categories }, { data: receiptRows }, { data: refundRows }] =
    await Promise.all([
      loadStudentFeeCard(studentId, { categoryId: toCategoryId }),
      supabase.from('students').select('fee_category_id').eq('id', studentId).maybeSingle(),
      supabase.from('student_fee_categories').select('id, name'),
      supabase
        .from('fee_receipts')
        .select('id, receipt_no, amount, paid_on')
        .eq('student_id', studentId)
        .is('deleted_at', null)
        .order('paid_on'),
      /**
       * Refunds already claiming this student's receipts.
       *
       * Pending ones are counted even though they have settled nothing: 0067's
       * `check_refund_total` counts them, so a receipt with a request against it
       * genuinely has less room, and a plan built as though it did not would be
       * refused at the last moment with a database message.
       */
      supabase
        .from('fee_refunds')
        .select('id, receipt_id, amount, status, refund_no')
        .eq('student_id', studentId)
        .in('status', ['pending', 'approved']),
    ]);

  if (!next) return null;

  const categoryName = new Map((categories ?? []).map((row) => [row.id, row.name as string]));

  const claimed = new Map<string, number>();
  let pendingRefunds = 0;
  for (const row of refundRows ?? []) {
    if (row.status === 'pending') pendingRefunds += 1;
    if (!row.receipt_id) continue;
    claimed.set(row.receipt_id, paise((claimed.get(row.receipt_id) ?? 0) + Number(row.amount)));
  }

  const receipts: PreviewReceipt[] = (receiptRows ?? []).map((row) => ({
    id: row.id,
    receiptNo: row.receipt_no,
    amount: paise(Number(row.amount)),
    claimed: claimed.get(row.id) ?? 0,
    paidOn: row.paid_on,
  }));

  const before = cardLines(current);
  const after = cardLines(next);

  /**
   * Where the money is today, as the card itself reports it.
   *
   * The card's figure and not the raw allocation rows: it is already net of
   * what approved refunds reopened, so a line the school has partly given back
   * does not ask to be settled twice — and it is the number on the screen the
   * bursar is looking at while they read this preview.
   */
  const paid: PaidLine[] = before
    .filter((line) => line.paid > 0)
    .map((line) => ({
      feeTypeId: line.feeTypeId,
      installmentId: line.installmentId,
      adhocChargeId: line.adhocChargeId,
      amount: line.paid,
    }));

  const targets: TargetLine[] = after.map((line) => ({
    feeTypeId: line.feeTypeId,
    installmentId: line.installmentId,
    adhocChargeId: line.adhocChargeId,
    headName: line.feeTypeName,
    installmentName: line.installmentName,
    capacity: line.capacity,
    sortOrder: line.sortOrder,
  }));

  const plan = planReallocation({ collected: current.received, paid, targets });
  const allocations = splitAcrossReceipts(plan.lines, receipts);
  const { refunds, unplaced } = planRefunds(plan.excess, receipts, allocations);

  /* ---- The table, which is the whole point of the screen ----------------- */

  const beforeByKey = new Map(before.map((line) => [lineKey(line), line]));
  const plannedByKey = new Map(plan.lines.map((line) => [lineKey(line), line]));

  const rows: ReallocationRow[] = after.map((line) => {
    const key = lineKey(line);
    const was = beforeByKey.get(key);
    const now = plannedByKey.get(key);

    return {
      key,
      feeTypeId: line.feeTypeId,
      feeTypeName: line.feeTypeName,
      installmentId: line.installmentId,
      installmentName: line.installmentName,
      adhocChargeId: line.adhocChargeId,
      dueOn: line.dueOn,
      disposition: was ? 'carried' : 'added',
      previousPayable: was?.payable ?? 0,
      previousPaid: was?.paid ?? 0,
      newPayable: line.payable,
      newPaid: now?.reallocated ?? 0,
      newPending: now?.pending ?? line.capacity,
      sortOrder: line.sortOrder,
    };
  });

  /**
   * And the lines the new price list stops charging.
   *
   * Listed even when nothing was paid on them, because "Transport is no longer
   * billed" is exactly what a parent will ask about, and a table that silently
   * dropped the row would leave the bursar comparing two screens.
   */
  const dropped = before
    .filter((line) => !plannedByKey.has(lineKey(line)))
    .map<ReallocationRow>((line) => ({
      key: lineKey(line),
      feeTypeId: line.feeTypeId,
      feeTypeName: line.feeTypeName,
      installmentId: line.installmentId,
      installmentName: line.installmentName,
      adhocChargeId: line.adhocChargeId,
      dueOn: line.dueOn,
      disposition: 'dropped',
      previousPayable: line.payable,
      previousPaid: line.paid,
      newPayable: 0,
      newPaid: 0,
      newPending: 0,
      sortOrder: 900_000 + line.sortOrder,
    }));

  const blockers: string[] = [];
  const warnings: string[] = [];

  if (pendingRefunds > 0) {
    blockers.push(
      `${pendingRefunds} refund${pendingRefunds === 1 ? '' : 's'} on this student ${
        pendingRefunds === 1 ? 'is' : 'are'
      } still waiting for a decision. Settle ${
        pendingRefunds === 1 ? 'it' : 'them'
      } before moving them to another category.`,
    );
  }

  if (unplaced > 0) {
    blockers.push(
      `${formatCurrency(unplaced)} of what has been collected could not be attached to a line or to a refund. This is a bug, not a decision — nothing has been changed.`,
    );
  }

  if ((row?.fee_category_id ?? null) === toCategoryId) {
    blockers.push('This student is already in that fee category.');
  }

  if (current.classId === null || current.sessionId === null) {
    blockers.push('This student has no class or no academic session, so nothing can be priced.');
  }

  if (toCategoryId === null && current.received > 0) {
    warnings.push(
      'Taking this student out of every category prices them at nothing. So the whole of what has been collected becomes a refund.',
    );
  }

  const droppedWithMoney = dropped.filter((row) => row.previousPaid > 0);
  if (droppedWithMoney.length > 0) {
    warnings.push(
      `${droppedWithMoney.length} line${droppedWithMoney.length === 1 ? '' : 's'} the new category does not charge had money on ${
        droppedWithMoney.length === 1 ? 'it' : 'them'
      }. That money moves to whatever is still open, and anything left over is refunded.`,
    );
  }

  if (plan.excess > 0) {
    warnings.push(
      `The new category charges less than has already been collected. ${formatCurrency(plan.excess)} will be raised as a refund voucher against ${
        refunds.length === 1 ? 'the receipt it came in on' : `${refunds.length} receipts`
      }.`,
    );
  }

  return {
    student: {
      id: current.student.id,
      name: current.student.name,
      admissionNo: current.student.admissionNo,
      className: current.student.className,
    },
    fromCategory: {
      id: row?.fee_category_id ?? null,
      name: current.categoryName,
    },
    toCategory: {
      id: toCategoryId,
      name: toCategoryId ? (categoryName.get(toCategoryId) ?? null) : null,
    },
    hasCollection: current.received > 0,
    previousPayable: paise(current.totals.payable),
    newPayable: paise(next.totals.payable),
    collected: plan.collected,
    reallocated: plan.reallocated,
    excess: plan.excess,
    pending: plan.pending,
    moved: plan.moved,
    /**
     * Only the lines that say something.
     *
     * A schedule prices a head in two of its four quarters, so the card carries
     * empty instalments for the other two. They are not a decision anybody is
     * being asked to take, and eight rows of dashes push the rows that matter
     * off the screen.
     */
    rows: [...rows, ...dropped]
      .filter(
        (line) =>
          line.previousPayable > 0 ||
          line.previousPaid > 0 ||
          line.newPayable > 0 ||
          line.newPaid > 0,
      )
      .sort((a, b) => a.sortOrder - b.sortOrder),
    receipts,
    allocations,
    refunds,
    blockers,
    warnings,
    problems: next.problems,
  };
}

/* ============================================================================
 * The trail, for the screen a parent is standing at.
 * ==========================================================================*/

export interface RegisterMove {
  id: string;
  receiptNo: string | null;
  feeTypeName: string;
  installmentName: string | null;
  previousAmount: number;
  newAmount: number;
}

export interface CategoryChangeRefund {
  id: string;
  refundNo: string | null;
  amount: number;
  status: string;
}

export interface CategoryChangeLine {
  id: string;
  feeTypeName: string;
  installmentName: string | null;
  disposition: Disposition;
  previousPayable: number;
  previousPaid: number;
  newPayable: number;
  newPaid: number;
  newPending: number;
}

export interface CategoryChangeEntry {
  id: string;
  changedAt: string;
  fromName: string | null;
  toName: string | null;
  previousPayable: number;
  newPayable: number;
  collected: number;
  reallocated: number;
  refunded: number;
  pending: number;
  reason: string | null;
  byName: string | null;
  lines: CategoryChangeLine[];
  refunds: CategoryChangeRefund[];
  /**
   * The same move seen from the receipts — what each one settled before and
   * after. Empty on a move made before anybody had paid.
   */
  moves: RegisterMove[];
}

/**
 * Every time this child's fee category moved after money had come in.
 *
 * Read straight from the snapshot (0274) and never recomputed. The question the
 * panel answers is "why does this card look different from the receipt in my
 * hand", and the only honest answer is the table that was on screen when
 * somebody pressed Confirm — today's structure has no memory of it.
 */
export async function loadCategoryChanges(studentId: string): Promise<CategoryChangeEntry[]> {
  const supabase = await createClient();

  const { data: changes } = await supabase
    .from('student_fee_category_changes')
    .select(
      'id, changed_at, from_category_name, to_category_name, previous_payable, new_payable, collected, reallocated, refunded, pending, reason, changed_by_name',
    )
    .eq('student_id', studentId)
    .order('changed_at', { ascending: false });

  if (!changes || changes.length === 0) return [];

  const ids = changes.map((row) => row.id);

  const [{ data: lines }, { data: moveRows }, { data: vouchers }] = await Promise.all([
    supabase
      .from('student_fee_category_change_lines')
      .select(
        'id, change_id, fee_type_name, installment_name, disposition, previous_payable, previous_paid, new_payable, new_paid, new_pending, sort_order',
      )
      .in('change_id', ids)
      .order('sort_order'),
    supabase
      .from('student_fee_category_change_moves')
      .select(
        'id, change_id, receipt_no, fee_type_name, installment_name, previous_amount, new_amount',
      )
      .in('change_id', ids)
      .order('receipt_no'),
    supabase
      .from('student_fee_category_change_refunds')
      .select('change_id, fee_refunds(id, refund_no, amount, status)')
      .in('change_id', ids),
  ]);

  const linesByChange = new Map<string, CategoryChangeLine[]>();
  for (const row of lines ?? []) {
    const list = linesByChange.get(row.change_id) ?? [];
    list.push({
      id: row.id,
      feeTypeName: row.fee_type_name,
      installmentName: row.installment_name,
      disposition: row.disposition as Disposition,
      previousPayable: Number(row.previous_payable),
      previousPaid: Number(row.previous_paid),
      newPayable: Number(row.new_payable),
      newPaid: Number(row.new_paid),
      newPending: Number(row.new_pending),
    });
    linesByChange.set(row.change_id, list);
  }

  const movesByChange = new Map<string, RegisterMove[]>();
  for (const row of moveRows ?? []) {
    const list = movesByChange.get(row.change_id) ?? [];
    list.push({
      id: row.id,
      receiptNo: row.receipt_no,
      feeTypeName: row.fee_type_name,
      installmentName: row.installment_name,
      previousAmount: Number(row.previous_amount),
      newAmount: Number(row.new_amount),
    });
    movesByChange.set(row.change_id, list);
  }

  const refundsByChange = new Map<string, CategoryChangeRefund[]>();
  for (const row of (vouchers ?? []) as unknown as {
    change_id: string;
    fee_refunds: { id: string; refund_no: string | null; amount: number; status: string } | null;
  }[]) {
    if (!row.fee_refunds) continue;
    const list = refundsByChange.get(row.change_id) ?? [];
    list.push({
      id: row.fee_refunds.id,
      refundNo: row.fee_refunds.refund_no,
      amount: Number(row.fee_refunds.amount),
      status: row.fee_refunds.status,
    });
    refundsByChange.set(row.change_id, list);
  }

  return changes.map((row) => ({
    id: row.id,
    changedAt: row.changed_at,
    fromName: row.from_category_name,
    toName: row.to_category_name,
    previousPayable: Number(row.previous_payable),
    newPayable: Number(row.new_payable),
    collected: Number(row.collected),
    reallocated: Number(row.reallocated),
    refunded: Number(row.refunded),
    pending: Number(row.pending),
    reason: row.reason,
    byName: row.changed_by_name,
    lines: linesByChange.get(row.id) ?? [],
    moves: movesByChange.get(row.id) ?? [],
    refunds: refundsByChange.get(row.id) ?? [],
  }));
}

/* ============================================================================
 * The register — every move in the school, for the report.
 * ==========================================================================*/

export interface RegisterRow extends CategoryChangeEntry {
  studentId: string;
  studentName: string;
  admissionNo: string | null;
  className: string | null;
  /** What each receipt settled before and after. Empty for a move with no money. */
  moves: RegisterMove[];
}

export interface CategoryChangeRegister {
  from: string;
  to: string;
  rows: RegisterRow[];
  /** Totals across the range, so the page never re-adds what the rows already say. */
  collected: number;
  reallocated: number;
  refunded: number;
  pending: number;
  /**
   * True when the range holds more moves than one page may total.
   *
   * Said on the page rather than left to the CSV to imply a completeness it
   * does not have — the same bargain `loadFeeReports` makes with its own cap.
   */
  truncated: boolean;
}

const REGISTER_CAP = 500;

/** Today, in the school's own reckoning — the same slice every fee screen takes. */
function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Every category move in a period, with the money and the paper trail.
 *
 * ── Why this is not the audit log ──────────────────────────────────────────
 * `audit_logs` records that a student row changed and what the column went
 * from and to. What it cannot say is the half that matters here: how much had
 * been collected at that moment, how much of it the new price list absorbed,
 * what went back and under which voucher. Those are the columns an auditor
 * reads down, and they only exist because 0274 wrote them at the time.
 */
export async function loadCategoryChangeRegister(
  fromParam?: string,
  toParam?: string,
): Promise<CategoryChangeRegister> {
  const supabase = await createClient();

  const to = toParam || today();
  // A month back by default: long enough to hold a term's corrections, short
  // enough that the page is not a scroll through the year on first open.
  const from =
    fromParam ||
    new Date(Date.parse(`${to}T00:00:00Z`) - 30 * 86_400_000).toISOString().slice(0, 10);

  const { data: changes } = await supabase
    .from('student_fee_category_changes')
    .select(
      'id, student_id, changed_at, from_category_name, to_category_name, previous_payable, new_payable, collected, reallocated, refunded, pending, reason, changed_by_name',
    )
    .gte('changed_at', `${from}T00:00:00`)
    // The whole of the closing day, not up to its midnight: a move made at two
    // in the afternoon must appear in a range that names that date.
    .lte('changed_at', `${to}T23:59:59.999`)
    .order('changed_at', { ascending: false })
    .limit(REGISTER_CAP + 1);

  const capped = (changes ?? []).slice(0, REGISTER_CAP);
  if (capped.length === 0) {
    return { from, to, rows: [], collected: 0, reallocated: 0, refunded: 0, pending: 0, truncated: false };
  }

  const ids = capped.map((row) => row.id);
  const studentIds = [...new Set(capped.map((row) => row.student_id))];

  const [{ data: students }, { data: lines }, { data: moves }, { data: vouchers }] =
    await Promise.all([
      supabase
        .from('students')
        .select('id, first_name, last_name, admission_no, class_name')
        .in('id', studentIds),
      supabase
        .from('student_fee_category_change_lines')
        .select(
          'id, change_id, fee_type_name, installment_name, disposition, previous_payable, previous_paid, new_payable, new_paid, new_pending, sort_order',
        )
        .in('change_id', ids)
        .order('sort_order'),
      supabase
        .from('student_fee_category_change_moves')
        .select(
          'id, change_id, receipt_no, fee_type_name, installment_name, previous_amount, new_amount',
        )
        .in('change_id', ids),
      supabase
        .from('student_fee_category_change_refunds')
        .select('change_id, fee_refunds(id, refund_no, amount, status)')
        .in('change_id', ids),
    ]);

  const studentById = new Map(
    (students ?? []).map((row) => [
      row.id,
      {
        name: [row.first_name, row.last_name].filter(Boolean).join(' '),
        admissionNo: row.admission_no,
        className: row.class_name,
      },
    ]),
  );

  const linesByChange = new Map<string, CategoryChangeLine[]>();
  for (const row of lines ?? []) {
    const list = linesByChange.get(row.change_id) ?? [];
    list.push({
      id: row.id,
      feeTypeName: row.fee_type_name,
      installmentName: row.installment_name,
      disposition: row.disposition as Disposition,
      previousPayable: Number(row.previous_payable),
      previousPaid: Number(row.previous_paid),
      newPayable: Number(row.new_payable),
      newPaid: Number(row.new_paid),
      newPending: Number(row.new_pending),
    });
    linesByChange.set(row.change_id, list);
  }

  const movesByChange = new Map<string, RegisterMove[]>();
  for (const row of moves ?? []) {
    const list = movesByChange.get(row.change_id) ?? [];
    list.push({
      id: row.id,
      receiptNo: row.receipt_no,
      feeTypeName: row.fee_type_name,
      installmentName: row.installment_name,
      previousAmount: Number(row.previous_amount),
      newAmount: Number(row.new_amount),
    });
    movesByChange.set(row.change_id, list);
  }

  const refundsByChange = new Map<string, CategoryChangeRefund[]>();
  for (const row of (vouchers ?? []) as unknown as {
    change_id: string;
    fee_refunds: { id: string; refund_no: string | null; amount: number; status: string } | null;
  }[]) {
    if (!row.fee_refunds) continue;
    const list = refundsByChange.get(row.change_id) ?? [];
    list.push({
      id: row.fee_refunds.id,
      refundNo: row.fee_refunds.refund_no,
      amount: Number(row.fee_refunds.amount),
      status: row.fee_refunds.status,
    });
    refundsByChange.set(row.change_id, list);
  }

  const rows: RegisterRow[] = capped.map((row) => {
    const student = studentById.get(row.student_id);
    return {
      id: row.id,
      studentId: row.student_id,
      studentName: student?.name ?? 'Unknown student',
      admissionNo: student?.admissionNo ?? null,
      className: student?.className ?? null,
      changedAt: row.changed_at,
      fromName: row.from_category_name,
      toName: row.to_category_name,
      previousPayable: Number(row.previous_payable),
      newPayable: Number(row.new_payable),
      collected: Number(row.collected),
      reallocated: Number(row.reallocated),
      refunded: Number(row.refunded),
      pending: Number(row.pending),
      reason: row.reason,
      byName: row.changed_by_name,
      lines: linesByChange.get(row.id) ?? [],
      moves: movesByChange.get(row.id) ?? [],
      refunds: refundsByChange.get(row.id) ?? [],
    };
  });

  return {
    from,
    to,
    rows,
    collected: rows.reduce((sum, row) => sum + row.collected, 0),
    reallocated: rows.reduce((sum, row) => sum + row.reallocated, 0),
    refunded: rows.reduce((sum, row) => sum + row.refunded, 0),
    pending: rows.reduce((sum, row) => sum + row.pending, 0),
    truncated: (changes ?? []).length > REGISTER_CAP,
  };
}
