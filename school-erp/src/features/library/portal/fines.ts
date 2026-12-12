import type { LibraryPortalSummary } from '@/types/database';

/**
 * What a family OWES the library, and what is merely building up — written down
 * once because two clients quoted two different numbers under one word, "fine".
 *
 * ── The rule ───────────────────────────────────────────────────────────────
 * A library fine has two states and they are not interchangeable:
 *
 *  * **Collectible.** The loan is closed — `returned` or `lost` — so the amount
 *    is final, and `fine_outstanding` is that amount net of what has already
 *    been paid and of any approved waiver. This is money the desk will take.
 *  * **Accruing.** The loan is still `issued` and past its due date, so
 *    `fine_amount` is an ESTIMATE of what it will come to if the book came back
 *    today. It grows every night, a longer loan can be renewed, and a waiver may
 *    wipe it. Nothing is owed until the book is back.
 *
 * `vw_library_loans` encodes exactly that split: 0210 computes `fine_amount` for
 * an overdue open loan as well as a closed one, and 0214 makes
 * `fine_outstanding` non-zero only `when l.status in ('returned','lost')`.
 * `library_portal_summary` (0217) then sums `fine_outstanding` over ALL of the
 * member's loans into `pending_fine_total`, which is the one figure a family may
 * be asked to settle.
 *
 * ── The divergence this exists to stop ─────────────────────────────────────
 * The phone app ignored `pending_fine_total` and printed
 * `sum(fine_amount)` over the `current` array instead — i.e. the estimate, over
 * exactly the loans whose outstanding is zero by construction. The two surfaces
 * were therefore summing DISJOINT sets and could agree only when both were
 * nought: a family that had returned an overdue book and owed ₹50 saw "₹50
 * pending" in the browser and "₹0 fine due" on the phone, and a family still
 * holding an overdue book saw the reverse. Either way one surface was asking for
 * money the other said was not owed.
 *
 * So the two numbers get two names here, and anything drawing this screen — this
 * portal, the student portal, or a second client such as the app — takes them
 * from these functions rather than re-deciding which column means what.
 */

/**
 * The amount the library desk will actually take — `pending_fine_total`.
 *
 * Read from the RPC rather than re-summed from `history`, deliberately: the RPC
 * sums over every loan of the member, and `history` is capped at the last
 * hundred (0217). A family with a long record would have been quoted less than
 * they owe by a client that added the rows it happened to be sent.
 */
export function collectibleFineTotal(summary: LibraryPortalSummary | null): number {
  return Number(summary?.pending_fine_total ?? 0);
}

/**
 * What is building up on books that are still out — an estimate, never a debt.
 *
 * Only the overdue open loans contribute: a loan inside its due date has
 * `fine_amount` nought anyway, and filtering on `is_overdue` says in code what
 * the figure means rather than relying on that.
 *
 * This is the number the "Fine so far" line on each borrowed row already shows
 * per book. Totalled here so the tile above those rows can say which of the two
 * kinds of fine it is reporting — a tile reading "Nothing owed" over a row
 * reading "Fine so far ₹50" is a contradiction a family rings the office about,
 * even though both statements are true.
 */
export function accruingFineEstimate(
  loans: readonly { is_overdue: boolean; fine_amount: number }[],
): number {
  return loans
    .filter((loan) => loan.is_overdue)
    .reduce((sum, loan) => sum + Number(loan.fine_amount ?? 0), 0);
}
