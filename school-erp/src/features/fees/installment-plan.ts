import {
  addDays,
  addMonths,
  differenceInCalendarMonths,
  endOfMonth,
  format,
  isValid,
  parseISO,
  startOfMonth,
} from 'date-fns';

/**
 * The arithmetic behind the schedule editor: turning a year into instalments,
 * and reading a set of instalments back for gaps.
 *
 * Kept out of the form because neither job is about React. A twelve-line
 * monthly plan is forty-eight date pickers filled by hand, which is how a
 * school ends up with a schedule that skips February — and the review below is
 * what catches that one before it is priced against.
 *
 * Everything here works in ISO `yyyy-MM-dd` strings, which is what the date
 * inputs hold and what the table stores. No round trip through a display
 * format: that is where a date silently shifts by a day.
 */

export type PatternKey = 'monthly' | 'quarterly' | 'termly' | 'half_yearly' | 'annual';

export interface Pattern {
  key: PatternKey;
  label: string;
  /** Months one instalment covers. */
  months: number;
  /** What it makes, in the words the button needs. */
  note: string;
}

export const INSTALLMENT_PATTERNS: Pattern[] = [
  { key: 'monthly', label: 'Monthly', months: 1, note: 'One line a month' },
  { key: 'quarterly', label: 'Quarterly', months: 3, note: 'Four lines' },
  { key: 'termly', label: 'Termly', months: 4, note: 'Three lines' },
  { key: 'half_yearly', label: 'Half-yearly', months: 6, note: 'Two lines' },
  { key: 'annual', label: 'One shot', months: 12, note: 'A single line' },
];

export interface PlannedInstallment {
  seq: number;
  name: string;
  due_start_date: string;
  due_end_date: string;
  period_start_date: string;
  period_end_date: string;
}

const iso = (date: Date) => format(date, 'yyyy-MM-dd');

function nameFor(key: PatternKey, index: number, periodStart: Date): string {
  switch (key) {
    case 'monthly':
      return format(periodStart, 'MMMM');
    case 'quarterly':
      return `Quarter ${index + 1}`;
    case 'termly':
      return `Term ${index + 1}`;
    case 'half_yearly':
      // Guarded rather than indexed off a two-item list: a session running
      // fourteen months makes a third half, and `undefined` is not a name.
      return index === 0 ? 'First half' : index === 1 ? 'Second half' : `Part ${index + 1}`;
    case 'annual':
      return 'Full year';
  }
}

/**
 * Lay a pattern over an academic session.
 *
 * The period boundaries snap to whole months except at the two ends, which
 * take the session's own dates — a year starting on 12 April has a first
 * instalment starting on the 12th, not on the 1st of a month nobody is
 * enrolled in.
 *
 * The due window opens with the period and closes at the end of the period's
 * first month. That is the ordinary convention — a quarter's fee is collected
 * in the quarter's first month, not spread across all three — and it is a
 * starting point the editor expects to be adjusted, not a rule.
 *
 * Returns an empty array when the session has no dates, which is the caller's
 * signal to keep the buttons off the screen rather than invent a year.
 */
export function planInstallments(
  key: PatternKey,
  sessionStart: string | null,
  sessionEnd: string | null,
): PlannedInstallment[] {
  const pattern = INSTALLMENT_PATTERNS.find((entry) => entry.key === key);
  if (!pattern || !sessionStart || !sessionEnd) return [];

  const start = parseISO(sessionStart);
  const end = parseISO(sessionEnd);
  if (!isValid(start) || !isValid(end) || end < start) return [];

  const lines: PlannedInstallment[] = [];
  let cursor = start;

  // The cap is a guard against a mis-keyed session (a "year" running to 2036),
  // not a business rule — no school bills more often than monthly.
  while (cursor <= end && lines.length < 24) {
    const block = endOfMonth(addMonths(startOfMonth(cursor), pattern.months - 1));
    const periodEnd = block > end ? end : block;

    const dueClose = endOfMonth(cursor);
    const dueEnd = dueClose > periodEnd ? periodEnd : dueClose;

    lines.push({
      seq: lines.length + 1,
      name: nameFor(key, lines.length, cursor),
      due_start_date: iso(cursor),
      due_end_date: iso(dueEnd),
      period_start_date: iso(cursor),
      period_end_date: iso(periodEnd),
    });

    cursor = addDays(periodEnd, 1);
  }

  return lines;
}

export interface PlanLine {
  name: string;
  due_start_date: string;
  due_end_date: string;
  period_start_date: string;
  period_end_date: string;
}

/**
 * What is wrong with one line, said in a sentence rather than a rule name.
 *
 * Advisory, deliberately. A school that bills two heads in overlapping windows
 * is doing something unusual, not something impossible, so these are printed
 * beside the row and never block a save — the schema still refuses the things
 * that are genuinely incoherent, like an overdue date before its due date.
 */
export interface PlanIssue {
  index: number;
  message: string;
}

export function reviewInstallments(lines: PlanLine[]): PlanIssue[] {
  const issues: PlanIssue[] = [];

  lines.forEach((line, index) => {
    const previous = lines[index - 1];
    if (!previous) return;

    if (line.due_start_date && previous.due_start_date && line.due_start_date < previous.due_start_date) {
      issues.push({ index, message: 'It is due before the line above it.' });
      return;
    }

    if (!line.period_start_date || !previous.period_end_date) return;

    if (line.period_start_date <= previous.period_end_date) {
      issues.push({ index, message: 'Its period overlaps the line above.' });
      return;
    }

    const expected = iso(addDays(parseISO(previous.period_end_date), 1));
    if (line.period_start_date > expected) {
      issues.push({
        index,
        message: `Nothing covers ${formatSpan(expected, previousDay(line.period_start_date))}.`,
      });
    }
  });

  return issues;
}

function previousDay(value: string): string {
  return iso(addDays(parseISO(value), -1));
}

function formatSpan(from: string, to: string): string {
  const a = parseISO(from);
  const b = parseISO(to);
  if (!isValid(a) || !isValid(b)) return 'part of the year';
  return from === to ? format(a, 'd MMM') : `${format(a, 'd MMM')} – ${format(b, 'd MMM')}`;
}

/**
 * How far the plan reaches, against the year it belongs to.
 *
 * The one sentence the editor could not say before: twelve lines that stop in
 * January look exactly like twelve lines that cover the year, and the
 * difference is two months nobody is billed for.
 */
export function describeCoverage(
  lines: PlanLine[],
  sessionStart: string | null,
  sessionEnd: string | null,
): { text: string; tone: 'default' | 'warning' } | null {
  const { span, fills } = summarisePlan(lines, sessionStart, sessionEnd);
  if (!span) return null;

  const reach = `${formatDay(span.first)} – ${formatDay(span.last)}`;

  // The same condition `summarisePlan` returns `fills: null` for, spelt out
  // rather than read back off it: written as `fills === null` the compiler
  // still has both dates as nullable four lines down, and the cast that
  // silences it is a cast that would survive the condition being changed.
  if (!sessionStart || !sessionEnd) return { text: `Covers ${reach}.`, tone: 'default' };
  if (fills) return { text: `Covers ${reach} — the whole year.`, tone: 'default' };

  // `fills` is false, so at least one of these is true and the ternary below
  // cannot fall through to a sentence that contradicts the tone.
  const late = span.first > sessionStart;
  const short = span.last < sessionEnd;

  const text =
    late && short
      ? `Covers ${reach}, but the year runs ${formatDay(sessionStart)} – ${formatDay(sessionEnd)}. Both ends are unbilled.`
      : late
        ? `Covers ${reach}. The year opens on ${formatDay(sessionStart)} — nothing is billed before that.`
        : `Covers ${reach}. The year runs to ${formatDay(sessionEnd)} — nothing is billed after that.`;

  return { text, tone: 'warning' };
}

export interface PlanSummary {
  /** The two ends of what the lines actually cover, or null on an empty plan. */
  span: { first: string; last: string } | null;
  /** Whole calendar months between those ends, inclusive. Nought without a span. */
  months: number;
  /**
   * Does the plan reach both ends of the session?
   *
   * `null` when there is no session span to measure against — which is not the
   * same answer as `false`, and a band that painted the two alike would report
   * an unset academic year as a hole in the plan.
   */
  fills: boolean | null;
}

/**
 * The plan reduced to the three readings a header band can hold.
 *
 * Split out of `describeCoverage`, which answers the same question in a
 * sentence. A figure set in lining numerals beside three others cannot be a
 * sentence, and the sentence cannot be shortened to a figure without losing the
 * part that matters — which end is unbilled. Both callers want the same
 * arithmetic, so it is derived once here and worded twice above.
 */
export function summarisePlan(
  lines: PlanLine[],
  sessionStart: string | null,
  sessionEnd: string | null,
): PlanSummary {
  const starts = lines.map((line) => line.period_start_date || line.due_start_date).filter(Boolean);
  const ends = lines.map((line) => line.period_end_date || line.due_end_date).filter(Boolean);
  if (starts.length === 0 || ends.length === 0) return { span: null, months: 0, fills: null };

  const first = starts.reduce((a, b) => (a < b ? a : b));
  const last = ends.reduce((a, b) => (a > b ? a : b));

  const from = parseISO(first);
  const to = parseISO(last);
  const months =
    isValid(from) && isValid(to) ? Math.max(1, differenceInCalendarMonths(to, from) + 1) : 0;

  return {
    span: { first, last },
    months,
    fills: sessionStart && sessionEnd ? first <= sessionStart && last >= sessionEnd : null,
  };
}

function formatDay(value: string): string {
  const date = parseISO(value);
  return isValid(date) ? format(date, 'd MMM yyyy') : value;
}
