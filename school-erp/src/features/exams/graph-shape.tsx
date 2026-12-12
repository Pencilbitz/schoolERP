import { CATEGORICAL, vizColor, type VizSlot } from '@/components/dashboard/palette';
import {
  AlignLeft,
  ChartLine,
  ChartNoAxesColumn,
  type LucideIcon,
} from '@/components/icons';
import type { GradingTone } from '@/features/exams/grading-ui';
import { GRADING_TONES } from '@/features/exams/grading-ui';
import {
  EXAM_GRAPH_LEVEL_LABELS,
  EXAM_GRAPH_MEASURE_LABELS,
  EXAM_GRAPH_SERIES_LABELS,
  EXAM_GRAPH_X_BASIS_LABELS,
} from '@/features/exams/graph-schema';
import { cn } from '@/lib/utils';
import type {
  ExamGraphChartType,
  ExamGraphConfigRow,
  ExamGraphSeries,
} from '@/types/database';

/**
 * What a graph definition looks like before it is drawn — 0349.
 *
 * The list, the builder and the drawn page all have to say "this is a line
 * graph of the child against the class average" and they were each saying it
 * their own way: an icon here, a sentence there, a run of colours nowhere. One
 * file so the three agree, and so the colour a series wears in the legend on
 * the list is the colour it is drawn in on the page.
 *
 * ── Why the thumbnail carries no figures ──────────────────────────────────
 * `GraphShape` is a SCHEMATIC: fixed heights, no marks read, no class implied.
 * A definition is drawn FOR a class-section, and the list does not know which
 * one is meant — a gallery of live charts there would be twelve pictures
 * nobody asked for. What the thumbnail does say is true of the definition
 * itself and is exactly what somebody scanning the list wants: the SHAPE it
 * draws in, and how many lines are in it, in the colours they will wear.
 */

/**
 * The slot a series owns for the life of the feature.
 *
 * Fixed by NAME, never assigned by position in a list: a graph that drops the
 * highest and lowest must not repaint the two that remain, or a head comparing
 * two classes side by side reads the colours before the legend and reads them
 * wrong.
 */
export const GRAPH_SERIES_SLOT: Record<ExamGraphSeries, VizSlot> = {
  student: CATEGORICAL[0],
  average: CATEGORICAL[1],
  highest: CATEGORICAL[2],
  lowest: CATEGORICAL[3],
};

export const GRAPH_CHART_ICON: Record<ExamGraphChartType, LucideIcon> = {
  column: ChartNoAxesColumn,
  line: ChartLine,
  bar: AlignLeft,
};

/**
 * How tall the drawn graph is — a view option in the address bar.
 *
 * It lives HERE and not beside the toggle that sets it, because that toggle is
 * in a `'use client'` module: a const exported from one of those is a reference
 * proxy when a server component reads it, so `GRAPH_SIZES.some(…)` on the page
 * throws "is not a function" and the screen renders as the error boundary.
 */
export const GRAPH_SIZES = [
  { value: 'compact', label: 'Compact' },
  { value: 'standard', label: 'Standard' },
  { value: 'tall', label: 'Tall' },
] as const;

export type GraphSize = (typeof GRAPH_SIZES)[number]['value'];

export const GRAPH_SIZE_HEIGHT: Record<GraphSize, number> = {
  compact: 210,
  standard: 300,
  tall: 420,
};

/** One tone per shape, so a column graph is the same colour on every screen. */
export const GRAPH_CHART_TONE: Record<ExamGraphChartType, GradingTone> = {
  column: 'sky',
  line: 'violet',
  bar: 'emerald',
};

/**
 * Held still so the thumbnail never looks like data that changed, and written
 * out per series rather than derived from one row of numbers: two lines off
 * the same pattern sit on top of each other, which says "these two agree"
 * about a definition that has not been drawn for anybody.
 */
const PATTERN: number[][] = [
  [0.30, 0.62, 0.44, 0.82, 0.66],
  [0.58, 0.40, 0.70, 0.50, 0.86],
  [0.16, 0.30, 0.24, 0.44, 0.34],
  [0.74, 0.86, 0.60, 0.68, 0.52],
];

const at = (index: number, position: number) =>
  PATTERN[index % PATTERN.length]![position % PATTERN[0]!.length]!;

/** The shape a definition draws in, at thumbnail size. Decorative, never read. */
export function GraphShape({
  chart,
  series,
  className,
}: {
  chart: ExamGraphChartType;
  series: ExamGraphSeries[];
  className?: string;
}) {
  const lines = series.length > 0 ? series.slice(0, 4) : (['average'] as ExamGraphSeries[]);

  if (chart === 'bar') {
    /*
      Rows are dropped rather than squeezed once there are four lines: the
      thumbnail is drawn at 40px inside the builder's tiles, and three rows of
      four bars is 84px of ink in it — which does not clip quietly, it prints
      over the tile's own label.
    */
    const rows = lines.length >= 3 ? [0, 1] : [0, 1, 2];
    return (
      <div
        className={cn('flex flex-col justify-center gap-1 overflow-hidden', className)}
        aria-hidden
      >
        {rows.map((row) => (
          <div key={row} className="flex flex-col gap-[2px]">
            {lines.map((name, index) => (
              <span
                key={name}
                className="h-[3px] rounded-full"
                style={{
                  width: `${Math.max(12, at(index, row) * 100)}%`,
                  background: vizColor(GRAPH_SERIES_SLOT[name]),
                }}
              />
            ))}
          </div>
        ))}
      </div>
    );
  }

  if (chart === 'line') {
    const positions = [0, 1, 2, 3, 4];
    return (
      <div className={cn('relative', className)} aria-hidden>
        <svg
          className="h-full w-full"
          viewBox="0 0 100 40"
          preserveAspectRatio="none"
          role="presentation"
        >
          {lines.map((name, index) => (
            <polyline
              key={name}
              points={positions
                .map(
                  (position) =>
                    `${(position / (positions.length - 1)) * 100},${38 - at(index, position) * 36}`,
                )
                .join(' ')}
              fill="none"
              stroke={vizColor(GRAPH_SERIES_SLOT[name])}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </svg>
      </div>
    );
  }

  return (
    <div className={cn('flex items-end justify-between gap-2', className)} aria-hidden>
      {[0, 1, 2, 3].map((position) => (
        <div key={position} className="flex h-full flex-1 items-end justify-center gap-[2px]">
          {lines.map((name, index) => (
            <span
              key={name}
              className="w-full max-w-2 rounded-t-[2px]"
              style={{
                height: `${Math.max(14, at(index, position) * 100)}%`,
                background: vizColor(GRAPH_SERIES_SLOT[name]),
              }}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

/** The lines a definition draws, in their own colours. */
export function SeriesKey({
  series,
  chart,
  studentName,
  className,
}: {
  series: ExamGraphSeries[];
  /** A line graph gets a dash rather than a square — the mark it actually wears. */
  chart?: ExamGraphChartType;
  studentName?: string | null;
  className?: string;
}) {
  return (
    <ul className={cn('flex flex-wrap items-center gap-x-3 gap-y-1', className)}>
      {series.map((name) => (
        <li key={name} className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span
            className={cn(
              'shrink-0',
              chart === 'line' ? 'h-[3px] w-3.5 rounded-full' : 'size-2.5 rounded-[3px]',
            )}
            style={{ background: vizColor(GRAPH_SERIES_SLOT[name]) }}
            aria-hidden
          />
          {name === 'student' && studentName ? studentName : EXAM_GRAPH_SERIES_LABELS[name]}
        </li>
      ))}
    </ul>
  );
}

/** A fact about the definition, as a pill. */
export function GraphChip({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: GradingTone;
}) {
  return (
    <span
      className={cn(
        'inline-flex min-w-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium',
        tone ? GRADING_TONES[tone].chip : 'bg-muted text-muted-foreground',
      )}
      title={`${label}: ${value}`}
    >
      <span className="opacity-70">{label}</span>
      <span className="truncate">{value}</span>
    </span>
  );
}

/**
 * The whole definition in four pills — span, axis, measure, extras.
 *
 * The same four on the list and on the drawn page, in the same order, because
 * the question they answer ("is this the graph I meant?") is asked in both
 * places and an answer that is worded differently has to be re-read.
 */
export function GraphFacts({
  config,
  className,
}: {
  config: Pick<
    ExamGraphConfigRow,
    'level' | 'x_basis' | 'y_measure' | 'include_total' | 'subject_types'
  >;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-wrap items-center gap-1.5', className)}>
      <GraphChip label="Over" value={EXAM_GRAPH_LEVEL_LABELS[config.level]} tone="sky" />
      <GraphChip label="Bottom" value={EXAM_GRAPH_X_BASIS_LABELS[config.x_basis]} tone="emerald" />
      <GraphChip label="Side" value={EXAM_GRAPH_MEASURE_LABELS[config.y_measure]} tone="amber" />
      {config.x_basis === 'subjects' && (
        <GraphChip
          label="Subjects"
          value={`${config.subject_types.length} kind${config.subject_types.length === 1 ? '' : 's'}`}
        />
      )}
      {config.include_total && <GraphChip label="Plus" value="Year total" />}
    </div>
  );
}

/** The definition as one sentence, for a card's second line and the page head. */
export function graphSentence(
  config: Pick<ExamGraphConfigRow, 'level' | 'x_basis' | 'y_measure'>,
): string {
  return `${EXAM_GRAPH_X_BASIS_LABELS[config.x_basis]} along the bottom, ${EXAM_GRAPH_MEASURE_LABELS[
    config.y_measure
  ].toLowerCase()} up the side, over ${EXAM_GRAPH_LEVEL_LABELS[config.level].toLowerCase()}.`;
}
