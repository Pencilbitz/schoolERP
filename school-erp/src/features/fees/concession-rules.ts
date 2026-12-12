import { formatCurrency } from '@/lib/format';

/**
 * Concession rules — how many a student may hold, and how much they may total.
 *
 * ── What this is NOT ───────────────────────────────────────────────────────
 * Not the approval bands (0272), which say who signs for a discount of a given
 * size. Not the discount limits (0336), which say what one CLERK may give away
 * before the request is refused at the window. Both of those are about the
 * person proposing.
 *
 * This is about the STUDENT: how many discounts may pile onto one child, and
 * how much of their bill may be given away in total. A school can have every
 * signature in place and every clerk inside their ceiling and still end up with
 * a child holding five overlapping concessions that add to 110% off — because
 * nothing in the module was ever asked the question from the child's side.
 *
 * ── The three rules, and why each exists separately ────────────────────────
 *
 *   COUNT    The most concessions one student may hold. A school that offers a
 *            staff waiver, a sibling discount, a merit scholarship and an
 *            early-payment discount did not mean "all four, to the same child".
 *
 *   WHAT HAPPENS AT THE COUNT  Two schools mean two different things by the
 *            same cap, and both are reasonable:
 *
 *              refuse — the third concession does not get assigned. The office
 *                       decides which two the child is on, deliberately, and
 *                       nothing is recorded that the bill then ignores.
 *              best   — the third is recorded, and the BILL counts only the N
 *                       largest on each line. A school that wants its registers
 *                       to say "this child qualifies for all four, and the two
 *                       best were applied" needs the rows to exist.
 *
 *            Left as one setting with two modes rather than two settings,
 *            because a school decides this once and the two answers are
 *            mutually exclusive.
 *
 *   TOTAL    The most of a bill that may be given away at all, as a percentage
 *            and as a figure, annually and per line. A count cap does not bound
 *            the money: two concessions of 60% and 50% are inside a cap of two
 *            and add to more than the fee.
 *
 * ── Why four ceiling boxes and not one ─────────────────────────────────────
 * A percentage and a rupee figure are not comparable — 60% is ₹9,000 on one
 * child's bill and ₹54,000 on another's — so a school that means "60%, but never
 * more than ₹40,000" cannot say it with one number. And "60% of the year" is a
 * different rule from "60% of every instalment": a child free in April and full
 * price in May is at 50% for the year and at 100% on one line. Schools state
 * both, so both are stored, and the TIGHTER of the two binds. Zero in any box
 * is no ceiling of that kind, which is how a school that only thinks in
 * percentages leaves the rupee boxes alone.
 *
 * ── Why this file is not `server-only` ─────────────────────────────────────
 * The same split `collection-rules.ts` and `discount-limit-policy.ts` make. The
 * settings form, the concession editor's worked example and the counter's picker
 * are all `'use client'` and all have to state the rule in the same words the
 * server enforces it in. What must never be split is the rule itself, so the
 * shape, the parsing and the arithmetic live here where anything may read them,
 * and only the query lives in `collection-rules-data.ts`.
 */

export const OVER_COUNT_MODES = ['refuse', 'best'] as const;
export type OverCountMode = (typeof OVER_COUNT_MODES)[number];

export interface ConcessionRules {
  /**
   * The most concessions one student may hold. 0 means no cap.
   *
   * Counted over approved AND pending together: a school that allows two is not
   * helped by a third sitting in the approval queue, and the person approving it
   * is the one who would have to notice.
   */
  max_count: number;

  /**
   * What happens when a student is at the count.
   *
   * `refuse` is how this behaved before the setting existed, and is therefore
   * the default — see the note on `DEFAULT_CONCESSION_RULES`.
   *
   * Note what `refuse` does NOT do: it governs assignment, not arithmetic. A
   * school that lowers its cap from five to two leaves the children already on
   * five holding five, and all five go on counting. Retroactively switching
   * three of them off would re-bill families against receipts they already hold.
   * `best` is the mode for a school that wants the bill to do the choosing.
   */
  over_count: OverCountMode;

  /** The most of a student's YEAR that may be given away, as a percentage. */
  max_annual_percent: number;
  /** The most of a student's year that may be given away, in rupees. */
  max_annual_amount: number;
  /** The most of ONE LINE that may be given away, as a percentage. */
  max_line_percent: number;
  /** The most of one line that may be given away, in rupees. */
  max_line_amount: number;
}

/**
 * How the module behaved before this screen existed.
 *
 * Every value here is "no rule". Shipping this must not change what one family
 * owes: a school that never opens the screen is unaffected by the feature
 * existing, and a school that does opens it deliberately, box by box.
 *
 * `max_count` is the one exception, and only in the sense that it is not new —
 * it was `general.max_concessions`, and 0350 moved the school's own figure over.
 * Its default is still 0, and `refuse` is still what it did.
 */
export const DEFAULT_CONCESSION_RULES: ConcessionRules = {
  max_count: 0,
  over_count: 'refuse',
  max_annual_percent: 0,
  max_annual_amount: 0,
  max_line_percent: 0,
  max_line_amount: 0,
};

function bag(source: unknown, key: string): Record<string, unknown> {
  const outer = source && typeof source === 'object' ? (source as Record<string, unknown>) : {};
  const inner = outer[key];
  return inner && typeof inner === 'object' ? (inner as Record<string, unknown>) : {};
}

const count = (raw: Record<string, unknown>, key: string, fallback: number) => {
  const value = Number(raw[key]);
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
};

/** A rupee ceiling, keeping the paise. Same reasoning as the wallet's. */
const money = (raw: Record<string, unknown>, key: string, fallback: number) => {
  const value = Number(raw[key]);
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) / 100 : fallback;
};

const percent = (raw: Record<string, unknown>, key: string, fallback: number) => {
  const value = Number(raw[key]);
  if (!Number.isFinite(value) || value < 0) return fallback;
  return Math.min(100, Math.round(value * 100) / 100);
};

/**
 * Read the rules, tolerating anything. Same contract as `parseCollectionRules`.
 *
 * ── The legacy fallback ────────────────────────────────────────────────────
 * `max_count` lived at `options.general.max_concessions` until 0350 moved it.
 * That migration copies every school's figure across, so this fallback should
 * never fire — it is here for the row written between the migration running and
 * this build being deployed, because the alternative reading is "no cap", and
 * silently uncapping a school's concessions is the one wrong answer this
 * function must not give.
 */
export function parseConcessionRules(options: unknown): ConcessionRules {
  const raw = bag(options, 'concession_rules');
  const legacy = bag(options, 'general');

  const storedCount =
    'max_count' in raw
      ? count(raw, 'max_count', DEFAULT_CONCESSION_RULES.max_count)
      : count(legacy, 'max_concessions', DEFAULT_CONCESSION_RULES.max_count);

  return {
    max_count: Math.min(20, storedCount),
    // Anything unrecognised reads as `refuse`. A stored value this build does
    // not know is not a reason to start quietly dropping a child's concessions
    // out of a bill on a guess.
    over_count: OVER_COUNT_MODES.includes(raw.over_count as OverCountMode)
      ? (raw.over_count as OverCountMode)
      : DEFAULT_CONCESSION_RULES.over_count,
    max_annual_percent: percent(
      raw,
      'max_annual_percent',
      DEFAULT_CONCESSION_RULES.max_annual_percent,
    ),
    /*
     * Capped at a crore, which is not a policy — it is the same ceiling every
     * money field in this module carries, so a mistyped figure cannot become a
     * limit no bill could ever reach and which therefore reads as "off".
     */
    max_annual_amount: Math.min(
      10_000_000,
      money(raw, 'max_annual_amount', DEFAULT_CONCESSION_RULES.max_annual_amount),
    ),
    max_line_percent: percent(raw, 'max_line_percent', DEFAULT_CONCESSION_RULES.max_line_percent),
    max_line_amount: Math.min(
      10_000_000,
      money(raw, 'max_line_amount', DEFAULT_CONCESSION_RULES.max_line_amount),
    ),
  };
}

/** Whether any rule on this bag actually binds. */
export function hasConcessionRules(rules: ConcessionRules): boolean {
  return (
    rules.max_count > 0 ||
    rules.max_annual_percent > 0 ||
    rules.max_annual_amount > 0 ||
    rules.max_line_percent > 0 ||
    rules.max_line_amount > 0
  );
}

/**
 * The most that may come off a gross of `gross`, or null when nothing binds.
 *
 * One function for both the annual pair and the per-line pair, because the
 * arithmetic is identical and the only difference is which gross it is handed.
 * The tighter of the two bounds wins, and 0 in either means no ceiling of that
 * kind — so a school with only a percentage set gets the percentage, and a
 * school with neither gets null rather than zero. The difference matters: zero
 * would mean "no discount at all".
 */
export function concessionCeiling(
  gross: number,
  percentLimit: number,
  amountLimit: number,
): number | null {
  const bounds: number[] = [];
  if (percentLimit > 0) bounds.push((Math.max(0, gross) * percentLimit) / 100);
  if (amountLimit > 0) bounds.push(amountLimit);
  if (bounds.length === 0) return null;
  return Math.round(Math.min(...bounds) * 100) / 100;
}

/** The year's ceiling for a student whose listed fee totals `annualGross`. */
export function annualConcessionCeiling(
  annualGross: number,
  rules: ConcessionRules,
): number | null {
  return concessionCeiling(annualGross, rules.max_annual_percent, rules.max_annual_amount);
}

/** One line's ceiling. */
export function lineConcessionCeiling(gross: number, rules: ConcessionRules): number | null {
  return concessionCeiling(gross, rules.max_line_percent, rules.max_line_amount);
}

/* -------------------------------------------------------------------------- */
/* Spending the year's ceiling                                                */
/* -------------------------------------------------------------------------- */

export interface BudgetLine {
  /** Whatever the caller keys its lines by — returned untouched. */
  key: string;
  /** The instalment's due date. Null sorts last; see below. */
  dueOn: string | null;
  /** What the concessions would take off this line if nothing bound them. */
  discount: number;
}

/**
 * How much discount each line keeps once the year's ceiling is spent.
 *
 * ── Why in due-date order, and not proportionally ──────────────────────────
 * The obvious implementation scales every line down by the same factor. It is
 * wrong for a reason that only shows up months later: a family who paid April's
 * instalment at a 70% discount holds a receipt for it. Trimming April when the
 * ceiling is lowered in November reopens a settled line and tells that family
 * they owe money against a receipt in their hand — and `fee_records` are
 * permanent (0126), so the receipt cannot be quietly adjusted to match.
 *
 * Spending the ceiling in due-date order is both safe and explainable: the
 * discount runs until the year's allowance is used up, and from there the family
 * pays full price. "Your concession covered the first two terms and reached the
 * school's limit" is a sentence an office can say. A proportional trim is not.
 *
 * The line that straddles the boundary keeps the remainder rather than losing
 * the lot, because the ceiling is a figure and not a fence between instalments.
 *
 * ── Why null due dates sort last ───────────────────────────────────────────
 * A head charged as one annual figure has no due date. It is not "due first",
 * and putting it at the front would let it eat a ceiling the dated instalments
 * were going to spend — so it takes what is left, which is the same treatment a
 * line at the end of the year gets.
 *
 * Pure, and exported, so `ci:money` can assert it without a database. A rule
 * about money that can only be exercised by rendering a page is a rule nobody
 * checks.
 */
export function allocateConcessionBudget(
  lines: BudgetLine[],
  ceiling: number | null,
): Map<string, number> {
  const allowed = new Map<string, number>();
  if (ceiling === null) {
    for (const line of lines) allowed.set(line.key, line.discount);
    return allowed;
  }

  const ordered = [...lines].sort((a, b) => {
    if (a.dueOn === b.dueOn) return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
    if (!a.dueOn) return 1;
    if (!b.dueOn) return -1;
    return a.dueOn < b.dueOn ? -1 : 1;
  });

  let left = Math.max(0, ceiling);
  for (const line of ordered) {
    const want = Math.max(0, line.discount);
    const give = Math.round(Math.min(want, left) * 100) / 100;
    allowed.set(line.key, give);
    left = Math.round((left - give) * 100) / 100;
  }

  return allowed;
}

/* -------------------------------------------------------------------------- */
/* Saying it in words                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Why this student may not have another concession, or null when they may.
 *
 * Pure and exported so the picker can say the same sentence before the button is
 * pressed that the server says when it is — the same contract `overCeiling`
 * keeps for the clerk's own limit. One rule, one copy, two places it is spoken.
 *
 * Only meaningful in `refuse` mode: under `best` the row is accepted and the
 * bill does the choosing, so there is nothing to refuse.
 */
export function overConcessionCount(
  rules: ConcessionRules,
  held: number,
): string | null {
  if (rules.max_count <= 0 || rules.over_count !== 'refuse') return null;
  if (held < rules.max_count) return null;

  return `This school allows at most ${rules.max_count} concession${
    rules.max_count === 1 ? '' : 's'
  } per student, and this one already has ${held}. Withdraw one before adding another.`;
}

/**
 * Why this student's bill cannot give away any more, or null when it can.
 *
 * Takes the discount already standing and what the new concession would add —
 * NOT the new concession alone. A school whose ceiling is ₹40,000 and whose
 * child is already at ₹38,000 is not helped by a refusal that only looks at the
 * ₹5,000 being added.
 *
 * The message gives all three figures, because the useful question at the window
 * is "how much room is there", and a refusal that only says "over the limit"
 * leaves the clerk to work it out from a screen that does not show it.
 */
export function overConcessionTotal(
  rules: ConcessionRules,
  annualGross: number,
  standing: number,
  adding: number,
): string | null {
  const ceiling = annualConcessionCeiling(annualGross, rules);
  if (ceiling === null) return null;

  const stated =
    rules.max_annual_percent > 0 && rules.max_annual_amount > 0
      ? `${rules.max_annual_percent}% of the year’s fee or ${formatCurrency(rules.max_annual_amount)}, whichever is less`
      : rules.max_annual_percent > 0
        ? `${rules.max_annual_percent}% of the year’s fee`
        : formatCurrency(rules.max_annual_amount);

  /*
   * What the rule comes to on THIS bill, but only when that is news.
   *
   * A percentage has no rupee value until it meets a particular child, so
   * "60% of the year's fee — ₹9,000 on this bill" tells a clerk something they
   * cannot work out at the window. A flat ceiling already IS the figure, and
   * appending it produced "₹2,000.00, which is ₹2,000.00 on this bill" — the
   * same number twice in one sentence, which reads as a mistake.
   */
  const onThisBill =
    rules.max_annual_percent > 0 ? `, which is ${formatCurrency(ceiling)} on this bill` : '';

  const room = Math.max(0, Math.round((ceiling - standing) * 100) / 100);

  /*
   * No room at all refuses whatever is being added, INCLUDING nothing.
   *
   * Tested before the overshoot, and that order is the whole behaviour a school
   * asked for: "once the limit is reached, no further concession may be assigned
   * at all". A catalogue scheme cannot be priced before it is granted, so it
   * arrives here with `adding` of 0 — and `0 <= ceiling - standing` is true at
   * exactly the ceiling, which would let an already-maxed student take another.
   */
  if (room <= 0) {
    return `This student is already at the school’s concession limit — ${stated}${onThisBill}, and ${formatCurrency(standing)} has been given. Nothing further can be assigned.`;
  }

  if (standing + adding <= ceiling) return null;

  return `That would give away ${formatCurrency(standing + adding)} of this student’s fee, over the school’s limit of ${stated}${onThisBill}. ${formatCurrency(room)} is left.`;
}

/** How the rules read on a screen that wants to state them up front. */
export function describeConcessionRules(rules: ConcessionRules): string[] {
  const lines: string[] = [];

  if (rules.max_count > 0) {
    lines.push(
      rules.over_count === 'refuse'
        ? `At most ${rules.max_count} concession${rules.max_count === 1 ? '' : 's'} per student — a further one is refused.`
        : `Only the ${rules.max_count} largest concession${rules.max_count === 1 ? '' : 's'} on a line are counted; any others are recorded but discount nothing.`,
    );
  }

  const annual = [
    rules.max_annual_percent > 0 ? `${rules.max_annual_percent}% of the year` : null,
    rules.max_annual_amount > 0 ? formatCurrency(rules.max_annual_amount) : null,
  ].filter(Boolean);
  if (annual.length > 0) {
    // "whichever is less" only when there ARE two bounds to be less than. With
    // one it reads as a comparison against nothing.
    lines.push(
      annual.length > 1
        ? `Never more than ${annual.join(' or ')} given away per student, whichever is less.`
        : `Never more than ${annual[0]} given away per student.`,
    );
  }

  const line = [
    rules.max_line_percent > 0 ? `${rules.max_line_percent}% of a line` : null,
    rules.max_line_amount > 0 ? formatCurrency(rules.max_line_amount) : null,
  ].filter(Boolean);
  if (line.length > 0) {
    lines.push(
      line.length > 1
        ? `Never more than ${line.join(' or ')}, whichever is less, off any one instalment of any one head.`
        : `Never more than ${line[0]} off any one instalment of any one head.`,
    );
  }

  return lines;
}
