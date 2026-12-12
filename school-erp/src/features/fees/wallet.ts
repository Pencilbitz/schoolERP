import type { WalletDirection, WalletEntryKind } from '@/types/database';

/**
 * The student fee wallet — money the school is holding, not money it has earned
 * (0281).
 *
 * ── What a wallet is for ───────────────────────────────────────────────────
 * Four things schools already do and had nowhere to record:
 *
 *   • A parent posted abroad pays ₹60,000 in June "for the year", and the
 *     office spends nine months attaching it to instalments out of a diary.
 *   • A family overpays by ₹1,400. The clerk either forces it into the last
 *     instalment, which then reads as overpaid forever, or hands back change
 *     the school has no record of giving.
 *   • A child leaves in October having paid to March. The residue has to sit
 *     somewhere while the certificate, the library and the bus card are
 *     settled — otherwise it is refunded too early or forgotten.
 *   • "Take it off our credit." There was no credit to take it off.
 *
 * ── The one rule everything here follows ───────────────────────────────────
 * A deposit is NOT income. It is a liability: the school may have to give all
 * of it back, and it becomes income at the moment — and only to the extent —
 * that a fee is settled out of it. That is why there are three movements and
 * not two:
 *
 *     DEPOSIT   money arrives    bank    ← wallet (the school now owes it)
 *     SPEND     a fee is paid    wallet  → income (now it has earned it)
 *     PAYOUT    money leaves     wallet  → bank   (it has given it back)
 *
 * A product that skipped the middle one would report a year's collection that
 * included money it still owed, and would count the same rupee twice the day it
 * was finally spent.
 *
 * ── Why this module is pure ────────────────────────────────────────────────
 * `instrument-pool.ts` gives the argument at length and it is the same one: the
 * counter checks as the clerk types and the server action checks what was
 * actually posted, and the two must not be able to say different things. The
 * DATABASE is still the enforcing copy — `sync_student_wallet` refuses an
 * overdraw under a row lock, which is the only place two clerks at two windows
 * can be told apart — and this exists so neither of them normally gets that far.
 */

/** What the passbook calls each movement, in the words the office uses. */
export const WALLET_KIND_LABELS: Record<WalletEntryKind, string> = {
  deposit: 'Deposit',
  overpayment: 'Change held back',
  fee_payment: 'Fee paid',
  payout: 'Paid back',
  reversal: 'Reversed',
  adjustment: 'Adjustment',
  /*
   * "Moved to" and "Moved from", not "Transfer" twice. A parent reading their
   * own passbook has to see WHICH WAY the money went without working it out
   * from a column of figures — the child's name is in the note, and the verb
   * has to agree with it.
   */
  transfer_out: 'Moved to another student',
  transfer_in: 'Moved from another student',
};

/**
 * One line saying what a movement was, for a passbook row.
 *
 * Deliberately says nothing about the amount or the sign — the row has columns
 * for both, and a narration that repeated them would be read instead of them.
 */
export const WALLET_KIND_HINTS: Record<WalletEntryKind, string> = {
  deposit: 'Handed in to be held against future fees.',
  overpayment: 'The part of a payment that was not put against an instalment.',
  fee_payment: 'Spent settling a fee. This is the point the school earned it.',
  payout: 'Returned to the family against a refund voucher.',
  reversal: 'The line it points at was undone — the receipt behind it was cancelled.',
  adjustment: 'A correction made by hand. The note says why.',
  transfer_out: 'Moved onto another student’s wallet. No money left the school.',
  transfer_in: 'Moved off another student’s wallet. No money reached the school.',
};

/** A wallet as every screen needs to see it. */
export interface StudentWallet {
  id: string;
  studentId: string;
  /** Everything that ever went in. */
  credited: number;
  /** Everything that ever came out. */
  debited: number;
  /** `credited - debited`. Generated in the database; never recomputed here. */
  balance: number;
  /**
   * Waiting to be paid out — raised, not yet signed for.
   *
   * Held apart from `balance` rather than subtracted from it, because the two
   * answer different questions and a clerk needs both: "what is this family's
   * credit" is the balance, and "what may I still promise them" is the balance
   * less this. Merging them would show a family their money had already gone
   * the moment somebody started a form.
   */
  claimed: number;
  closedAt: string | null;
  closeReason: string | null;
  updatedAt: string;
}

/** One line of the passbook, with the running balance the screen shows beside it. */
export interface WalletLine {
  id: string;
  direction: WalletDirection;
  kind: WalletEntryKind;
  amount: number;
  /** The balance immediately AFTER this line. Computed by `withRunningBalance`. */
  running: number;
  at: string;
  note: string | null;
  byName: string | null;
  receiptId: string | null;
  receiptNo: string | null;
  refundId: string | null;
  refundNo: string | null;
  /** True when a later line has already reversed this one. */
  reversed: boolean;
  sessionName: string | null;
}

/**
 * What the family may still be promised — the figure the payout dialog shows
 * and the counter quotes.
 *
 * The balance less what is already waiting to be signed for. A second clerk
 * raising a second voucher against the same residue is the case this exists to
 * stop, and it is not hypothetical: it is what happens on the last week of
 * term, when two people are working through the same list of leavers.
 */
export function spendable(wallet: Pick<StudentWallet, 'balance' | 'claimed' | 'closedAt'>): number {
  if (wallet.closedAt) return 0;
  return Math.max(0, round2(wallet.balance - wallet.claimed));
}

/**
 * The running balance down a passbook.
 *
 * Computed from the OLDEST line forward and then reversed, which is the only
 * order it can be computed in — a running total worked backwards from the
 * current balance would be right until the first line somebody reversed, and
 * then silently wrong for every line above it.
 *
 * `lines` arrives newest-first, because that is how the register reads it.
 */
export function withRunningBalance(lines: Omit<WalletLine, 'running'>[]): WalletLine[] {
  const oldestFirst = [...lines].reverse();
  let running = 0;

  const walked = oldestFirst.map((line) => {
    running = round2(running + (line.direction === 'in' ? line.amount : -line.amount));
    return { ...line, running };
  });

  return walked.reverse();
}

/**
 * The school's own two rules about taking money IN, as one sentence or null.
 *
 * ── Why one function and not two checks at each call site ──────────────────
 * There are three places money can enter a wallet — a deposit, change parked at
 * the counter, and an adjustment made by hand — and each has a screen that must
 * refuse it before the save and an action that must refuse it after. Six copies
 * of "is it on, and does this fit under the ceiling" is six chances for one of
 * them to be written slightly differently, and the one that is wrong is a
 * limit a school believes it has.
 *
 * Returns null when the money may be taken, and the sentence a clerk should
 * read otherwise. Both messages name the figure the school actually set, so
 * "why was this refused" is answerable from the screen rather than from the
 * settings page.
 */
export function walletBlock(
  rules: { enabled: boolean; max_balance: number },
  balance: number,
  adding: number,
): string | null {
  if (!rules.enabled) {
    return 'This school does not hold money on account. Switch it on under Settings → Fee Collection → Wallet if it should.';
  }

  if (rules.max_balance <= 0) return null;

  const after = round2(balance + adding);
  if (after <= round2(rules.max_balance)) return null;

  /*
   * Two sentences again, and for `validateWithdrawal`'s reason: a family who
   * are already at the ceiling and a family this deposit would push over it are
   * acted on differently, and quoting the ceiling alone would leave the clerk
   * doing the arithmetic in front of a parent.
   */
  return balance > 0
    ? `This school holds at most ${money(rules.max_balance)} per family. ${money(
        balance,
      )} is already on this wallet, so ${money(
        Math.max(0, round2(rules.max_balance - balance)),
      )} more may be taken.`
    : `This school holds at most ${money(rules.max_balance)} per family, and ${money(
        adding,
      )} is more than that.`;
}

/**
 * Everything wrong with moving a balance to another child (0286).
 *
 * ── Why this checks BOTH ends ──────────────────────────────────────────────
 * A transfer is the only movement that is simultaneously a withdrawal and a
 * deposit, so both sets of rules apply to it and neither is optional. The
 * giving wallet has to have the money — which is `validateWithdrawal`, reused
 * whole rather than restated — and the RECEIVING wallet has to be under the
 * school's ceiling, which is `walletBlock`. A school with a ₹50,000 cap that
 * could be walked past by transferring ₹40,000 onto a wallet already holding
 * ₹40,000 would have a limit only the deposit screen honoured.
 *
 * The `enabled` switch is deliberately NOT applied to the receiving end. A
 * school that has stopped taking money in has said "take no more" — a transfer
 * takes none: the school's total liability is unchanged, only whose money it is
 * has moved. Blocking it would strand a school mid-way through settling a
 * family, which is exactly when this is used.
 */
export function validateTransfer(input: {
  from: Pick<StudentWallet, 'balance' | 'claimed' | 'closedAt' | 'closeReason'>;
  /** Null when the receiving child has no wallet yet — which is common and fine. */
  to: Pick<StudentWallet, 'balance' | 'closedAt' | 'closeReason'> | null;
  toName: string;
  amount: number;
  /** The ceiling, or 0 for none. The `enabled` switch is not consulted — see above. */
  cap: number;
}): WalletErrors {
  const { from, to, toName, amount, cap } = input;

  // The giving end first: "you have not got it" is the more useful sentence
  // when both ends are wrong at once.
  const leaving = validateWithdrawal(from, amount);
  if (leaving.amount || leaving.wallet) return leaving;

  if (to?.closedAt) {
    return {
      wallet: `${toName}'s wallet was closed — ${
        to.closeReason || 'no reason recorded'
      }. Nothing more goes in or out of it.`,
    };
  }

  const receiving = walletBlock({ enabled: true, max_balance: cap }, to?.balance ?? 0, amount);
  return receiving ? { amount: receiving } : {};
}

export type WalletErrors = Partial<Record<'amount' | 'wallet', string>>;

/**
 * Everything wrong with taking money OUT of a wallet — a fee paid from it, or a
 * payout.
 *
 * Empty means it may be saved. Money is compared in paise (see `round2`) rather
 * than as floats: `11400 - 4000 - 7400` is not zero in a double, and a clerk
 * told a fully-spent wallet has ₹0.00000001 left is how a counter gets
 * abandoned for a paper book.
 */
export function validateWithdrawal(
  wallet: Pick<StudentWallet, 'balance' | 'claimed' | 'closedAt' | 'closeReason'>,
  amount: number,
): WalletErrors {
  const errors: WalletErrors = {};
  const asking = round2(amount);

  if (wallet.closedAt) {
    errors.wallet = `This wallet was closed — ${
      wallet.closeReason || 'no reason recorded'
    }. Nothing more goes in or out of it.`;
    return errors;
  }

  if (!(asking > 0)) {
    errors.amount = 'Enter an amount greater than zero.';
    return errors;
  }

  const available = spendable(wallet);

  if (asking > available) {
    /*
     * Two sentences, because the two ways of running out are acted on
     * differently. An empty wallet means "take it another way"; a wallet whose
     * money is spoken for means "go and look at the voucher that is holding it",
     * and telling the clerk the balance alone would send them arguing with a
     * screen that appears to disagree with itself.
     */
    errors.amount =
      wallet.claimed > 0
        ? `${money(wallet.balance)} is on this wallet but ${money(
            wallet.claimed,
          )} of it is already waiting to be paid out, leaving ${money(
            available,
          )}. Decide that voucher first, or reduce this.`
        : `This wallet holds ${money(available)}, and ${money(
            asking,
          )} is being taken out of it.`;
  }

  return errors;
}

/**
 * Everything wrong with holding money BACK off a payment — the parked change.
 *
 * `allocated` is what the clerk has ticked off against instalments. What is left
 * over may be parked, and nothing else may: parking more than the residue would
 * mean the same rupee both settling a term and sitting on account.
 */
export function validatePark(input: {
  amount: number;
  allocated: number;
  park: number;
}): WalletErrors {
  const errors: WalletErrors = {};
  const park = round2(input.park);

  if (park === 0) return errors;

  if (park < 0) {
    errors.amount = 'A negative amount cannot be held on account.';
    return errors;
  }

  const residue = round2(input.amount - input.allocated);

  if (park > residue) {
    errors.amount =
      residue > 0
        ? `${money(input.amount)} was taken and ${money(
            input.allocated,
          )} of it settles instalments, so only ${money(residue)} is left to hold.`
        : `Every rupee of this payment is already settling an instalment, so there is nothing left to hold. Reduce what is ticked, or take more.`;
  }

  return errors;
}

/**
 * The sentence a counter shows when a family has a balance.
 *
 * Written here rather than in the workspace because the collect screen, the fee
 * card and the payout dialog all say it, and three copies is three chances to
 * describe the same money three ways.
 */
export function describeBalance(wallet: Pick<StudentWallet, 'balance' | 'claimed'>): string {
  if (wallet.claimed > 0) {
    return `${money(wallet.balance)} on account, ${money(wallet.claimed)} of it waiting to be paid back`;
  }
  return `${money(wallet.balance)} on account`;
}

/** Paise, as an integer of rupees-and-two-places. Money is never compared raw. */
function round2(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

/**
 * Rupees for a sentence, not for a column.
 *
 * Deliberately not `formatCurrency` from `@/lib/format`, on `instrument-pool`'s
 * reasoning: this module is imported by the server actions as well as by the
 * screens, and the messages it builds are compared against the ones the screen
 * already showed. One formatter, called from one place, is what keeps the two
 * identical.
 */
function money(value: number): string {
  return `₹${round2(value).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}
