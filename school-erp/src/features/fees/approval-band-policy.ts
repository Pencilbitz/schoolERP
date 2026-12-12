import type { FeeApprovalAction } from '@/types/database';

/**
 * Amount bands — the pure half.
 *
 * ── Why this is split from `approval-bands.ts` ─────────────────────────────
 * That module is `server-only`, because it reads the database. The MATCHER is
 * not: the dialog where a clerk types an amount has to be able to say, as they
 * type, whether that amount needs a signature and whose — and it can only do
 * that if the rule crosses to the browser.
 *
 * The same split `approval-policy.ts` and `approval-roster.ts` already make,
 * and for the same reason. What must never be split is the RULE itself: one
 * matcher, used by the server action that opens the chain and by the dialog
 * that predicts it, so the sentence the clerk reads and the queue they get
 * cannot disagree.
 */

export interface ApprovalBand {
  id: string;
  /** Inclusive top of the band. Null is the open-ended one. */
  upper: number | null;
  /** Ordered — the first signs first. Empty means nobody signs. */
  approvers: string[];
}

export type ApprovalBandSet = Record<FeeApprovalAction, ApprovalBand[]>;

export const BAND_ACTIONS: FeeApprovalAction[] = [
  'fee_waiver',
  'fee_concession',
  'fee_adhoc_concession',
  'fee_refund',
  'fee_receipt_cancel',
];

export const BAND_ACTION_LABELS: Record<FeeApprovalAction, string> = {
  fee_waiver: 'Writing off what a family owes',
  fee_concession: 'Assigning a concession to a student',
  fee_adhoc_concession: 'Giving a one-off discount at the counter',
  fee_refund: 'Refunding money already receipted',
  fee_receipt_cancel: 'Striking a receipt',
};

/**
 * Where a banded act records its signatures (0335).
 *
 * Almost always its own key. The exception is the counter's one-off discount,
 * which is banded on its own scale and SIGNED under the catalogue concession's:
 * `guard_banded_approval` sits on `student_fee_concessions` with
 * `fee_concession` baked in as a trigger argument, and counts only steps
 * carrying that key. Writing an adhoc chain under a key of its own would leave
 * the guard counting zero unsigned steps and letting the approval through with
 * nobody having signed — a hole precisely where the money is.
 *
 * One map, so the split is stated once instead of being remembered at each of
 * the three call sites that write a chain.
 */
export const BAND_STEP_KEY: Record<FeeApprovalAction, FeeApprovalAction> = {
  fee_waiver: 'fee_waiver',
  fee_concession: 'fee_concession',
  fee_adhoc_concession: 'fee_concession',
  fee_refund: 'fee_refund',
  fee_receipt_cancel: 'fee_receipt_cancel',
};

/**
 * The two acts where cash actually leaves the building (0280).
 *
 * Kept as its own list because the two REVERSALS share a property the other
 * pair does not: they are judged on money the school has already told a family
 * it received. A screen that explains banding to a bursar groups them that way,
 * and so does the settings tab.
 */
export const REVERSAL_ACTIONS: FeeApprovalAction[] = ['fee_refund', 'fee_receipt_cancel'];

/**
 * A percentage concession has no rupee value until it meets a child's bill.
 *
 * It is therefore banded at the top, and this is the constant that says so
 * rather than a bare `Infinity` appearing in three files. A percentage is
 * open-ended by nature — 50% of a ₹9,000 bill and 50% of a ₹90,000 bill are the
 * same scheme and different money — so the school's highest authority signs for
 * it. That is the safe direction to be wrong in, and the assign screen says it
 * on the form rather than leaving somebody to discover it in the queue.
 */
export const OPEN_ENDED_VALUE = Number.POSITIVE_INFINITY;

/** Smallest ceiling first, open-ended last. */
export function compareBands(a: ApprovalBand, b: ApprovalBand): number {
  if (a.upper === null) return b.upper === null ? 0 : 1;
  if (b.upper === null) return -1;
  return a.upper - b.upper;
}

/**
 * Who has to sign for this much money, in order.
 *
 * The mirror of `public.fee_approval_chain` in 0272, and it must stay one: the
 * database refuses an approval that the chain has not collected, so a matcher
 * here that picked a different band would build a queue the database then
 * refuses to clear. Both take the SMALLEST ceiling that still covers the
 * amount, both treat the ceiling as inclusive, and both fall through to the
 * open-ended band only when no finite one fits.
 *
 * ── Why an amount above every ceiling with no open-ended band is null ──────
 * That configuration is refused when the bands are saved, so it should not
 * exist. If it does — a row hand-edited, a half-restored backup — the answer is
 * "not banded", which sends the act back to the on/off switch and its ordinary
 * approval queue. The alternative, treating it as an empty chain, would
 * auto-approve the LARGEST write-offs in the school on the strength of a
 * missing row.
 */
export function chainFor(bands: ApprovalBand[], amount: number): string[] | null {
  if (bands.length === 0) return null;

  const ordered = [...bands].sort(compareBands);
  const band = ordered.find((entry) => entry.upper === null || amount <= entry.upper);
  return band ? band.approvers : null;
}

/**
 * The band an amount falls in, for a screen that wants to name it.
 *
 * Same matcher, different return: the queue says "this needed the principal
 * because it is over ₹10,000", and that sentence needs the ceiling as well as
 * the people.
 */
export function bandFor(bands: ApprovalBand[], amount: number): ApprovalBand | null {
  if (bands.length === 0) return null;
  return (
    [...bands].sort(compareBands).find((entry) => entry.upper === null || amount <= entry.upper) ??
    null
  );
}


/**
 * Somebody who may be put in a chain — a person holding the approve permission on
 * Fees, or an administrator, who bypasses the matrix here as everywhere else.
 */
export interface BandCandidate {
  id: string;
  name: string;
  isAdmin: boolean;
}
