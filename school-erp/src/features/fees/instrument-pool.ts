import type { PaymentMode } from '@/features/fees/collection-rules';
import { MODE_LABELS } from '@/features/fees/collection-rules';
import { MODE_SPECS } from '@/features/fees/mode-fields';

/**
 * One cheque, several children — the reconciliation number (0279).
 *
 * ── The situation ──────────────────────────────────────────────────────────
 * A parent with three children at the school writes ONE cheque for ₹45,000. The
 * counter owes three receipts. Before this existed, that meant three receipts
 * each carrying its own copy of cheque 004417 — which the school's own "no
 * reference twice" rule then refused outright, and which left the bank
 * statement showing one debit against a receipt book showing three cheques.
 *
 * ── What a pool is ─────────────────────────────────────────────────────────
 * The cheque becomes a row of its own with a number the office quotes — the
 * RECONCILIATION NUMBER, RECO0007 — opened at the cheque's face value. The
 * first child's receipt draws ₹15,000 off it; the second and third are taken by
 * quoting RECO0007 rather than retyping the cheque, and each draws the balance
 * down further. What is left is a figure the counter can show, so "put the rest
 * on my daughter's transport" is a question with an answer.
 *
 * ── Why this module is pure ────────────────────────────────────────────────
 * For the reason `mode-fields` gives about `validateInstrument`: the counter
 * checks as the clerk types and `recordStudentFee` checks what was actually
 * posted, and the two must not be able to say different things. Everything here
 * is arithmetic over values both sides already hold. The DATABASE is still the
 * enforcing copy — `sync_fee_instrument_use` refuses an overdraw under a row
 * lock, which is the only place two clerks at two windows can be told apart —
 * and this exists so that neither of them normally gets that far.
 */

/** The modes a school holds one physical instrument for. Read off the mode table. */
export const POOLABLE_MODES: readonly PaymentMode[] = (
  Object.keys(MODE_SPECS) as PaymentMode[]
).filter((mode) => MODE_SPECS[mode].poolable);

export function isPoolable(mode: PaymentMode): boolean {
  return Boolean(MODE_SPECS[mode].poolable);
}

/**
 * What the counter is doing with the instrument in the clerk's hand.
 *
 *   single — this cheque is for this child and nothing else. No pool row, and
 *            the payment is taken exactly as it was before 0279. THE DEFAULT,
 *            because it is what almost every payment is.
 *   open   — this cheque covers more children than the one at the window. Say
 *            what the whole cheque is for; a reco number is issued and this
 *            receipt draws the first share off it.
 *   draw   — the cheque is already on file. Quote its reco number and take this
 *            child's share out of what is left.
 */
export type PoolChoice = 'single' | 'open' | 'draw';

/** A pooled instrument as the counter needs to see it. */
export interface PooledInstrument {
  id: string;
  recoNo: string;
  mode: PaymentMode;
  /** The cheque or draft number. */
  referenceNo: string;
  instrumentDate: string | null;
  /** The other party's bank — drawn on, or issuing. */
  instrumentBank: string | null;
  bankAccountId: string | null;
  /** The school's account, named, for the line the counter shows. */
  bankAccountName: string | null;
  /** Face value. */
  amount: number;
  /** Receipted against it so far — cancelled and bounced receipts do not count. */
  utilised: number;
  /** `amount - utilised`. Generated in the database; never recomputed here. */
  balance: number;
  remark: string | null;
  /** Who is on it, for the clerk who did not take it. Names, not ids. */
  takenFrom: string[];
  createdAt: string;
}

/** One line naming an instrument, for a picker or a summary. */
export function describePool(pool: PooledInstrument): string {
  const parts = [`${MODE_LABELS[pool.mode]} ${pool.referenceNo}`];
  if (pool.instrumentBank) parts.push(pool.instrumentBank);
  if (pool.instrumentDate) parts.push(pool.instrumentDate);
  return parts.join(' · ');
}

/** What would be left on the instrument after this payment. May be negative. */
export function residueAfter(pool: PooledInstrument, paying: number): number {
  return round2(pool.balance - paying);
}

export type PoolErrors = Partial<Record<'instrument_id' | 'instrument_amount', string>>;

export interface PoolIntent {
  choice: PoolChoice;
  mode: PaymentMode;
  /** What this receipt comes to, fine included. */
  paying: number;
  /** The face value the clerk typed, when opening a pool. */
  faceAmount: number;
  /**
   * The instrument picked, when drawing on one.
   *
   * Narrowed to the three fields the rule actually reads, so the server action
   * — which has a row and not a picker entry in hand — can call this without
   * assembling names and balances it has no use for.
   */
  chosen: Pick<PooledInstrument, 'recoNo' | 'mode' | 'balance'> | null;
}

/**
 * Everything wrong with the pooling side of a payment.
 *
 * Empty means the payment may be saved. Money is compared in paise (see
 * `round2`) rather than as floats — `45000.1 - 15000.05 - 30000.05` is not zero
 * in a double, and a clerk being told a fully-used cheque has ₹0.00000001 left
 * is the kind of thing that ends with the counter being abandoned for a paper
 * book.
 */
export function validatePool(intent: PoolIntent): PoolErrors {
  const { choice, mode, chosen } = intent;
  const errors: PoolErrors = {};

  if (choice === 'single') return errors;

  if (!isPoolable(mode)) {
    /*
     * Not reachable from the counter, which only offers the choice on a
     * poolable mode — and checked anyway, because the action accepts what is
     * posted to it and a stale page is a page whose mode changed after the
     * choice was made.
     */
    errors.instrument_id = `${MODE_LABELS[mode]} is one transaction per payment, so there is nothing to share between children.`;
    return errors;
  }

  const paying = round2(intent.paying);

  if (paying <= 0) {
    errors.instrument_id = 'Choose what this payment settles before recording the instrument.';
    return errors;
  }

  if (choice === 'open') {
    const face = round2(intent.faceAmount);

    if (!(face > 0)) {
      errors.instrument_amount = `Enter what the whole ${MODE_LABELS[mode].toLowerCase()} is for.`;
    } else if (face < paying) {
      errors.instrument_amount = `The ${MODE_LABELS[
        mode
      ].toLowerCase()} is for ${money(face)}, and this receipt alone comes to ${money(
        paying,
      )}. A receipt cannot be larger than the instrument it is drawn on.`;
    }

    return errors;
  }

  if (!chosen) {
    errors.instrument_id = 'Pick the reconciliation number this payment comes off.';
    return errors;
  }

  if (chosen.mode !== mode) {
    errors.instrument_id = `${chosen.recoNo} is a ${MODE_LABELS[
      chosen.mode
    ].toLowerCase()}, so it cannot take a ${MODE_LABELS[mode].toLowerCase()} receipt.`;
    return errors;
  }

  if (round2(chosen.balance) < paying) {
    errors.instrument_id = `${chosen.recoNo} has ${money(
      chosen.balance,
    )} left, and this receipt comes to ${money(paying)}. Reduce what is being paid, or take the rest another way.`;
  }

  return errors;
}

/** Paise, as an integer of rupees-and-two-places. Money is never compared raw. */
function round2(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

/**
 * Rupees for a sentence, not for a column.
 *
 * Deliberately not `formatCurrency` from `@/lib/format`: this module is imported
 * by the server action as well as the counter, and the messages it builds are
 * compared against the ones the screen already showed. One formatter, called
 * from one place, is what keeps the two identical.
 */
function money(value: number): string {
  return `₹${round2(value).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}
