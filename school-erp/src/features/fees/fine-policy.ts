import type {
  FeeFineClassRateRow,
  FeeFineDueDateRow,
  FeeFineHeadRow,
  FeeFineRow,
  FeeFineTargetRow,
} from '@/types/database';

/**
 * Fee Settings — Fines, and the rule that decides which fine reaches a line.
 *
 * `fee-policy.ts` holds General and Global; `collection-rules.ts` holds what the
 * counter offers. This is the fourth tab, and it is the one whose switches move
 * money: every setting here changes a figure a parent is shown and asked to
 * pay, which is why each of them is bound at the point the figure is computed
 * rather than consulted by a screen.
 *
 * ── The rule this file is written under ─────────────────────────────────────
 * Same as its siblings: every setting binds to something. A fine settings
 * screen whose switches do not bind is worse than no screen at all, because it
 * tells a school it has a control it does not have, and the first time that
 * matters is a parent disputing a penalty the office cannot explain.
 *
 * ── Defaults are how the school behaved before the screen existed ──────────
 * Nothing skipped, nothing stopped, no ceiling, and fines mapped to heads —
 * which is what `finesFor` did when nobody had ever been asked. Shipping this
 * changes no school's bills by a rupee until somebody changes a setting.
 */

export interface FineSettings {
  /**
   * What a fine may be mapped to, school-wide.
   *
   * `fee_type` is 0055's rule: a fine names a head, or names none and reaches
   * all of them. `installment` lets a rule name instalments of named classes,
   * or whole classes — the thing a school means when it says "₹50 on the second
   * instalment, seniors only".
   *
   * ── Why this locks, and what it does NOT do ───────────────────────────────
   * It governs what the fine editor OFFERS. It never reinterprets rules that
   * are already written: a setting that silently changed what a stored rule
   * means would rewrite bills across the school the moment somebody flipped a
   * radio, with no record of what changed. So the engine always reads what is
   * actually mapped, and this is locked while any live rule exists — which is
   * the honest version of the reference product's "delete your fines and start
   * over".
   */
  charge_on: 'fee_type' | 'installment';

  /**
   * Spare dues that fell due before the child joined.
   *
   * A student admitted in November is not late for July's instalment — the
   * school had not met them. Off by default because a school that back-dates
   * admissions to the start of the year means the opposite.
   */
  skip_before_joining: boolean;

  /**
   * Stop charging once anything has been paid against the line.
   *
   * For offices that read a part payment as the family having come forward and
   * would rather not go on penalising the remainder. Off by default: the fine
   * has always been charged on what is still open, which is the other reading
   * and the more common one.
   */
  stop_when_partly_paid: boolean;

  /**
   * The most late fee one student may be charged across the year. 0 is none.
   *
   * `fee_fines.max_amount` caps ONE rule on ONE instalment; this caps the
   * family. A school with ₹10 a day on four instalments has four uncapped
   * meters running against one child, and this is the switch that stops the
   * total being a number nobody intended.
   */
  student_cap: number;
}

export const DEFAULT_FINE: FineSettings = {
  charge_on: 'fee_type',
  skip_before_joining: false,
  stop_when_partly_paid: false,
  student_cap: 0,
};

function bag(source: unknown, key: string): Record<string, unknown> {
  const outer = source && typeof source === 'object' ? (source as Record<string, unknown>) : {};
  const inner = outer[key];
  return inner && typeof inner === 'object' ? (inner as Record<string, unknown>) : {};
}

/** Read the fine settings, tolerating anything — same contract as its siblings. */
export function parseFineSettings(options: unknown): FineSettings {
  const raw = bag(options, 'fine');
  const cap = Number(raw.student_cap);

  return {
    charge_on: raw.charge_on === 'installment' ? 'installment' : 'fee_type',
    skip_before_joining:
      typeof raw.skip_before_joining === 'boolean'
        ? raw.skip_before_joining
        : DEFAULT_FINE.skip_before_joining,
    stop_when_partly_paid:
      typeof raw.stop_when_partly_paid === 'boolean'
        ? raw.stop_when_partly_paid
        : DEFAULT_FINE.stop_when_partly_paid,
    student_cap: Number.isFinite(cap) && cap >= 0 ? Math.round(cap * 100) / 100 : 0,
  };
}

/**
 * What a rule charges, in words — the one place that sentence is written.
 *
 * ── Why the formatter is passed in ─────────────────────────────────────────
 * This module has no runtime imports on purpose: `money-rules.ts` calls it
 * directly with nothing but Node, and `@/lib/format` carries `date-fns` behind
 * it. So the caller hands over its own `formatCurrency` and the WORDING stays
 * here, which is the half that was being written twice — once on the register
 * and once, differently, wherever a class's own rate had to be described.
 *
 * "daily 10" and "₹10 a day, capped at ₹500" are the same row and only one of
 * them can be checked at a glance.
 */
export function describeFineCharge(
  fine: Pick<FeeFineRow, 'fine_type' | 'value'>,
  money: (amount: number) => string,
  options: { slabCount?: number } = {},
): string {
  if (fine.fine_type === 'slab') {
    const bands = options.slabCount ?? 0;
    return `${bands} ${bands === 1 ? 'band' : 'bands'}`;
  }
  if (fine.fine_type === 'percent') return `${fine.value}% of what is open`;
  if (fine.fine_type === 'daily_percent') return `${fine.value}% of what is open, per day`;
  if (fine.fine_type === 'daily') return `${money(Number(fine.value))} per day`;
  return money(Number(fine.value));
}

/**
 * And what holds it, in words.
 *
 * An uncapped per-day rule is called out rather than merely left blank: it is
 * the one shape of fine that reaches four figures on its own, and "Uncapped"
 * beside "₹10 per day" reads as a setting rather than as the warning it is.
 */
export function describeFineCeiling(
  fine: Pick<FeeFineRow, 'fine_type' | 'max_amount'>,
  money: (amount: number) => string,
): string {
  if (fine.max_amount !== null && fine.max_amount !== undefined) {
    return `Capped at ${money(Number(fine.max_amount))}`;
  }
  return fine.fine_type === 'daily' || fine.fine_type === 'daily_percent'
    ? 'Uncapped — it never stops climbing'
    : 'Uncapped';
}

/**
 * Which fines reach one payable line.
 *
 * ── One line, one answer ───────────────────────────────────────────────────
 * A family that pays instalment 2 a fortnight late must be told ONE penalty.
 * The database refuses two rules claiming the same target, and this is the
 * other half of that rule: a targeted fine that reaches the line takes it
 * alone, and the head-mapped rules do not also pile on top.
 *
 * Specificity decides, most specific first:
 *
 *   1. a rule naming THIS instalment of THIS class
 *   2. a rule naming this class
 *   3. the head-mapped rules — 0055's behaviour, unchanged
 *
 * Only the last tier sums, and it sums because it always has: a school with a
 * blanket rule and a transport-specific one has deliberately written two, and
 * silently dropping one of them at this point would change bills that are
 * already being collected.
 *
 * ── The head list narrows every tier ───────────────────────────────────────
 * A rule that names heads (0180) charges only those heads, whatever else it is
 * mapped to. A rule that names none charges every head, which is what most
 * schools mean and what they should not have to enumerate. The filter runs
 * BEFORE specificity, so a rule that does not reach this head does not consume
 * the line and block the rule that does.
 *
 * ── Why a class with no targets falls through rather than being spared ─────
 * A school half-way through mapping a fine has classes with no row yet. Those
 * classes are not "exempted" — nobody has said anything about them — so they
 * get whatever the head-mapped rules say, which for most schools is nothing at
 * all because they have none.
 */
/**
 * What one class is charged by one rule, where it differs — 0494.
 *
 * ── Why this returns a ROW rather than a number ────────────────────────────
 * `lateFeeFor` reads five fields off a fine and the class may move two of them.
 * Returning a figure would mean reimplementing the other three here, and two
 * implementations of one money rule is the drift every comment in this module
 * warns about. So the override is folded INTO the row and the engine goes on
 * being the only thing that prices a delay.
 *
 * `null` means this class is not fined by this rule at all. Distinct from a
 * rate of zero, which a school could already write and which means something
 * else on a register: "we charge them nothing" and "this rule does not apply to
 * them" print differently and are both sentences a school says.
 *
 * A class with no row is the rule, untouched — the state every class is in
 * until somebody says otherwise, so a school that never opens the class table
 * is charged exactly what it was before this existed.
 */
export function classRateFor(
  fine: FeeFineRow,
  rates: FeeFineClassRateRow[],
  classId: string | null,
): FeeFineRow | null {
  if (!classId) return fine;

  const rate = rates.find((row) => row.fine_id === fine.id && row.class_id === classId);
  if (!rate) return fine;
  if (rate.is_exempt) return null;

  // Null inherits. Written out rather than `??`-chained onto a spread so the
  // two halves of "this class's figure, or the rule's" stay readable — and so
  // a null ceiling on the override cannot be mistaken for "uncapped here".
  return {
    ...fine,
    value: rate.value === null ? fine.value : rate.value,
    max_amount: rate.max_amount === null ? fine.max_amount : rate.max_amount,
  };
}

export function finesForLine(
  fines: FeeFineRow[],
  targets: FeeFineTargetRow[],
  line: { classId: string | null; feeTypeId: string; installmentId: string | null },
  heads: FeeFineHeadRow[] = [],
  /**
   * The class-wise overrides (0494).
   *
   * Applied HERE rather than by each caller, because this is the one door every
   * screen that prices a fine already comes through — the card, the dues
   * register and the counter all call it, and a caller that forgot to apply the
   * override would quote a family a figure their own fee card contradicts.
   *
   * Defaulted to none, so every call written before this existed behaves
   * exactly as it did.
   */
  rates: FeeFineClassRateRow[] = [],
): FeeFineRow[] {
  /**
   * Which rules this head is allowed to be charged by.
   *
   * A rule with no rows at all is not in the map, and "not in the map" is the
   * blanket rule — the same statement `fee_type_id is null` used to make.
   */
  const named = new Set(heads.map((row) => row.fine_id));
  const reachesHead = (fine: FeeFineRow) =>
    !named.has(fine.id) ||
    heads.some((row) => row.fine_id === fine.id && row.fee_type_id === line.feeTypeId);

  // A bounce fine is never in this answer. It is not charged by being late —
  // it is charged by a bank returning a cheque, is stamped on
  // `fee_bounce_charges` when that happens, and letting one through here would
  // add ₹500 to every overdue line in the school.
  //
  // The class-wise override is folded in as the map is built, so every tier
  // below hands back a row already carrying THIS class's figures. A class
  // spared by a rule (`classRateFor` returning null) drops out of the map
  // entirely and therefore out of every tier — which is what "we do not fine
  // LKG" has to mean, including on a blanket head-mapped rule where there is no
  // target row to remove.
  const live = new Map<string, FeeFineRow>();
  for (const fine of fines) {
    if (!fine.is_active || fine.archived_at) continue;
    if (fine.fine_kind === 'cheque_bounce') continue;
    if (!reachesHead(fine)) continue;

    const priced = classRateFor(fine, rates, line.classId);
    if (!priced) continue;
    live.set(fine.id, priced);
  }

  if (line.classId) {
    const mine = targets.filter((target) => target.class_id === line.classId);

    const exact = line.installmentId
      ? mine.filter((target) => target.installment_id === line.installmentId)
      : [];
    const onLine = exact.map((target) => live.get(target.fine_id)).filter(Boolean) as FeeFineRow[];
    if (onLine.length > 0) return onLine;

    const whole = mine
      .filter((target) => target.installment_id === null)
      .map((target) => live.get(target.fine_id))
      .filter(Boolean) as FeeFineRow[];
    if (whole.length > 0) return whole;
  }

  return [...live.values()].filter((fine) => fine.mapping_mode === 'fee_type');
}

/**
 * The date a late fee starts counting from, for one line.
 *
 * ── Why this is not simply the due date ────────────────────────────────────
 * It was, until 0181, and that is right for tuition and wrong for nearly
 * everything beside it. "Transport we don't chase until month end", "nothing on
 * the hostel head before the session starts" — real sentences a school says,
 * and a product that cannot express them makes the office write off the
 * difference at the counter every month.
 *
 * ── What it must never do ──────────────────────────────────────────────────
 * Move the due date. `due_end_date` is what the family was told, what the
 * challan printed, and what "overdue" means on every screen — and it stays
 * exactly that. Only the day the PENALTY starts moves, which is why the caller
 * hands the result to `lateFeeFor` and to nothing else.
 *
 * No rule means the instalment's own date, so a school that never opens the
 * setting behaves precisely as it did before the setting existed.
 */
export function fineStartsOn(
  dueOn: string | null,
  rule: FeeFineDueDateRow | null | undefined,
): string | null {
  if (!dueOn || !rule) return dueOn;

  if (rule.mode === 'fixed') return rule.fixed_date ?? dueOn;

  if (rule.mode === 'offset') {
    const moved = new Date(`${dueOn}T00:00:00Z`);
    moved.setUTCDate(moved.getUTCDate() + (rule.offset_days ?? 0));
    return moved.toISOString().slice(0, 10);
  }

  // `day_of_month`: the same day of whichever month the instalment fell due in.
  //
  // Clamped to the length of that month rather than allowed to roll over. A
  // school that says "the 31st" and means "month end" would otherwise be fined
  // from the 3rd of March on a February instalment — a date in the NEXT month,
  // which is the opposite of what they asked for and would silently spare the
  // very families the rule was written about.
  const wanted = rule.day_of_month ?? 1;
  const year = Number(dueOn.slice(0, 4));
  const month = Number(dueOn.slice(5, 7));
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(Math.max(1, wanted), lastDay);

  return `${dueOn.slice(0, 7)}-${String(day).padStart(2, '0')}`;
}

/** The overrides, keyed by the head each one belongs to. */
export function fineDatesByHead(
  rules: FeeFineDueDateRow[],
): Map<string, FeeFineDueDateRow> {
  return new Map(rules.map((rule) => [rule.fee_type_id, rule]));
}

/**
 * Hold one student's late fees to the school's ceiling.
 *
 * ── Why the trim is per line rather than a single total ────────────────────
 * The counter settles LINES. A cap applied only to the summed figure would
 * leave every line still showing its own uncapped penalty, the clerk would take
 * them one at a time, and the family would pay past the ceiling one instalment
 * at a time while the card claimed the cap was being honoured.
 *
 * Lines are trimmed in the order given — due date first, as every fee screen
 * lists them — so the ceiling is spent on the oldest debt. The alternative,
 * spreading it proportionally, produces penalties like ₹213.47 on a line and
 * nobody can explain where that came from.
 */
export function capStudentFines(lines: number[], cap: number): number[] {
  if (!(cap > 0)) return lines;

  let left = cap;
  return lines.map((amount) => {
    const given = Math.min(Math.max(0, amount), left);
    left = Math.round((left - given) * 100) / 100;
    return given;
  });
}
