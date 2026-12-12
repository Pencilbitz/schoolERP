import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';
import { CATEGORICAL, CHROME, OTHER_SLOT, vizColor, type VizSlot } from './palette';

/**
 * A ring with a reading in the middle.
 *
 * ── Why this exists beside `ShareBar` ──────────────────────────────────────
 * It is the same data and the worse comparison: people judge angle badly, which
 * is why every breakdown that has to be *read* is a share bar. What a ring does
 * better is carry a single headline percentage inside itself — the hole is the
 * point, not the slices — so this is used where one figure leads and the
 * segments are context for it, never where the reader has to rank the parts.
 *
 * That is also why the legend states every value. Nothing here is reachable
 * only by matching a colour to an arc, which is what the palette's light-mode
 * contrast note obliges (see `palette.ts`).
 *
 * A server component: it is arithmetic and two SVG circles, and nothing about
 * it needs the client.
 */

export interface DonutSegment {
  label: string;
  value: number;
  /** Defaults to the categorical order, which is the CVD-safe assignment. */
  slot?: VizSlot;
}

interface DonutProps {
  segments: DonutSegment[];
  /** The big reading in the hole — usually a percentage of the whole. */
  centre: ReactNode;
  /** The line under it, naming what the reading is. */
  caption?: ReactNode;
  /** How each legend value is written. */
  format: (value: number) => string;
  /** Diameter in pixels. The stroke scales with it. */
  size?: number;
  /** Drops the legend, for a ring that sits beside its own key. */
  hideLegend?: boolean;
  className?: string;
}

export function Donut({
  segments,
  centre,
  caption,
  format,
  size = 148,
  hideLegend = false,
  className,
}: DonutProps) {
  const rows = segments
    .filter((segment) => segment.value > 0)
    .map((segment, index) => ({
      ...segment,
      slot: segment.slot ?? CATEGORICAL[index] ?? OTHER_SLOT,
    }));

  const total = rows.reduce((sum, row) => sum + row.value, 0);

  const stroke = Math.max(12, Math.round(size * 0.16));
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;

  // Each arc is laid out by its own dash offset rather than by rotating the
  // whole ring, so a segment can never drift a fraction of a degree away from
  // the one before it.
  let consumed = 0;

  return (
    <div className={cn('flex flex-col items-center gap-3', className)}>
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg
          viewBox={`0 0 ${size} ${size}`}
          width={size}
          height={size}
          /* Twelve o'clock, not three: a ring that starts on the right reads as
             having been rotated by accident. */
          style={{ transform: 'rotate(-90deg)' }}
          role="img"
          aria-label={rows.map((row) => `${row.label}: ${format(row.value)}`).join(', ')}
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={CHROME.grid}
            strokeWidth={stroke}
          />
          {total > 0 &&
            rows.map((row) => {
              const share = row.value / total;
              const length = share * circumference;
              // A 2px gap of the well's own colour between arcs, the same
              // separator every stacked mark in this kit uses.
              const gap = rows.length > 1 ? 2 : 0;
              const dash = `${Math.max(0, length - gap)} ${circumference - Math.max(0, length - gap)}`;
              const offset = -consumed * circumference;
              consumed += share;
              return (
                <circle
                  key={row.label}
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  fill="none"
                  stroke={vizColor(row.slot)}
                  strokeWidth={stroke}
                  strokeDasharray={dash}
                  strokeDashoffset={offset}
                  strokeLinecap="butt"
                />
              );
            })}
        </svg>

        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-xl leading-none font-semibold tracking-tight tabular-nums">{centre}</span>
          {caption && (
            <span className="mt-1 max-w-[80%] text-[0.6875rem] leading-tight text-muted-foreground">
              {caption}
            </span>
          )}
        </div>
      </div>

      {!hideLegend && rows.length > 0 && (
        <ul className="flex flex-wrap justify-center gap-x-3 gap-y-1">
          {rows.map((row) => (
            <li key={row.label} className="flex items-center gap-1.5 rounded-lg bg-muted/55 px-2 py-1 text-xs">
              <span
                className="size-2 shrink-0 rounded-full"
                style={{ background: vizColor(row.slot) }}
                aria-hidden
              />
              <span className="text-muted-foreground">{row.label}</span>
              <span className="font-medium tabular-nums">{format(row.value)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
