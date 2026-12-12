/**
 * Pro rata by joining date — what a mid-year admission actually owes.
 *
 * ── The gap this closes ────────────────────────────────────────────────────
 * A child admitted on 12 October was billed the same twelve monthly
 * instalments as one who started in April: April to September for months the
 * school had not met them, and the whole of October for nineteen days of it.
 * Offices worked around it by hand — a waiver per line, or a concession
 * invented for the purpose — which is money written off in a register that
 * says "forgiven" about a charge that was never owed in the first place.
 *
 * ── No database client, on purpose ─────────────────────────────────────────
 * Same reason as `money.ts`, `fine-policy.ts` and `head-policy.ts`: G7 calls
 * this directly, with no server and no fixtures. Fee arithmetic that can only
 * be exercised by rendering a page is arithmetic nobody checks, and this is the
 * kind that is wrong quietly — every screen agreeing, all of them wrong.
 *
 * ── The safety property, and why it is the first rule ──────────────────────
 * A continuing student is NEVER prorated. The factor is 1 unless the joining
 * date falls strictly inside the session being billed. This is what makes the
 * switch safe to turn on in a school of four hundred: `date_of_admission` on a
 * Grade 9 roll is the day they joined the school in 2019, not the day this year
 * started, and a rule that read it naively would zero out an entire year's
 * arrears for every child on the roll.
 *
 * ── Which span the fraction is taken over ─────────────────────────────────
 * The instalment's own period, which belongs to the schedule the FEE TYPE is
 * on. Tuition on a monthly plan splits on the month; transport on a quarterly
 * plan splits on the quarter. Each head is measured against the dates the
 * school configured for it rather than against one shared span, because a
 * school that runs two schedules means the two to differ.
 *
 * When an instalment has no period dates — the columns are nullable — the
 * academic session stands in as its span. See `proRataFor` for what that costs.
 *
 * ── What is NOT prorated, and why ──────────────────────────────────────────
 * A line with no period AT ALL: an annual head with no schedule, a one-shot
 * charge, a transport fee priced off its own assignment dates. These never
 * reach `proRataFor` — the card builds them outside the instalment loop — and
 * they should not: a charge that is not a span of time has no fraction to take.
 *
 * `new_admission` heads are excluded explicitly, even when they do sit on a
 * schedule. Such a head is charged BECAUSE the child is new, and billing a late
 * joiner three-twelfths of it is not pro rata, it is a discount.
 */

export type ProRataBasis = 'off' | 'day' | 'period';

export const PRO_RATA_BASES: readonly ProRataBasis[] = ['off', 'day', 'period'] as const;

export const PRO_RATA_LABELS: Record<ProRataBasis, string> = {
  off: 'Charge the whole year',
  day: 'By the day',
  period: 'By whole instalments',
};

export const PRO_RATA_NOTES: Record<ProRataBasis, string> = {
  off: 'Every student is billed for every instalment, whenever they joined. This is the starting setting.',
  day: 'The instalment they joined during is split by the days they were enrolled. Instalments that ended before they arrived are not charged.',
  period: 'The instalment they joined during is charged in full. Instalments that ended before they arrived are not charged.',
};

/** The line being charged. Nulls mean the schedule never dated this period. */
export interface BilledPeriod {
  start: string | null;
  end: string | null;
}

export interface ProRataInput {
  basis: ProRataBasis;
  /** `students.date_of_admission`. Null means nobody recorded when they joined. */
  joinedOn: string | null;
  /** The year being billed — the fence that protects continuing students. */
  sessionStart: string | null;
  sessionEnd: string | null;
  period: BilledPeriod;
  /**
   * A head charged because the child is NEW is never split. See the note at the
   * top of this file.
   */
  isNewAdmissionHead?: boolean;
}

export interface ProRataResult {
  /** 0 to 1. Multiply the gross by it. */
  factor: number;
  /** Whether the factor is anything other than 1. */
  applied: boolean;
  /**
   * Why, in a phrase a card can print beside the line. Null when nothing was
   * done — the overwhelmingly common case, and a card must say nothing at all
   * about the four hundred students this never touches.
   */
  note: string | null;
  /**
   * The rule could not be decided because a record is missing, so the line was
   * charged IN FULL.
   *
   * The same convention `headReaches` uses, and for the same reason: silently
   * reducing a bill over a blank field is the one outcome nobody can audit.
   * Surfaced on the screens, never acted on.
   */
  gap: string | null;
}

const FULL: ProRataResult = { factor: 1, applied: false, note: null, gap: null };

/** ISO `YYYY-MM-DD` throughout, so string comparison is date order. */
function days(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  // Inclusive of both ends: 1 April to 30 April is 30 days, not 29. A family
  // paying for "the days my child was here" counts the first one.
  return Math.floor((b - a) / 86_400_000) + 1;
}

function pretty(value: string): string {
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

/**
 * What fraction of one instalment a student who joined mid-year owes.
 *
 * The checks run in the order a reader would apply them, and each one that
 * returns early is a case where nothing should happen — which is why the
 * function is mostly guards. Only the last few lines do arithmetic.
 */
export function proRataFor(input: ProRataInput): ProRataResult {
  const { basis, joinedOn, sessionStart, sessionEnd, period } = input;

  if (basis === 'off') return FULL;

  // A head charged because the child is new is not a time-based charge.
  if (input.isNewAdmissionHead) return FULL;

  if (!joinedOn) {
    return {
      ...FULL,
      gap: 'Charged in full: this student has no date of admission recorded, so there is nothing to prorate from.',
    };
  }

  if (!sessionStart || !sessionEnd) {
    return {
      ...FULL,
      gap: 'Charged in full: this academic session has no start and end date, so a mid-year joiner cannot be told apart from a continuing one. Set the session dates.',
    };
  }

  /**
   * The fence. Anything not admitted DURING this session is a continuing
   * student — or a data error — and is billed the whole year.
   *
   * `joinedOn > sessionEnd` is the data error: a date after the year it is
   * being billed in. Charging in full is the safe answer; zeroing every line
   * would hand the family a free year off a typo.
   */
  if (joinedOn <= sessionStart || joinedOn > sessionEnd) return FULL;

  /**
   * The span the fraction is taken over.
   *
   * Normally the instalment's own period, which comes from the schedule the
   * fee TYPE is on — so tuition on a monthly plan splits on the month while
   * transport on a quarterly plan splits on the quarter, each against the dates
   * the school configured for it.
   *
   * ── The fallback, and what it costs ───────────────────────────────────────
   * `period_start_date` and `period_end_date` are nullable, and a school that
   * built its schedule by hand may have left them blank. Rather than refuse to
   * prorate that line, the session is used as its span.
   *
   * That is a real trade and it is worth naming: a periodless April instalment
   * for an October joiner is then charged at the year's fraction — 47%, not
   * zero — because the session, unlike April, has not closed before they
   * arrived. A dated schedule drops it entirely. The line says which span it
   * used so the difference is visible rather than mysterious, and the fix is
   * always the same one: date the schedule.
   */
  const fellBack = !period.start || !period.end;
  const start = fellBack ? sessionStart : (period.start as string);
  const end = fellBack ? sessionEnd : (period.end as string);
  const spanNote = fellBack
    ? ' (this instalment has no period dates, so the academic session was used — date the schedule to bill it exactly)'
    : '';

  // The whole span ran before they arrived. Not a fraction — nothing.
  // Unreachable on the fallback: the session cannot have closed before a
  // joining date that has already been checked to fall inside it.
  if (end < joinedOn) {
    return {
      factor: 0,
      applied: true,
      note: `Not charged — this period closed on ${pretty(end)}, before the student joined on ${pretty(joinedOn)}.`,
      gap: null,
    };
  }

  // They were here for the whole of it.
  if (start >= joinedOn) return FULL;

  // Straddling the joining date: the only case the basis decides.
  if (basis === 'period') {
    return {
      factor: 1,
      applied: false,
      note: `Charged in full — this school does not split the instalment a student joins during.`,
      gap: null,
    };
  }

  const total = days(start, end);
  const enrolled = days(joinedOn, end);
  if (total <= 0 || enrolled <= 0) return FULL;

  const factor = Math.min(1, enrolled / total);

  return {
    factor,
    applied: factor < 1,
    note: `Joined ${pretty(joinedOn)} — charged ${enrolled} of ${total} days${spanNote}.`,
    gap: null,
  };
}

/**
 * One price, reduced to the part actually owed.
 *
 * Rounded to whole rupees, on the same reasoning as `upliftAmount`: nineteen
 * thirty-firsts of ₹2,400 is ₹1,470.967…, and a demand for that is not
 * something a counter can take in cash or a receipt can print cleanly.
 *
 * Floored at zero and capped at the original, so a factor that somehow arrived
 * outside 0–1 cannot invent money in either direction.
 */
export function proRate(amount: number, result: ProRataResult): number {
  const value = Number.isFinite(amount) ? amount : 0;
  if (!result.applied) return value;
  const scaled = Math.round(value * result.factor);
  return Math.max(0, Math.min(value, scaled));
}
