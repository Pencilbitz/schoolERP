/**
 * What happens to money already collected when a child changes fee category.
 *
 * No database client, no `server-only`, no session — the same bargain as
 * `money.ts`, and for the sharper version of the same reason. Every other rule
 * in this module decides what a family is CHARGED; these decide what happens to
 * cash the school is already holding, and getting one wrong shows a parent a
 * paid year as unpaid, or hands back money that was never in excess.
 *
 * `scripts/ci/money-rules.ts` (G7) exercises all of it directly.
 *
 * ── The act being modelled ─────────────────────────────────────────────────
 * A student's bill is computed live from their category (see 0274). Move them
 * and the year re-prices — but their payments are attached to LINES of the old
 * price list, and those lines may not exist on the new one. So the payments
 * have to be re-attached, and the rule for how is this file.
 *
 * ── The rule, in the order a bursar would say it ───────────────────────────
 *   1. Money stays on the line it was paid for, where that line still exists
 *      and still costs something.
 *   2. Otherwise it stays on the HEAD it was paid for — Tuition paid in four
 *      instalments under General is still Tuition under Staff Ward, even if
 *      the new plan bills it in two.
 *   3. Otherwise it goes wherever is still open, oldest line first.
 *   4. Whatever is left over is not the school's to keep, and is refunded.
 *
 * Every step is deliberately conservative in the same direction: the family's
 * intent is preserved as far as it can be, and the residue is named rather
 * than spread thin across lines nobody paid for.
 */

/** Rounded to paise, which is the smallest thing a receipt can say. */
function paise(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

/** Identifies one billable line: a head, and either an instalment or a charge. */
export interface LineRef {
  feeTypeId: string;
  installmentId: string | null;
  /** The one-off charge this line IS, when it is one (0271). */
  adhocChargeId: string | null;
}

/**
 * One line of the key every fee screen uses.
 *
 * The adhoc charge takes precedence, exactly as it does in
 * `loadStudentFeeCard`: a charge carries a null instalment by construction, so
 * keying it by head-and-year would put every breakage charge on one head into
 * the same bucket and one payment would appear to settle all of them.
 */
export function lineKey(row: LineRef): string {
  return row.adhocChargeId
    ? `${row.feeTypeId}:adhoc:${row.adhocChargeId}`
    : `${row.feeTypeId}:${row.installmentId ?? 'year'}`;
}

/** What a receipt settled, before the move. */
export interface PaidLine extends LineRef {
  amount: number;
}

/** A line the NEW price list raises, and what it is asking for. */
export interface TargetLine extends LineRef {
  headName: string;
  installmentName: string | null;
  /**
   * What this line still wants: payable, less anything written off.
   *
   * NOT less what has been paid — the whole point of a reallocation is that
   * every payment is lifted off and placed again, so a line's room is its full
   * asking price and the plan decides what lands on it.
   */
  capacity: number;
  /** Card order: head's own sort, then the instalment's position in the plan. */
  sortOrder: number;
}

export interface PlannedLine extends TargetLine {
  /** What the collected money has been re-attached to this line. */
  reallocated: number;
  /** capacity - reallocated. What the family still owes on it. */
  pending: number;
}

export interface ReallocationPlan {
  lines: PlannedLine[];
  /** Receipts less refunds already approved — what the school is holding. */
  collected: number;
  /** How much of that the new price list had room for. */
  reallocated: number;
  /** The rest. Not a credit: a voucher, per 0274. */
  excess: number;
  /** What the new price list is still owed once everything has landed. */
  pending: number;
  /**
   * Money that could not stay where the family put it.
   *
   * The sum of what moved off its own line — either to another instalment of
   * the same head, to an unrelated head, or out as excess. Shown so the preview
   * can say "₹4,000 of what you have paid does not stay where it was" instead
   * of leaving a bursar to diff two tables by eye.
   */
  moved: number;
}

/**
 * Where each rupee already collected lands under the new price list.
 *
 * `collected` is the pool, not `paid`. They differ in both directions and both
 * differences are real: money taken as a round figure "towards fees" was never
 * allocated to a line at all (and must still be placed), and a receipt that has
 * since been partly refunded has allocation rows worth more than the school now
 * holds (and must not be placed twice).
 */
export function planReallocation(input: {
  collected: number;
  paid: PaidLine[];
  targets: TargetLine[];
}): ReallocationPlan {
  const collected = Math.max(0, paise(input.collected));
  let pool = collected;

  const lines: PlannedLine[] = input.targets
    .map((target) => ({
      ...target,
      capacity: Math.max(0, paise(target.capacity)),
      reallocated: 0,
      pending: 0,
    }))
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const byKey = new Map<string, PlannedLine>();
  const byHead = new Map<string, PlannedLine[]>();
  for (const line of lines) {
    byKey.set(lineKey(line), line);
    const list = byHead.get(line.feeTypeId) ?? [];
    list.push(line);
    byHead.set(line.feeTypeId, list);
  }

  const room = (line: PlannedLine) => Math.max(0, paise(line.capacity - line.reallocated));

  function place(line: PlannedLine, wanted: number): number {
    const amount = paise(Math.min(wanted, room(line), pool));
    if (amount <= 0) return 0;
    line.reallocated = paise(line.reallocated + amount);
    pool = paise(pool - amount);
    return amount;
  }

  /* 1 — the same line, which is where nearly all of it stays. */
  const spare = new Map<string, number>();
  let stayed = 0;
  for (const row of input.paid) {
    const wanted = Math.max(0, paise(row.amount));
    const line = byKey.get(lineKey(row));
    const placed = line ? place(line, wanted) : 0;
    stayed = paise(stayed + placed);

    const left = paise(wanted - placed);
    if (left > 0) spare.set(row.feeTypeId, paise((spare.get(row.feeTypeId) ?? 0) + left));
  }

  /* 2 — the same head, whose instalments the new plan may have redrawn. */
  for (const [feeTypeId, amount] of spare) {
    let left = amount;
    for (const line of byHead.get(feeTypeId) ?? []) {
      if (left <= 0) break;
      left = paise(left - place(line, left));
    }
  }

  /* 3 — anything still open, oldest first. This is also where money that was
     never allocated to anything lands, which is the one improvement a
     reallocation makes to a receipt written as a round figure. */
  for (const line of lines) {
    if (pool <= 0) break;
    place(line, room(line));
  }

  let reallocated = 0;
  let pending = 0;
  for (const line of lines) {
    line.pending = Math.max(0, paise(line.capacity - line.reallocated));
    reallocated = paise(reallocated + line.reallocated);
    pending = paise(pending + line.pending);
  }

  return {
    lines,
    collected,
    reallocated,
    excess: Math.max(0, paise(collected - reallocated)),
    pending,
    moved: Math.max(0, paise(collected - stayed)),
  };
}

/** A live receipt, and how much of it is spoken for by refunds already raised. */
export interface ReceiptRoom {
  id: string;
  amount: number;
  /**
   * Refunds already claiming this receipt (0067 counts pending and approved).
   *
   * Subtracted from what the plan may attach to it: a receipt for ₹10,000 with
   * ₹4,000 already going back can only carry ₹6,000 of settlement, and pushing
   * more onto it would be settling instalments with money that has left.
   */
  claimed: number;
  /** Oldest first. A part payment settles what it was taken for, in order. */
  paidOn: string;
}

export interface AllocationWrite extends LineRef {
  receiptId: string;
  amount: number;
}

/**
 * The plan, cut into rows `fee_receipt_allocations` will accept.
 *
 * An allocation belongs to ONE receipt and the total on a receipt cannot exceed
 * what it collected (0053), so a line settled by three part payments is three
 * rows. Receipts are drawn oldest first: the earliest money settles the earliest
 * line, which is what a receipt book does and what a family expects when they
 * ask what their April payment was for.
 */
export function splitAcrossReceipts(
  lines: Pick<PlannedLine, keyof LineRef | 'reallocated'>[],
  receipts: ReceiptRoom[],
): AllocationWrite[] {
  const purse = [...receipts]
    .sort((a, b) => a.paidOn.localeCompare(b.paidOn) || a.id.localeCompare(b.id))
    .map((receipt) => ({
      id: receipt.id,
      left: Math.max(0, paise(receipt.amount - Math.max(0, receipt.claimed))),
    }));

  const writes: AllocationWrite[] = [];

  for (const line of lines) {
    let owed = Math.max(0, paise(line.reallocated));
    if (owed <= 0) continue;

    for (const receipt of purse) {
      if (owed <= 0) break;
      if (receipt.left <= 0) continue;

      const amount = paise(Math.min(owed, receipt.left));
      receipt.left = paise(receipt.left - amount);
      owed = paise(owed - amount);

      writes.push({
        receiptId: receipt.id,
        feeTypeId: line.feeTypeId,
        installmentId: line.installmentId,
        adhocChargeId: line.adhocChargeId,
        amount,
      });
    }
  }

  return writes;
}

export interface RefundWrite {
  receiptId: string;
  amount: number;
}

/**
 * Which receipts the excess leaves through.
 *
 * NEWEST first, which is the opposite of the settlement order above and
 * deliberately so. What is being returned is the tail of what the family paid —
 * the money that arrived after the new price list had already been covered — so
 * the voucher points at the payment a parent will recognise as the one that
 * turned out to be too much.
 *
 * Room is what a receipt has left after this plan's own allocations and any
 * refund already claiming it. Summed across every receipt that room comes to
 * exactly the excess, so a well-formed plan always places all of it; the
 * remainder is returned rather than swallowed so a caller can refuse to write a
 * plan that does not add up.
 */
export function planRefunds(
  excess: number,
  receipts: ReceiptRoom[],
  writes: AllocationWrite[],
): { refunds: RefundWrite[]; unplaced: number } {
  let left = Math.max(0, paise(excess));
  if (left <= 0) return { refunds: [], unplaced: 0 };

  const attached = new Map<string, number>();
  for (const write of writes) {
    attached.set(write.receiptId, paise((attached.get(write.receiptId) ?? 0) + write.amount));
  }

  const refunds: RefundWrite[] = [];

  for (const receipt of [...receipts].sort(
    (a, b) => b.paidOn.localeCompare(a.paidOn) || b.id.localeCompare(a.id),
  )) {
    if (left <= 0) break;

    const room = paise(
      receipt.amount - Math.max(0, receipt.claimed) - (attached.get(receipt.id) ?? 0),
    );
    if (room <= 0) continue;

    const amount = paise(Math.min(left, room));
    left = paise(left - amount);
    refunds.push({ receiptId: receipt.id, amount });
  }

  return { refunds, unplaced: left };
}
