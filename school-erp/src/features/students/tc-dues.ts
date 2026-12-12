/**
 * What the fee module says a family still owes, in the shape the transfer
 * certificate's issue confirmation lists it.
 *
 * ── Why this module is plain ────────────────────────────────────────────────
 * The TC workspace is `'use client'` and renders these; `feeDuesFor` in
 * `exit-print.ts` builds them and is `server-only`. Same split as `arrears.ts`
 * and `arrears-data.ts`: the shapes live where either half may import them.
 */

/** One instalment with something still open on it. */
export interface PendingFeeLine {
  /** The instalment's own name — "Term 2", "April", "Annual". */
  name: string;
  dueOn: string | null;
  overdue: boolean;
  /** What this line adds to the year's figure. Includes `fine`. */
  amount: number;
  /**
   * The part of `amount` that is a penalty.
   *
   * Only ever non-zero on an earlier year's line, where the fine is frozen at
   * the year's end and IS owed (see `arrears.ts`). This year's late fee is a
   * charge the counter may still waive, so it is never folded into a line —
   * it is reported once, on `FeeDues.lateFee`, beside the total.
   */
  fine: number;
}

/** One fee head, as the fee card names it, and what is open under it. */
export interface PendingFeeHead {
  name: string;
  lines: PendingFeeLine[];
  /** Sum of the lines' `amount`. */
  amount: number;
}

/** One academic year with something still owed in it. */
export interface PendingFeeYear {
  sessionName: string | null;
  /** The year the child is enrolled in now, as opposed to an arrear. */
  current: boolean;
  heads: PendingFeeHead[];
  /**
   * The balance less what the lines add up to.
   *
   * Negative when the family paid money that was not set against any one fee
   * — it reduces what they owe without closing a particular line. Positive
   * where a refund or a receipt moved after allocation left the account owing
   * more than its open lines show. Zero almost always. Carried so the list
   * adds up to the figure the certificate prints, to the rupee.
   */
  adjustment: number;
  /** What this year adds to `FeeDues.total`. */
  total: number;
}

export interface FeeDues {
  /** Earlier years oldest first, then this year last. Only years that owe. */
  years: PendingFeeYear[];
  /** The figure the certificate prints as dues, and the one issue is gated on. */
  total: number;
  /** This year's late fees as they stand today. NOT part of `total`. */
  lateFee: number;
  /** Earlier years that exist but were beyond the arrears reader's reach. */
  notRead: number;
}
