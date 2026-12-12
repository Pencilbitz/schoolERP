import {
  MODE_LABELS,
  type CollectableMode,
  type CollectionRules,
  type PaymentMode,
} from '@/features/fees/collection-rules';
import { referenceRequired, validateInstrument } from '@/features/fees/mode-fields';

/**
 * One payment, several modes — the split tender (0317).
 *
 * ── What this is for ───────────────────────────────────────────────────────
 * A parent settles a ₹10,000 bill with ₹2,000 in cash and ₹8,000 by transfer.
 * That is one payment against one bill, and until 0317 the counter could only
 * describe it by lying about ₹8,000 of it or by writing two receipts. Both
 * answers put the day book's mode breakdown out by the difference, which is
 * the one figure a school checks its own honesty against — the count of the
 * cash box against the book.
 *
 * ── Why it is a module and not a switch in the form ────────────────────────
 * `mode-fields.ts` makes the argument in full and this is the same one: the
 * form is not where rules live. `recordStudentFee` accepts whatever is posted
 * to it, so what makes a set of legs valid has to be checkable on the server
 * from the same description the counter drew itself from — otherwise the screen
 * starts promising splits the action refuses, and refusing ones it would have
 * taken. `validateTenders` below is that one check, called from both.
 *
 * ── What a leg carries, and what stays on the receipt ──────────────────────
 * A leg is a mode, an amount, and that mode's own instrument — because a
 * payment that is half cash and half cheque has exactly one cheque number and
 * it belongs to the cheque. Everything that is a fact about the PAYMENT rather
 * than about one part of it stays where it was: the allocations, the challan
 * being settled, the parked change, the payment date, the remark. One receipt,
 * one number, one bill.
 */

/** A leg as the counter holds it: raw text, because a half-typed "1" must stay "1". */
export interface TenderDraft {
  /** Stable across re-orders and removals, so React keys and errors do not slide. */
  key: string;
  mode: CollectableMode;
  amount: string;
  reference: string;
  instrumentDate: string;
  instrumentBank: string;
  bankAccountId: string;
}

/** A leg as it is posted and stored. */
export interface TenderLeg {
  payment_mode: CollectableMode;
  amount: number;
  reference_no: string | null;
  instrument_date: string | null;
  instrument_bank: string | null;
  bank_account_id: string | null;
}

/**
 * How many parts one payment may arrive in.
 *
 * Six, matching the database's own ceiling. Not a rule of accounting: a payment
 * arriving in seven pieces is a clerk using the counter as a scratchpad, and a
 * cap is what turns that into a refusal at the field rather than a receipt
 * nobody at the window can read back to a parent.
 */
export const MAX_TENDERS = 6;

/** The fewest that is still a split. One leg is a single-mode payment. */
export const MIN_TENDERS = 2;

/**
 * Why a payment cannot be split at all, or null when it can.
 *
 * Both refusals are the database's, restated here so the counter can hide the
 * control rather than offer it and then fail the save — and so the sentence a
 * clerk reads is the same one either way.
 */
export function splitBlocked(options: {
  /** Is the payment being made out of the family's own balance? (0281) */
  fromWallet: boolean;
  /** Is it drawn on, or opening, a pooled cheque? (0279) */
  pooled: boolean;
  /** How many modes this school takes at all. */
  modes: readonly CollectableMode[];
}): string | null {
  if (options.fromWallet) {
    return 'A payment made from the wallet cannot be split — the balance is debited for the whole receipt. Take what the credit covers as a wallet payment, and the rest as its own.';
  }

  if (options.pooled) {
    return 'A payment drawn on a pooled cheque cannot be split — the whole receipt is drawn off that instrument.';
  }

  if (options.modes.length < 2) {
    return 'This school takes only one mode of payment, so there is nothing to split across. Add another under Settings → Fee Collection.';
  }

  return null;
}

/** Whole paise, so a sum of floats cannot miss an exact match by a hundredth. */
function paise(value: number): number {
  return Math.round(value * 100);
}

/** What the legs add up to, rounded the way the receipt total is. */
export function tenderTotal(legs: { amount: number }[]): number {
  return legs.reduce((sum, leg) => sum + paise(leg.amount), 0) / 100;
}

/**
 * The mode the receipt itself is filed under — the largest leg (0317).
 *
 * ── Why the largest and not a new "split" value ────────────────────────────
 * Because `fee_receipts.payment_mode` is read by every existing report, filter,
 * receipt design and merge field in the module, and a word that is not a mode
 * would make each of them answer a question nobody asked. The largest leg is
 * the honest one-word answer to "how did this mostly arrive", and the exact
 * answer is one join away for the two screens that need it.
 *
 * Ties go to the earlier leg, which is the one the clerk entered first. It is
 * arbitrary — two equal halves have no larger one — but it is STABLE, and the
 * database's own check accepts any leg holding the maximum.
 */
export function dominantMode(legs: { payment_mode: CollectableMode; amount: number }[]):
  | CollectableMode
  | null {
  let best: { payment_mode: CollectableMode; amount: number } | null = null;
  for (const leg of legs) {
    if (!best || paise(leg.amount) > paise(best.amount)) best = leg;
  }
  return best?.payment_mode ?? null;
}

/** Field key → what is wrong with it. Keyed by leg index, plus a whole-split key. */
export interface TenderErrors {
  /** What is wrong with the set as a whole: the total, the count, a repeat. */
  split?: string;
  /** Per leg, by index: the first thing wrong with that leg. */
  legs: Record<number, string>;
}

/**
 * Everything wrong with a split, in one pass.
 *
 * Pure, so the counter can call it on every keystroke and `recordStudentFee`
 * can call it on what was actually posted. Both get the same sentences, which
 * is the point: a clerk must never be refused by the server in different words
 * from the ones the screen was using.
 *
 * `total` is what the receipt will be written for — the ticked lines plus any
 * parked change. The legs describe how THAT arrived, so they answer to it and
 * not to the lines alone.
 */
export function validateTenders(
  legs: TenderLeg[],
  rules: CollectionRules,
  total: number,
  paidOn: string,
): TenderErrors {
  const errors: TenderErrors = { legs: {} };

  if (legs.length < MIN_TENDERS) {
    errors.split = 'A split payment arrives in at least two parts. Add another, or take it as one mode.';
    return errors;
  }

  if (legs.length > MAX_TENDERS) {
    errors.split = `A payment may be split across at most ${MAX_TENDERS} modes.`;
    return errors;
  }

  legs.forEach((leg, index) => {
    if (!rules.modes.includes(leg.payment_mode)) {
      errors.legs[index] = `This school does not take payment by ${MODE_LABELS[leg.payment_mode].toLowerCase()}. Change it under Settings → Fee Collection if it should.`;
      return;
    }

    if (!(leg.amount > 0)) {
      errors.legs[index] = 'Say how much arrived this way.';
      return;
    }

    /*
     * The leg's instrument, held to exactly what its own mode asks for — the
     * same function a single-mode payment is checked with (0278). So a cheque
     * leg is asked for a cheque number in those words, a cash leg is refused a
     * reference it has nowhere to put, and a post-dated leg is refused whether
     * it arrived alone or beside two others.
     *
     * The remark is deliberately not passed down: it is one note on the
     * receipt, not one per leg, so `other` demanding a remark is a demand on
     * the payment. It is checked once, against the receipt, by the caller.
     */
    const legErrors = validateInstrument(
      leg.payment_mode,
      {
        reference: leg.reference_no ?? '',
        instrument_date: leg.instrument_date ?? '',
        instrument_bank: leg.instrument_bank ?? '',
        // Already satisfied at the receipt level, or the caller has refused it.
        remark: 'x',
      },
      rules,
      paidOn,
    );

    const first = Object.values(legErrors)[0];
    if (first) errors.legs[index] = first;
  });

  /**
   * The same instrument number twice inside one payment.
   *
   * Caught here rather than by the school's `validate_reference` rule, which
   * looks across receipts and would not see two legs of the one being written.
   * Two legs quoting cheque 004417 is a clerk who meant to type two numbers, and
   * it is fixed in a keystroke at the field it was typed into.
   */
  const seen = new Map<string, number>();
  legs.forEach((leg, index) => {
    const reference = (leg.reference_no ?? '').trim().toUpperCase();
    if (!reference) return;
    const at = seen.get(reference);
    if (at === undefined) {
      seen.set(reference, index);
      return;
    }
    if (errors.legs[index]) return;
    errors.legs[index] = `${(leg.reference_no ?? '').trim()} is already on part ${at + 1} of this payment.`;
  });

  /*
   * And the whole has to come to the receipt. Refused rather than absorbed,
   * because the receipt total is what the parent handed over and the legs are
   * the school's account of it: a breakdown that does not add up is a receipt
   * saying it cannot account for part of itself, which is the exact state this
   * table exists to prevent.
   */
  if (Object.keys(errors.legs).length === 0) {
    const sum = legs.reduce((carry, leg) => carry + paise(leg.amount), 0);
    const want = paise(total);
    if (sum !== want) {
      const difference = Math.abs(sum - want) / 100;
      errors.split =
        sum > want
          ? `The parts come to ${(sum / 100).toFixed(2)}, which is ${difference.toFixed(2)} more than this receipt is for.`
          : `The parts come to ${(sum / 100).toFixed(2)} — ${difference.toFixed(2)} of this receipt is still unaccounted for.`;
    }
  }

  return errors;
}

/** Is anything wrong at all? */
export function tendersBroken(errors: TenderErrors): boolean {
  return Boolean(errors.split) || Object.keys(errors.legs).length > 0;
}

/**
 * A leg, in the words the receipt and the day book use.
 *
 * One sentence per part — "Cash ₹2,000" and "Online transfer ₹8,000, UTR
 * HDFCN52026090112345" — because the whole reason a family is handed a split
 * receipt rather than two receipts is that the one piece of paper has to say
 * what happened. Formatting the money is the caller's: this module is imported
 * by the server print path as well as the counter, and the two format currency
 * with different helpers.
 */
export function describeLeg(
  leg: { payment_mode: PaymentMode; amount: number; reference_no?: string | null },
  format: (value: number) => string,
): string {
  const reference = (leg.reference_no ?? '').trim();
  return reference
    ? `${MODE_LABELS[leg.payment_mode]} ${format(leg.amount)} · ${reference}`
    : `${MODE_LABELS[leg.payment_mode]} ${format(leg.amount)}`;
}

/**
 * Is this leg's instrument number compulsory?
 *
 * The school's own `require_reference` rule, asked per leg rather than per
 * receipt — which is the only reading that works once a payment can be half
 * cash. A school that requires a reference for anything but cash requires one
 * for the transfer half and not for the cash half, and asking the question of
 * the receipt's dominant mode would get both halves wrong half the time.
 */
export function legReferenceRequired(mode: CollectableMode, rules: CollectionRules): boolean {
  return referenceRequired(mode, rules);
}
