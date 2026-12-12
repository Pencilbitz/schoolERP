import {
  DEFAULT_CONCESSION_RULES,
  lineConcessionCeiling,
  type ConcessionRules,
} from '@/features/fees/concession-rules';
import type { FeeConcessionRow, FeeFineRow, FeeFineSlabRow } from '@/types/database';

/**
 * The fee module's arithmetic, and nothing else.
 *
 * No database client, no `server-only`, no session — just the rules, as
 * functions of their inputs. Two reasons, and the second is the one that
 * matters.
 *
 * One: the individual fee card and the class dues list both need these, and two
 * implementations of one money rule is the drift that ends with a family shown
 * one number on a screen and charged another on a receipt.
 *
 * Two: rules about money should be checkable without standing up a database. As
 * long as these lived beside the loaders they could only be exercised by
 * rendering a page against real rows — which is how arithmetic ships untested,
 * and arithmetic is the part of a fee module nobody forgives being wrong.
 */

function money(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * How many days late a payment is, counted the way a fine charges it.
 *
 * From the due date PLUS the grace days: a fine with three days' grace on a
 * bill due the 10th starts accruing on the 14th, not the 11th, and starting it
 * a day early is the kind of error a parent notices and an office cannot
 * explain. Zero means not yet chargeable.
 *
 * Exported because the fine editor's worked example asks the same question the
 * engine does, and an example computed by its own arithmetic is a demonstration
 * of a rule the product does not implement.
 */
export function daysLate(dueOn: string | null, graceDays: number, today: string): number {
  if (!dueOn) return 0;

  const start = new Date(`${dueOn}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() + Math.max(0, graceDays || 0));
  const from = start.toISOString().slice(0, 10);
  if (today <= from) return 0;

  return Math.floor(
    (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000,
  );
}

/**
 * Which band a delay of `days` falls into, if any.
 *
 * The one the school points at when it says "31 days late is the second slab".
 * A table with a gap in it — 1–30 then 41–60 — genuinely has no band for day
 * 35, and returning nothing is the honest answer rather than reaching for the
 * nearest one.
 */
function bandFor(slabs: FeeFineSlabRow[], days: number): FeeFineSlabRow | null {
  return (
    slabs.find(
      (slab) => days >= Math.max(1, slab.from_day) && days <= (slab.to_day ?? Number.MAX_SAFE_INTEGER),
    ) ?? null
  );
}

/**
 * What one slab charges, counted over `spanDays` of it.
 *
 * `spanDays` is what makes the two readings of a slab table one function: under
 * `applicable` it is the whole delay, under `cumulative` it is the days inside
 * this band. A flat or percentage band ignores it — being in the band once is
 * the charge, however long it is stood in.
 */
function slabCharge(slab: FeeFineSlabRow, spanDays: number, outstanding: number): number {
  if (spanDays <= 0) return 0;
  if (slab.slab_type === 'daily') return money(slab.value) * spanDays;
  if (slab.slab_type === 'percent') return (outstanding * money(slab.value)) / 100;
  return money(slab.value);
}

/**
 * What a slab table comes to, under whichever reading the school chose.
 *
 * ── The two readings, and why neither is the "correct" one ─────────────────
 * "₹300 for days 1–30, ₹600 for days 31–60." A payment 31 days late costs:
 *
 *   applicable   ₹600 — the delay lands in the second band, so the second
 *                band's figure IS the fine. What a flat table means, and what
 *                a parent reading the notice board expects.
 *   cumulative   ₹900 — the delay passed through the first band and into the
 *                second, so it owes both. What a table of DAILY rates means:
 *                ₹10 a day for a week then ₹20 a day is 7×10 + 7×20 over a
 *                fortnight, and charging all fourteen days at ₹20 overcharges
 *                the families who are latest.
 *
 * Both are in use. The rule says which, and the editor's worked example shows
 * the difference rather than describing it.
 */
function slabTotal(
  slabs: FeeFineSlabRow[],
  mode: FeeFineRow['slab_mode'],
  days: number,
  outstanding: number,
): number {
  if (mode === 'cumulative') {
    return slabs.reduce((sum, slab) => {
      const from = Math.max(1, slab.from_day);
      if (days < from) return sum;
      const to = slab.to_day ?? Number.MAX_SAFE_INTEGER;
      return sum + slabCharge(slab, Math.min(days, to) - from + 1, outstanding);
    }, 0);
  }

  // One band, one charge. A `daily` band read this way charges the whole delay
  // at its own rate, which is what "₹20 a day once you are past a month" means.
  const band = bandFor(slabs, days);
  return band ? slabCharge(band, days, outstanding) : 0;
}

/**
 * What a late fee comes to on one overdue instalment.
 *
 * Returns zero rather than a negative for anything not yet late, so a caller
 * can sum without filtering first.
 *
 * ── Why the extra arguments are optional ───────────────────────────────────
 * `slabs` and `settings` arrived with 0178 and every earlier call site passes
 * neither. A slab fine with no slabs charges nothing, which is the honest
 * answer to "a rule whose table has not been written yet" — not a crash, and
 * not a fallback to `value`, which would invent a penalty the school never set.
 */
export interface FineContext {
  /** The bands of a `slab` fine. Ignored by every other type. */
  slabs?: FeeFineSlabRow[];
  /**
   * How much of this line has already been paid.
   *
   * Only read when the school has switched on "stop the fine once something is
   * paid" — a policy for offices that treat a part payment as the family having
   * come forward, and would rather not go on penalising the remainder.
   */
  paid?: number;
  /** Off unless the school asked for it. */
  stopWhenPartlyPaid?: boolean;
  /**
   * The day the student joined, if the school has asked for dues that fell due
   * before it to be spared. A child admitted in November was not late for July
   * — the school had not met them.
   */
  joinedOn?: string | null;
}

export function lateFeeFor(
  fine: FeeFineRow,
  dueOn: string | null,
  outstanding: number,
  today: string,
  context: FineContext = {},
): number {
  if (outstanding <= 0 || !dueOn) return 0;

  // A rule introduced in November does not invent arrears going back to July.
  if (fine.effective_from && dueOn < fine.effective_from) return 0;

  // A child admitted after the bill fell due was never late for it.
  if (context.joinedOn && dueOn < context.joinedOn) return 0;

  // The school treats a part payment as the family having come forward.
  if (context.stopWhenPartlyPaid && (context.paid ?? 0) > 0) return 0;

  const days = daysLate(dueOn, fine.grace_days ?? 0, today);
  if (days <= 0) return 0;

  const raw =
    fine.fine_type === 'daily'
      ? money(fine.value) * days
      : fine.fine_type === 'percent'
        ? (outstanding * money(fine.value)) / 100
        : fine.fine_type === 'daily_percent'
          ? (outstanding * money(fine.value) * days) / 100
          : fine.fine_type === 'slab'
            ? slabTotal(context.slabs ?? [], fine.slab_mode ?? 'applicable', days, outstanding)
            : money(fine.value);

  // The cap is the whole reason `max_amount` exists, and it applies to the
  // computed figure rather than to the daily rate.
  const capped = fine.max_amount === null || fine.max_amount === undefined
    ? raw
    : Math.min(raw, money(fine.max_amount));

  return Math.max(0, Math.round(capped * 100) / 100);
}

/**
 * The discount rule, in one place.
 *
 * Percentages are summed and capped at 100, then fixed amounts come off what
 * remains, and the result is floored at zero. Applying them one after another
 * instead would make the order matter, and nobody choosing between two
 * concessions is thinking about order.
 *
 * Exported so the class list and the individual card compute the same figure.
 * Two implementations of one money rule is the drift that ends with a parent
 * shown one number on a screen and charged another on a receipt.
 *
 * ── The school's own rules, when it has set any ─────────────────────────────
 * `rules` is optional and defaults to none, so every caller that does not pass
 * it gets the figure this function has always returned. Two of the school's
 * three concession rules are decided HERE, because both are properties of one
 * line and this is the only place that holds one:
 *
 *   best-N        Under `over_count: 'best'`, only the N largest concessions on
 *                 this line are counted. The rest are returned in `ignored`
 *                 rather than dropped silently — a concession a school can see
 *                 on a student and cannot find in the arithmetic is a support
 *                 call, and the honest answer is on the card.
 *
 *   line ceiling  The most that may come off this line at all.
 *
 * The ANNUAL ceiling is not decided here and cannot be: it is a property of the
 * whole card, and this function is handed one line. `allocateConcessionBudget`
 * in `concession-rules.ts` is its other half, and the two loaders call it after
 * every line is built.
 */
export function applyConcessions(
  gross: number,
  /**
   * Narrowed to the three fields the rule reads, so the concession editor's
   * worked example can pass the values sitting in its form rather than
   * assembling a whole row of nulls to satisfy a type. A real
   * `FeeConcessionRow` still satisfies this.
   */
  concessions: Pick<FeeConcessionRow, 'name' | 'concession_type' | 'value'>[],
  rules: ConcessionRules = DEFAULT_CONCESSION_RULES,
): {
  net: number;
  discount: number;
  applied: string[];
  /** Named, not counted: held by the student, worth nothing on this line. */
  ignored: string[];
  /** Set when the line ceiling trimmed the discount, for the card to say so. */
  cappedBy: number | null;
} {
  /*
   * Which of them count, when the school has said only the best N do.
   *
   * Ranked by what each one actually takes off THIS line, because that is the
   * only measure the two kinds share: "50%" and "₹2,000 off" cannot be compared
   * as written, and they swap places between a ₹3,000 line and a ₹6,000 one. A
   * flat amount is ranked at what it can actually reach, so ₹9,000 off a ₹500
   * line ranks as ₹500 rather than outranking everything on a figure no bill
   * could pay out.
   *
   * Ties break on the name. Not cosmetic: the fee card and the class dues list
   * read these rows through different queries and can hand them over in
   * different orders, and an unstable sort would let the two screens count
   * different concessions and show a family two different bills.
   */
  let counted = concessions;
  const ignored: string[] = [];

  if (rules.over_count === 'best' && rules.max_count > 0 && concessions.length > rules.max_count) {
    const ranked = [...concessions].sort((a, b) => {
      const worth = (row: Pick<FeeConcessionRow, 'concession_type' | 'value'>) =>
        row.concession_type === 'percent'
          ? (Math.max(0, gross) * money(row.value)) / 100
          : Math.min(money(row.value), Math.max(0, gross));
      const difference = worth(b) - worth(a);
      if (difference !== 0) return difference;
      return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    });

    counted = ranked.slice(0, rules.max_count);
    for (const row of ranked.slice(rules.max_count)) {
      if (!ignored.includes(row.name)) ignored.push(row.name);
    }
  }

  let percent = 0;
  let flat = 0;
  const applied: string[] = [];

  for (const concession of counted) {
    if (!applied.includes(concession.name)) applied.push(concession.name);
    if (concession.concession_type === 'percent') percent += money(concession.value);
    else flat += money(concession.value);
  }

  const capped = Math.min(percent, 100);
  const raw = Math.max(0, gross - (gross * capped) / 100 - flat);

  /*
   * The line ceiling. Applied to the DISCOUNT rather than to the net, because
   * that is what the school set a limit on — and expressing it as a floor under
   * the net would give the wrong answer the moment pro rata changed the gross.
   */
  const ceiling = lineConcessionCeiling(gross, rules);
  const wanted = Math.max(0, gross - raw);
  const discount = ceiling === null ? wanted : Math.min(wanted, ceiling);

  return {
    net: Math.max(0, gross - discount),
    discount,
    applied,
    ignored,
    cappedBy: ceiling !== null && wanted > ceiling ? ceiling : null,
  };
}

/**
 * One price, moved by a percentage.
 *
 * Used when a class's price list is copied onto other classes — "Class VI is
 * five per cent above Class V" is how a fee committee says it, and doing that
 * arithmetic by hand across twelve classes is how a school ends up with a
 * structure nobody can reconcile.
 *
 * Rounded to whole rupees, because a demand for ₹4,383.50 is not something a
 * counter can take in cash or a receipt can print cleanly. Floored at zero: a
 * negative price is not a refund, it is a mistake that would quietly credit
 * every family in the class.
 *
 * Lives here rather than inline in the action so G7 can assert it. Fee
 * arithmetic that only exists inside a mutation is arithmetic nobody checks.
 */
export function upliftAmount(amount: unknown, percent: number): number {
  const value = money(amount);
  const factor = 1 + (Number.isFinite(percent) ? percent : 0) / 100;
  return Math.max(0, Math.round(value * factor));
}

/**
 * One annual price, spread across the instalments it is charged in.
 *
 * ── Why a school should never type this out ───────────────────────────────
 * A price list is agreed in annual figures — "tuition is twenty-four thousand"
 * — and stored per instalment, because that is what a bill is raised against.
 * Somebody has to do the division, and until now that somebody was a bursar
 * with a calculator, once per head, once per category, once per class. Two
 * hundred divisions on the first day of setup, each of which can be typed
 * wrong, and a wrong one is invisible: four boxes reading 6,000 / 6,000 /
 * 6,000 / 5,000 looks exactly like a deliberate ₹23,000 fee list.
 *
 * ── Why the remainder goes on the FIRST instalment ────────────────────────
 * ₹25,000 over four does not divide. Somebody must be charged the extra rupee,
 * and the choice is between the first instalment and the last. It goes first,
 * because a school reconciles the opening term against the figure it published
 * and wants the rounding visible then rather than discovered in March — and
 * because a family that leaves mid-year has then paid slightly more than their
 * share rather than slightly less, which is the error a school can refund.
 *
 * Whole rupees throughout: a demand for ₹4,383.50 is not something a counter
 * can take in cash or a receipt can print cleanly.
 *
 * `weights` prices an uneven plan — a school that charges half the year in
 * Term 1 passes `[2, 1, 1]`. Omitted, or all zero, means an even split, which
 * is what almost every plan is.
 *
 * Lives here rather than inside the builder so G7 can assert it. Fee arithmetic
 * that only exists inside a mutation is arithmetic nobody checks.
 */
export function splitAcrossInstallments(
  amount: unknown,
  count: number,
  weights?: readonly number[],
): number[] {
  const parts = Math.max(0, Math.floor(Number.isFinite(count) ? count : 0));
  if (parts === 0) return [];

  const total = Math.max(0, Math.round(money(amount)));

  const shares = Array.from({ length: parts }, (_, index) => {
    const weight = weights?.[index];
    return Number.isFinite(weight) && (weight as number) > 0 ? (weight as number) : 0;
  });
  const weighted = shares.reduce((sum, share) => sum + share, 0);

  // An even split is the weighted one with every weight at one — written as the
  // same code path rather than a branch, so the remainder rule cannot differ
  // between the common case and the rare one.
  const basis = weighted > 0 ? shares : Array.from({ length: parts }, () => 1);
  const divisor = weighted > 0 ? weighted : parts;

  const out = basis.map((share) => Math.floor((total * share) / divisor));
  const remainder = total - out.reduce((sum, value) => sum + value, 0);

  // The remainder can exceed one rupee when weights are uneven, so it is handed
  // out a rupee at a time from the front rather than dropped on one line.
  for (let index = 0; index < remainder; index += 1) {
    out[index % parts] += 1;
  }

  return out;
}
