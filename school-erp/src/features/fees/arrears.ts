/**
 * What a family still owes from a year they have been promoted out of.
 *
 * ── Why arrears are derived and never stored ────────────────────────────────
 * A promotion copies a child into the new session as a new `students` row
 * (0103), so 2026-27's debt sits on a row 2027-28's counter is not pointed at.
 * The obvious fix — write an "opening balance" charge into the new year — is
 * the wrong one: it creates a second answer to "what does this family owe for
 * 2026-27", and the moment somebody edits last year's price list, waives a line
 * or cancels a receipt, the two answers disagree and nobody can say which is
 * the school's. So an arrear is READ from the year that raised it, every time,
 * through the same `loadStudentFeeCard` that year's own screens read through.
 * There is nothing to reconcile because there is nothing duplicated.
 *
 * ── Why this module is plain ────────────────────────────────────────────────
 * The counter renders these in the browser and `recordStudentFee` enforces the
 * gate on the server, and both must agree to the rupee about what is owed and
 * what is blocked. Same reasoning as `dues-standing.ts`: the shapes and the
 * rules live in a module either half may import, and only the query is
 * `server-only`.
 */

/** One open line from a closed year, in the shape the counter settles. */
export interface ArrearLine {
  /** Stable across a re-render, and unique across years — see `arrearKey`. */
  key: string;
  feeTypeId: string;
  installmentId: string | null;
  adhocChargeId: string | null;
  head: string;
  installment: string;
  dueOn: string | null;
  /** Fee still open on this line. */
  due: number;
  /**
   * The penalty, frozen at what it stood at when the year closed.
   *
   * A carried-forward fine that went on growing would mean a family quoted
   * ₹300 in April owing ₹950 in September for the same unpaid term, with
   * nothing in between to explain it. The school may still fine the CURRENT
   * year's lines as it always has; what is frozen is the closed year.
   */
  fine: number;
}

/** One previous year, and what is left open in it. */
export interface ArrearYear {
  /** The `students` row that owns this debt — not the child at the counter. */
  studentId: string;
  sessionId: string;
  sessionName: string;
  /** The day the year ended, which is the day its fines were frozen at. */
  endsOn: string | null;
  /** Oldest due date first. */
  lines: ArrearLine[];
  /** Fee still open across the year. */
  fee: number;
  /** Frozen penalty across the year. */
  fine: number;
  /** fee + fine — what clearing this year costs today. */
  total: number;
}

/**
 * A line's identity, unique across years.
 *
 * The session is in the key and has to be: `fee_types` are school-level, so
 * "Tuition, charged for the year" is the same head with the same null
 * instalment in 2026-27 and 2027-28. Keyed without the year, the two lines are
 * one row on the screen and one bucket in the arithmetic.
 */
export function arrearKey(
  sessionId: string,
  line: { feeTypeId: string; installmentId: string | null; adhocChargeId: string | null },
): string {
  return line.adhocChargeId
    ? `${sessionId}:${line.feeTypeId}:adhoc:${line.adhocChargeId}`
    : `${sessionId}:${line.feeTypeId}:${line.installmentId ?? 'year'}`;
}

/** What every open year comes to, together. */
export function arrearsTotal(years: ArrearYear[]): number {
  return years.reduce((sum, year) => sum + year.total, 0);
}

/**
 * The order money is asked for in.
 *
 * Oldest year first, and inside a year the clerk chooses freely — that is the
 * school's rule, not a technical one, and it is the reason this returns years
 * rather than a flat sorted list of lines. A parent paying ₹5,000 against
 * ₹4,300 of arrears and ₹6,000 of this year clears the arrears and puts ₹700
 * on the current year; they do not part-pay two years at once by accident.
 */
export function arrearYearsOldestFirst(years: ArrearYear[]): ArrearYear[] {
  return [...years].sort((a, b) => (a.endsOn ?? '').localeCompare(b.endsOn ?? ''));
}

/**
 * Whether this school may take current-year fees from this family right now.
 *
 * Returns the sentence to say, or null when nothing is in the way. One function
 * so the workspace's warning and the action's refusal are the same words — a
 * clerk told one thing by the screen and another by the failed save has to
 * guess which is the rule.
 *
 * `outstanding` is what is STILL open after whatever the clerk has ticked
 * towards the arrears on this very receipt. A payment that clears 2026-27 in
 * full and puts the rest on 2027-28 is exactly the payment this rule wants, and
 * refusing it because the arrears were open when the screen loaded would make
 * the rule impossible to satisfy in one visit.
 */
export function arrearsBlock(options: {
  enabled: boolean;
  /** Arrears left open once this receipt's own arrear lines are taken off. */
  outstanding: number;
  /** The years the outstanding figure came from, for the sentence. */
  years: ArrearYear[];
  /** Formats money the way the rest of the module does. */
  format: (value: number) => string;
}): string | null {
  if (!options.enabled) return null;
  // Compared in paise. A remainder of a twentieth of a paisa is float noise,
  // not an arrear, and blocking a counter over it would be indefensible.
  if (Math.round(options.outstanding * 100) <= 0) return null;

  const names = arrearYearsOldestFirst(options.years)
    .filter((year) => year.total > 0)
    .map((year) => year.sessionName);

  const which =
    names.length === 0
      ? 'a previous year'
      : names.length === 1
        ? names[0]
        : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

  return `${options.format(options.outstanding)} of ${which} is still open. This school collects the oldest year first — clear the arrears before taking this year's fees, or turn the rule off under Settings → Fee Collection.`;
}
