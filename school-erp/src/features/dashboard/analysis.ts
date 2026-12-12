import type { DashPoint, DashSlice } from '@/types/database';
import { formatDays } from '@/features/attendance/status-types';

/**
 * What the dashboard's figures MEAN, kept apart from how they are drawn.
 *
 * The overview page had every number a head could want and no verdict on any of
 * them. A reader was handed twelve months of collection and left to work out on
 * their own whether the last three were good, which is the arithmetic a
 * dashboard exists to have already done. Everything here is that arithmetic —
 * comparison windows, rankings, and the sentences that come off them.
 *
 * Nothing in this file queries. It takes the payloads `loadSchoolOverview`
 * already fetched and derives, so a panel can be added or an insight reworded
 * without costing the landing page another round trip.
 *
 * ── The one rule ────────────────────────────────────────────────────────────
 * Every function here returns null, or an empty list, rather than a figure it
 * cannot stand behind. A dashboard that fills a gap with a plausible number is
 * worse than one with a gap in it: the gap gets investigated and the plausible
 * number gets believed.
 */

/* -------------------------------------------------------------------------- */
/* Periods                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * The comparison windows the command bar offers.
 *
 * Months, not days, and that is forced rather than chosen: every monthly series
 * on this page comes from `*_dashboard()`, which buckets the last twelve
 * calendar months and takes no date range. A day picker here would be a control
 * that changes nothing, which is the worst kind of control.
 */
export const TREND_WINDOWS = [3, 6, 12] as const;
export type TrendWindow = (typeof TREND_WINDOWS)[number];
export const DEFAULT_WINDOW: TrendWindow = 6;

export const WINDOW_LABELS: Record<TrendWindow, string> = {
  3: 'Last 3 months',
  6: 'Last 6 months',
  12: 'Last 12 months',
};

/** Reads `?period=` without trusting it. Anything else is the default. */
export function parseWindow(raw: string | string[] | undefined): TrendWindow {
  const value = Number(Array.isArray(raw) ? raw[0] : raw);
  return (TREND_WINDOWS as readonly number[]).includes(value)
    ? (value as TrendWindow)
    : DEFAULT_WINDOW;
}

export interface PeriodComparison {
  /** The window being reported on, oldest first. Never includes the open month. */
  current: DashPoint[];
  /**
   * The run of equal length immediately before it. Empty when the series is not
   * long enough to hold two — see `change`.
   */
  previous: DashPoint[];
  currentTotal: number;
  previousTotal: number;
  /**
   * Percent change between the two totals, or null when there is nothing
   * honest to compare against.
   */
  change: number | null;
  /** The month still filling up. Reported beside the comparison, never inside it. */
  open: DashPoint | null;
}

/**
 * A window of a monthly series against the window before it.
 *
 * ── Why the open month is cut off first ─────────────────────────────────────
 * `*_dashboard()` ends its series at the current month, which on the 2nd is two
 * days of takings. Left in a total it drags every comparison down and reports a
 * school that has collapsed overnight, every month, for the first three weeks.
 * So the comparison runs on closed months and the open one is handed back
 * separately for the caller to state as what it is.
 *
 * ── And why an unequal previous window is refused ───────────────────────────
 * A six-month window against the three months that happen to precede it is a
 * bigger number beside a smaller one and nothing else. When the series cannot
 * furnish two equal runs, `previous` comes back empty and `change` null: the
 * card then draws one series and says it has nothing to compare with, which is
 * true, rather than a delta that is not.
 */
export function comparePeriods(points: DashPoint[], window: number): PeriodComparison {
  const open = points.at(-1) ?? null;
  const closed = points.slice(0, -1);

  const current = closed.slice(-window);
  const previous = closed.slice(-(window * 2), -window);

  const sum = (rows: DashPoint[]) => rows.reduce((total, row) => total + row.value, 0);
  const currentTotal = sum(current);
  const previousTotal = sum(previous);

  const comparable = previous.length === current.length && current.length > 0;

  return {
    current,
    previous: comparable ? previous : [],
    currentTotal,
    previousTotal: comparable ? previousTotal : 0,
    change: comparable && previousTotal > 0
      ? ((currentTotal - previousTotal) / previousTotal) * 100
      : null,
    open,
  };
}

/**
 * The mean of the last `n` points against the mean of the `n` before, in the
 * points' own unit.
 *
 * For a RATE rather than a total — a present rate is already a percentage, so
 * the change between two of them is a difference in percentage POINTS and not a
 * percentage change. Summing them would be meaningless and dividing them would
 * report "attendance rose 2%" for a move from 90 to 92, which is a move of two
 * points and 2.2%. The two are different sentences and only one of them is true.
 */
export function compareAverages(
  points: DashPoint[],
  n: number,
): { current: number; previous: number; pointsChange: number } | null {
  if (points.length < n * 2) return null;
  const mean = (rows: DashPoint[]) =>
    rows.reduce((total, row) => total + row.value, 0) / rows.length;

  const current = mean(points.slice(-n));
  const previous = mean(points.slice(-(n * 2), -n));
  return { current, previous, pointsChange: current - previous };
}

/* -------------------------------------------------------------------------- */
/* Rankings                                                                    */
/* -------------------------------------------------------------------------- */

export interface RankRow {
  label: string;
  value: number;
  hint?: string;
  href?: string;
}

export interface Ranking {
  /** What is being ranked, in the reader's words. */
  measure: string;
  top: RankRow[];
  bottom: RankRow[];
  /** The line the two ends are being judged against. */
  average: number | null;
}

/**
 * The fewest rows a top/bottom split can be drawn from.
 *
 * With four classes, "the top three and the bottom three" overlap and the same
 * class appears in both halves labelled both best and worst. Six is the point
 * at which two ends of three are actually two ends.
 */
const RANK_FLOOR = 6;
const RANK_SIZE = 3;

/**
 * Splits a scored list into its best and its worst.
 *
 * `higherIsBetter` is not decoration: a class at the top of "collection
 * outstanding" is the one in trouble, and a ranking component that assumes
 * bigger is better would decorate it green.
 */
export function rank(
  measure: string,
  rows: RankRow[],
  { higherIsBetter = true, average = null }: { higherIsBetter?: boolean; average?: number | null } = {},
): Ranking | null {
  if (rows.length < RANK_FLOOR) return null;

  const sorted = [...rows].sort((a, b) =>
    higherIsBetter ? b.value - a.value : a.value - b.value,
  );

  return {
    measure,
    top: sorted.slice(0, RANK_SIZE),
    bottom: sorted.slice(-RANK_SIZE).reverse(),
    average,
  };
}

/**
 * Today's register turned into a present rate per section.
 *
 * The RPC hands over `value` (rows marked in that section) and `absent`. The
 * rate is the complement, and it is computed here rather than in SQL for the
 * same reason `presentRate` exists: a section with nothing marked has no
 * denominator, and a zero would rank it bottom of the school for a register
 * nobody has filled in yet.
 */
export function rankSectionsPresent(
  sections: (DashSlice & { absent: number; present_days?: number; counted?: number })[],
  schoolRate: number | null,
): Ranking | null {
  const rows = sections
    .filter((section) => section.value > 0)
    .map((section) =>
      /*
       * The section's own present days over its own non-holiday marks (0630)
       * — the same arithmetic as the school rate it is ranked against, so a
       * half day counts half and leave is not counted as in the room. The
       * older "not absent" share is kept for a database without 0630.
       */
      section.present_days !== undefined && section.counted !== undefined && section.counted > 0
        ? {
            label: section.name,
            value: (Number(section.present_days) / section.counted) * 100,
            hint: `${formatDays(Number(section.present_days))} of ${section.counted} present`,
            href: '/attendance/reports/absentees',
          }
        : {
            label: section.name,
            value: ((section.value - section.absent) / section.value) * 100,
            hint: `${section.value - section.absent} of ${section.value} marked in`,
            href: '/attendance/reports/absentees',
          },
    );

  return rank('Present rate today', rows, { average: schoolRate });
}

/* -------------------------------------------------------------------------- */
/* Insights                                                                    */
/* -------------------------------------------------------------------------- */

export type InsightTone = 'good' | 'warning' | 'critical' | 'neutral';

export interface Insight {
  id: string;
  tone: InsightTone;
  /** One sentence, with its own figures in it. Never "see the chart". */
  text: string;
  href?: string;
}

/** Worst first, because the panel is read from the top and then abandoned. */
const TONE_ORDER: Record<InsightTone, number> = {
  critical: 0,
  warning: 1,
  good: 2,
  neutral: 3,
};

/**
 * How many findings the panel will carry.
 *
 * A list of fifteen observations is a report, and nobody reads a report off a
 * landing page. Six is about what fits beside the action list without either
 * scrolling, and the sort above guarantees the six that survive are the six
 * worth having.
 */
export const INSIGHT_LIMIT = 6;

export function sortInsights(insights: (Insight | false | null | undefined)[]): Insight[] {
  return insights
    .filter((insight): insight is Insight => Boolean(insight))
    .sort((a, b) => TONE_ORDER[a.tone] - TONE_ORDER[b.tone])
    .slice(0, INSIGHT_LIMIT);
}

/** `1.4 points` / `1 point` — the unit a rate moves in. */
export function points(value: number): string {
  const magnitude = Math.abs(value);
  const figure = magnitude < 10 ? magnitude.toFixed(1) : magnitude.toFixed(0);
  return `${figure} ${figure === '1.0' || figure === '1' ? 'point' : 'points'}`;
}

/** `12.8%`, signed by its own word rather than by a colour. */
export function percent(value: number, decimals = 1): string {
  return `${Math.abs(value).toFixed(Math.abs(value) < 10 ? decimals : 0)}%`;
}

/** The largest slice of a split, as a share of the whole. Null when empty. */
export function dominant(slices: DashSlice[]): { name: string; share: number } | null {
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  if (total <= 0 || slices.length === 0) return null;
  const largest = slices.reduce((best, slice) => (slice.value > best.value ? slice : best));
  return { name: largest.name, share: (largest.value / total) * 100 };
}
