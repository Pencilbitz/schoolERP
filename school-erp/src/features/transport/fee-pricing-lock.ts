/**
 * A bus fare that somebody has already paid, and what may still be done to it.
 *
 * ── The mistake this exists to refuse ──────────────────────────────────────
 * A transport fare is not stored on the child. It is derived on every read
 * from the stop's price list — `stop_installment_pricing` in
 * `school_settings.features` — so editing that list does not change a future
 * charge, it changes what EVERY past instalment was worth, including the ones
 * a family has already settled.
 *
 * Raise Quarter 2 from ₹1,500 to ₹2,400 after forty families have paid it and
 * the school has silently invoiced them ₹900 each for a quarter that closed.
 * Lower it and every one of those receipts is suddenly an overpayment sitting
 * against a line that no longer needs it. Neither is a demand anybody raised,
 * and both surface weeks later at the counter as a balance nobody can explain.
 *
 * So: an instalment cell that money has settled is closed. The rest of the
 * grid stays open — this locks the CELL, not the stop, because Quarter 3 is
 * still a quarter nobody has bought and pricing it is ordinary work.
 *
 * ── Why it is a school setting and not a constant ─────────────────────────
 * A school that priced a stop wrong and caught it after two receipts has a
 * real correction to make, and the product must not force that into the
 * database. `lock_collected_pricing` under Settings → Fee Collection decides,
 * and defaults ON: the safe direction is the one where money already taken is
 * left alone until somebody deliberately says otherwise.
 *
 * ── Why the same object serves the form and the upload ────────────────────
 * The single-cell editor, "copy prices to other routes" and the bulk workbook
 * are three doors into one write. A rule enforced at one of them is a rule a
 * clerk gets around by using another, so all three consult this.
 *
 * ── Why the decision is here and the queries are next door ────────────────
 * `blockedChanges` is pure, so the pricing grid can grey a cell out with the
 * same function the action refuses it with — one rule, not a server rule and
 * a client approximation that drift apart. The reads live in
 * `fee-pricing-lock-data.ts`, which is `server-only`; a module that pulls in
 * the Supabase server client cannot be imported from a `'use client'` file at
 * all. This is the split `collection-rules.ts` and `collection-rules-data.ts`
 * already use.
 */

/** stop → class (id or name) → instalment → rupees. */
export type StopPricing = Record<string, Record<string, Record<string, number>>>;

export interface PricingChange {
  stopId: string;
  /** The class id or the class name — the grid is written under both. */
  classKey: string;
  installmentId: string;
  amount: number;
}

export interface SettledPayer {
  studentId: string;
  name: string;
  className: string | null;
  /** Settled against this cell, net of refunds. */
  paid: number;
  /** What the price list still says is owed on it today. */
  pending: number;
}

export interface BlockedCell {
  stopId: string;
  stopName: string;
  className: string;
  installmentId: string;
  /** What the grid holds today, and what the change would make it. */
  currentAmount: number;
  proposedAmount: number;
  payers: SettledPayer[];
  paid: number;
}

const cellKey = (stopId: string, classKey: string, installmentId: string) =>
  `${stopId}::${classKey}::${installmentId}`;

const money = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

export interface PricingLock {
  /** Whether the school asked for settled cells to be closed at all. */
  enabled: boolean;
  /** The stored grid, so a "change" that changes nothing is not treated as one. */
  pricing: StopPricing;
  /** Cells money has settled, whether or not the rule is switched on. */
  settled: Map<string, BlockedCell>;
  /** Every payer on a stop, for the impact panel. */
  payersByStop: Map<string, SettledPayer[]>;
}


/**
 * Which of these changes touch a cell money has settled.
 *
 * A change that leaves the amount where it is is not a change — re-saving a
 * grid the school did not edit, which the pricing screen does on every save,
 * must not be refused. Returns an empty list when the school has switched the
 * rule off, so callers can consult the lock unconditionally.
 */
export function blockedChanges(lock: PricingLock, changes: PricingChange[]): BlockedCell[] {
  if (!lock.enabled) return [];

  const blocked = new Map<string, BlockedCell>();

  for (const change of changes) {
    const key = cellKey(change.stopId, change.classKey, change.installmentId);
    const cell = lock.settled.get(key);
    if (!cell) continue;

    const current = lock.pricing[change.stopId]?.[change.classKey]?.[change.installmentId] ?? 0;
    if (money(change.amount) === money(current)) continue;

    blocked.set(key, { ...cell, currentAmount: current, proposedAmount: money(change.amount) });
  }

  return [...blocked.values()];
}

/** Every cell of a whole stop grid, as a change list. */
export function changesFromGrid(
  stopId: string,
  grid: Record<string, Record<string, number>>,
): PricingChange[] {
  const changes: PricingChange[] = [];
  for (const [classKey, instalments] of Object.entries(grid ?? {})) {
    for (const [installmentId, amount] of Object.entries(instalments ?? {})) {
      changes.push({ stopId, classKey, installmentId, amount: money(amount) });
    }
  }
  return changes;
}

/**
 * The refusal, said in the terms the person is deciding in.
 *
 * Names the stop and the class, how many families paid and how much, so the
 * office can see what it would be reopening — a message that says only
 * "not allowed" sends somebody to the database.
 */
export function explainBlocked(blocked: BlockedCell[], instalmentName?: (id: string) => string) {
  const families = new Set(blocked.flatMap((cell) => cell.payers.map((payer) => payer.studentId)));
  const paid = blocked.reduce((sum, cell) => sum + cell.paid, 0);

  const first = blocked[0];
  const where = `${first.stopName} · ${first.className}${
    instalmentName ? ` · ${instalmentName(first.installmentId)}` : ''
  }`;

  const more =
    blocked.length > 1 ? ` and ${blocked.length - 1} other price${blocked.length === 2 ? '' : 's'}` : '';

  return (
    `${where}${more} has already been collected — ${families.size} ` +
    `student${families.size === 1 ? '' : 's'}, ₹${paid.toLocaleString('en-IN')} received. ` +
    `Changing it would re-price an instalment they have paid. ` +
    `Turn off "Lock collected prices" in Settings → Fee Collection if this is a correction you mean to make.`
  );
}

/** Exported for the loader next door, which builds the same keys. */
export { cellKey as pricingCellKey, money as pricingMoney };
