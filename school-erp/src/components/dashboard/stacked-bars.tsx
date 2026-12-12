import type { CSSProperties } from 'react';

import { cn } from '@/lib/utils';
import { CATEGORICAL, OTHER_SLOT, vizColor, type VizSlot } from './palette';

/**
 * Grouped columns, each stacked by series, against a labelled axis.
 *
 * ── Why CSS and not SVG ────────────────────────────────────────────────────
 * `TrendArea` has to measure itself because a scaled SVG shrinks its axis text
 * with the plot. Columns have no such problem: laid out as flex children with
 * percentage heights they are responsive for free, the labels are real DOM text
 * at a real font size whatever the panel width, and the whole thing stays a
 * server component. Reach for SVG when a mark is a curve; not when it is a
 * rectangle.
 *
 * ── One axis, and it starts at zero ────────────────────────────────────────
 * The scale is a nice ceiling above the tallest *stack*, not the tallest
 * segment, and the baseline is always zero. A truncated column axis multiplies
 * differences by whatever the truncation happened to be, which is the oldest
 * chart lie there is.
 *
 * ── Stacked, so the total is readable ──────────────────────────────────────
 * Segments sit on each other because the question is "how much went out in
 * March, and through what" — the total is the primary reading and the split is
 * the qualification. Series that are meant to be compared against each other
 * rather than summed belong side by side, which is what `BarList` is for.
 */

export interface StackedGroup {
  /** The x-axis label — a month, a week, a class. */
  label: string;
  segments: { name: string; value: number }[];
}

interface StackedBarsProps {
  groups: StackedGroup[];
  /** Series order, which fixes the colour assignment across every group. */
  series: string[];
  /**
   * Colours for the series, where the categorical set is the wrong answer.
   *
   * The default is `CATEGORICAL` in `series` order, which is right for series
   * that are merely different — payment modes, message channels. It is wrong
   * for a series that is ORDERED: colouring the four admission stages with four
   * unrelated hues throws away the one thing the reader needs, that Evaluation
   * comes after Application. Pass `ordinalRamp(series.length)` there and the
   * stack reads light-to-dark in pipeline order.
   *
   * One slot per series, in the same order. Anything short falls back to the
   * categorical slot for that position, so a partial array cannot silently
   * paint two series the same colour.
   */
  slots?: readonly VizSlot[];
  /** How a series is written in the legend. Keys are `series` entries. */
  labels?: Record<string, string>;
  format: (value: number) => string;
  /** What is being counted, for the legend and the accessible summary. */
  measure: string;
  /** Plot height in pixels, excluding the axis labels and legend. */
  height?: number;
  className?: string;
}

/** A round number at or above `value`, for an axis that reads in whole steps. */
function niceCeiling(value: number): number {
  if (value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const normalised = value / magnitude;
  const step = normalised <= 1 ? 1 : normalised <= 2 ? 2 : normalised <= 5 ? 5 : 10;
  return step * magnitude;
}

export function StackedBars({
  groups,
  series,
  slots,
  labels,
  format,
  measure,
  height = 180,
  className,
}: StackedBarsProps) {
  const slotOf = (name: string): VizSlot => {
    const index = series.indexOf(name);
    if (index < 0) return OTHER_SLOT;
    return slots?.[index] ?? (index < CATEGORICAL.length ? CATEGORICAL[index] : OTHER_SLOT);
  };

  /** The series as a reader sees it written. Falls back to the key itself. */
  const nameOf = (name: string): string => labels?.[name] ?? name;

  const totals = groups.map((group) =>
    group.segments.reduce((sum, segment) => sum + Math.max(0, segment.value), 0),
  );
  const max = niceCeiling(Math.max(0, ...totals));

  /*
   * Gridlines on WHOLE steps of the scale.
   *
   * They were fixed thirds — 1, 2/3, 1/3, 0 — which is fine for a scale of
   * rupees and wrong for a scale of people: a ceiling of 10 gave an axis
   * reading "10 / 6.667 / 3.333 / 0", and there is no such thing as 6.667
   * applicants. The divisions are chosen from the ceiling instead, so every
   * tick lands on a value the data could actually take.
   *
   * Four divisions preferred, then three, then two; one is the fallback for a
   * ceiling divisible by none of them, which draws a baseline and a top and is
   * honest about having nothing to put between them. The ceiling itself is
   * unchanged — still a nice number at or above the tallest stack, still
   * anchored at zero.
   */
  const divisions = [4, 3, 2].find((d) => Number.isInteger(max / d)) ?? 1;
  const gridlines = Array.from(
    { length: divisions + 1 },
    (_, i) => (divisions - i) / divisions,
  );

  if (groups.length === 0) return null;

  return (
    <figure className={cn('space-y-3', className)}>
      <figcaption className="sr-only">
        {measure} by {series.map(nameOf).join(', ')}
      </figcaption>

      <div className="flex gap-2">
        {/* The axis, as its own column so the plot's flex children are only bars. */}
        <div
          className="flex w-10 shrink-0 flex-col justify-between text-right text-[0.6875rem] text-muted-foreground tabular-nums"
          style={{ height }}
          aria-hidden
        >
          {gridlines.map((fraction) => (
            <span key={fraction} className="-translate-y-1/2 first:translate-y-0 last:-translate-y-full">
              {format(max * fraction)}
            </span>
          ))}
        </div>

        <div className="relative min-w-0 flex-1">
          <div className="absolute inset-0 flex flex-col justify-between" aria-hidden>
            {gridlines.map((fraction) => (
              <div
                key={fraction}
                className={cn(
                  'h-px w-full',
                  fraction === 0 ? 'bg-[var(--input)]' : 'bg-border/60',
                )}
              />
            ))}
          </div>

          <div className="relative flex items-end justify-around gap-1" style={{ height }}>
            {groups.map((group) => {
              const total = group.segments.reduce(
                (sum, segment) => sum + Math.max(0, segment.value),
                0,
              );
              return (
                <div
                  key={group.label}
                  className="flex h-full min-w-0 flex-1 flex-col justify-end rounded-t-md hover:bg-muted/50"
                  /* The whole stack in the tooltip, series by series — the
                     relief the light palette's contrast warning obliges, since
                     three of its hues sit under 3:1 on a near-white ground and
                     no figure may be reachable by matching a swatch alone. */
                  title={`${group.label} — ${format(total)} ${measure.toLowerCase()}\n${group.segments
                    .filter((segment) => segment.value > 0)
                    .map((segment) => `${nameOf(segment.name)}: ${format(segment.value)}`)
                    .join('\n')}`}
                >
                  <div
                    className="mx-auto flex w-full max-w-9 flex-col-reverse overflow-hidden rounded-t-md"
                    style={{ height: `${max === 0 ? 0 : (total / max) * 100}%` }}
                  >
                    {group.segments
                      .filter((segment) => segment.value > 0)
                      .map((segment) => (
                        <div
                          key={segment.name}
                          /* The 2px separator is the well's own colour, so
                             touching segments read as two marks rather than one
                             with a line drawn on it. */
                          className="dashboard-bar w-full border-b-2 border-[var(--glass-well)] first:border-b-0"
                          style={{
                            height: `${total === 0 ? 0 : (segment.value / total) * 100}%`,
                            '--bar-color': vizColor(slotOf(segment.name)),
                            '--bar-direction': '0deg',
                          } as CSSProperties}
                        />
                      ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="flex gap-2">
        <div className="w-10 shrink-0" aria-hidden />
        <div className="flex min-w-0 flex-1 justify-around gap-1">
          {groups.map((group) => (
            <span
              key={group.label}
              className="min-w-0 flex-1 truncate text-center text-[0.6875rem] text-muted-foreground"
            >
              {group.label}
            </span>
          ))}
        </div>
      </div>

      <ul className="flex flex-wrap gap-x-3 gap-y-1">
        {series.map((name) => (
          <li key={name} className="flex items-center gap-1.5 text-xs">
            <span
              className="size-2 shrink-0 rounded-[2px]"
              style={{ background: vizColor(slotOf(name)) }}
              aria-hidden
            />
            <span className="text-muted-foreground">{nameOf(name)}</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}
