import Link from 'next/link';
import type { CSSProperties } from 'react';

import { cn } from '@/lib/utils';
import { DE_EMPHASIS, SINGLE_SERIES, vizColor, type VizSlot } from './palette';

export interface BarRow {
  label: string;
  value: number;
  /** Under the label — a code, a class, a count. */
  hint?: string;
  href?: string;
  /** Overrides the series colour. For a status row, not for variety. */
  slot?: VizSlot;
}

interface BarListProps {
  data: BarRow[];
  format: (value: number) => string;
  /** Names what is being measured, for the screen-reader summary. */
  measure: string;
  /**
   * Index of the one row the panel is about. Everything else drops to the
   * de-emphasis grey — the "highlight one, grey the rest" form, which is the
   * honest answer whenever a list has a point rather than six equal members.
   */
  emphasis?: number;
  slot?: VizSlot;
  className?: string;
}

/**
 * A ranked list of bars — the form for "which of these is biggest".
 *
 * One hue for every bar, on purpose. Colouring each bar darker-where-bigger is
 * the most common way this chart goes wrong: it spends the only free channel
 * restating the length the reader can already see, and it puts a value ramp on
 * categories (classes, departments, stores) that have no natural order.
 *
 * Built from HTML rather than SVG. A bar list is a list — so it is a `<ul>` with
 * real text in it, which means the labels wrap, the values are selectable, the
 * rows can be links, and there is no separate "table view" needed because the
 * chart already IS one.
 */
export function BarList({
  data,
  format,
  measure,
  emphasis,
  slot = SINGLE_SERIES,
  className,
}: BarListProps) {
  if (data.length === 0) return null;
  const max = Math.max(...data.map((d) => d.value));

  return (
    <ul className={cn('space-y-2.5', className)} aria-label={`${measure}, ranked`}>
      {data.map((row, index) => {
        const width = max > 0 ? Math.max((row.value / max) * 100, row.value > 0 ? 1.5 : 0) : 0;
        const dimmed = emphasis !== undefined && emphasis !== index;
        const colour = vizColor(dimmed ? DE_EMPHASIS : (row.slot ?? slot));

        const content = (
          <>
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate text-sm text-foreground">
                {row.label}
                {row.hint && (
                  <span className="ml-1.5 text-xs text-muted-foreground">{row.hint}</span>
                )}
              </span>
              {/* The value rides the row rather than the bar's tip. A tip label
                  on a 2% bar either overlaps the track or gets clipped, and a
                  right-aligned column of figures is also what makes two rows
                  comparable at a glance. */}
              <span className="shrink-0 text-sm font-semibold tabular-nums">
                {format(row.value)}
              </span>
            </div>
            <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-muted ring-1 ring-inset ring-border/55">
              <div
                // Square where it leaves the baseline, 4px rounded at the data
                // end — so the bar reads as growing from the axis rather than
                // floating as a pill.
                className="dashboard-bar h-full rounded-full"
                style={{ width: `${width}%`, '--bar-color': colour } as CSSProperties}
              />
            </div>
          </>
        );

        return (
          <li key={`${row.label}-${index}`}>
            {row.href ? (
              <Link
                href={row.href}
                prefetch={false}
                className="-mx-2 block rounded-md px-2 py-1 transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                {content}
              </Link>
            ) : (
              content
            )}
          </li>
        );
      })}
    </ul>
  );
}
