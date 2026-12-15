'use client';

import { useState } from 'react';

import { cn } from '@/lib/utils';
import { CATEGORICAL, SINGLE_SERIES, vizColor, type VizSlot } from './palette';
import { formatValue, type ValueFormat } from './value-format';

export interface TrendPoint {
  /** The x label — a month, a day, a class. Shown on the axis and in the tooltip. */
  label: string;
  value: number;
}

interface TrendAreaProps {
  data: TrendPoint[];
  /**
   * How a value reads. A NAME rather than a function — this is a client
   * component and a formatter cannot cross that boundary. See
   * `value-format.ts`.
   */
  format: ValueFormat;
  /** What is plotted. Stands in for a legend — one series needs no legend box. */
  measure: string;
  slot?: VizSlot;
  height?: number;
  className?: string;
}

/**
 * One series over time, drawn so it can be read without working anything out:
 *
 *   1. a headline: the latest figure, and how it moved from the one before;
 *   2. a column per period, the latest in gold, with its value written on it;
 *   3. a sentence, not an empty plot, when there is nothing but zero.
 *
 * Columns start at zero, so their heights compare honestly.
 */
export function TrendArea({
  data,
  format,
  measure,
  slot = SINGLE_SERIES,
  height = 200,
  className,
}: TrendAreaProps) {
  const show = (value: number) => formatValue(value, format);
  const [active, setActive] = useState<number | null>(null);

  if (data.length === 0) return null;

  const last = data.length - 1;

  if (data.every((point) => point.value === 0)) {
    return (
      <div
        className={cn(
          'flex flex-col items-center justify-center rounded-lg border border-dashed border-border px-4 text-center',
          className,
        )}
        style={{ minHeight: height }}
      >
        <p className="text-sm font-semibold">Nothing to show yet</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {measure}: {show(0)} from {data[0].label} to {data[last].label}.
        </p>
      </div>
    );
  }

  const isPercent = format.startsWith('percent');
  const max = isPercent ? 100 : niceCeiling(Math.max(...data.map((d) => d.value)));
  const shown = active ?? last;
  const current = data[shown];
  const previous = shown > 0 ? data[shown - 1] : null;
  const change = previous ? current.value - previous.value : null;

  // Past a dozen columns there is no room to write on each one.
  const labelled = data.length <= 12;
  const labelEvery = labelled ? 1 : Math.ceil(data.length / 6);

  return (
    <div className={cn('space-y-3', className)}>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1" aria-live="polite">
        <span className="text-2xl leading-none font-semibold tracking-tight tabular-nums">
          {show(current.value)}
        </span>
        <span className="text-sm text-muted-foreground">{current.label}</span>
        {previous && change !== null && (
          <span
            className={cn(
              'ml-auto rounded-full px-2 py-0.5 text-xs font-medium',
              change > 0 && 'bg-success-subtle text-success-strong',
              change < 0 && 'bg-destructive-subtle text-destructive',
              change === 0 && 'bg-muted text-muted-foreground',
            )}
          >
            {change === 0
              ? `Same as ${previous.label}`
              : `${change > 0 ? '▲ Up' : '▼ Down'} ${show(Math.abs(change))} from ${previous.label}`}
          </span>
        )}
      </div>

      <div>
        <ul
          className="flex items-stretch gap-1 border-b border-input"
          style={{ height }}
          aria-label={`${measure} by period`}
          onMouseLeave={() => setActive(null)}
        >
          {data.map((point, index) => (
            <li
              key={point.label + index}
              tabIndex={0}
              aria-label={`${point.label}: ${show(point.value)}`}
              onMouseEnter={() => setActive(index)}
              onFocus={() => setActive(index)}
              onBlur={() => setActive(null)}
              className="flex min-w-0 flex-1 flex-col items-center justify-end rounded-t-md outline-none hover:bg-accent/50 focus-visible:bg-accent"
            >
              {labelled && (
                <span className="mb-1 max-w-full truncate text-xs font-medium tabular-nums">
                  {compact(point.value)}
                  {isPercent && '%'}
                </span>
              )}
              <span
                aria-hidden
                className="w-full max-w-10 rounded-t-sm"
                style={{
                  // Leaves room above the tallest column for its own figure.
                  height: `${max === 0 ? 0 : (point.value / max) * (labelled ? 85 : 100)}%`,
                  background: vizColor(index === shown ? CATEGORICAL[1] : slot),
                }}
              />
            </li>
          ))}
        </ul>
        <div className="mt-1.5 flex gap-1" aria-hidden>
          {data.map((point, index) => (
            <span
              key={point.label + index}
              className="min-w-0 flex-1 text-center text-xs whitespace-nowrap text-muted-foreground"
            >
              {(last - index) % labelEvery === 0 ? point.label : ''}
            </span>
          ))}
        </div>
      </div>

      {/* The table view. Not a fallback — it is the relief the light palette's
          contrast warning requires, and the thing somebody copying figures into
          a report actually wants. */}
      <details className="group">
        <summary className="w-fit cursor-pointer text-xs text-muted-foreground transition-colors hover:text-primary-strong">
          <span className="group-open:hidden">Show the figures</span>
          <span className="hidden group-open:inline">Hide the figures</span>
        </summary>
        <div className="mt-2 max-h-44 overflow-y-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">{measure} by period</caption>
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th scope="col" className="pb-1 font-medium">Period</th>
                <th scope="col" className="pb-1 text-right font-medium">{measure}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {data.map((point, index) => (
                <tr key={point.label + index}>
                  <td className="py-1 text-muted-foreground">{point.label}</td>
                  <td className="py-1 text-right font-medium">{show(point.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

/**
 * Rounds an axis top up to something a person would have chosen — 1, 2 or 5
 * times a power of ten. An axis that ends at 8,437 makes the reader do division
 * to place a point; one that ends at 10,000 does not.
 */
function niceCeiling(value: number): number {
  if (value <= 0) return 0;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const normalised = value / magnitude;
  const step = normalised <= 1 ? 1 : normalised <= 2 ? 2 : normalised <= 5 ? 5 : 10;
  return step * magnitude;
}

/** Axis ticks only. Values in the tooltip and the table stay in full. */
function compact(value: number): string {
  if (value === 0) return '0';
  if (Math.abs(value) >= 1e7) return `${(value / 1e7).toFixed(1)}Cr`;
  if (Math.abs(value) >= 1e5) return `${(value / 1e5).toFixed(1)}L`;
  if (Math.abs(value) >= 1000) return `${(value / 1000).toFixed(value % 1000 === 0 ? 0 : 1)}k`;
  return Math.round(value).toString();
}
