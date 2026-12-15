import type { ReactNode } from 'react';

import { ArrowDownRight, ArrowUpRight } from '@/components/icons';
import { cn } from '@/lib/utils';

import { Gauge } from './gauge';

/**
 * The headline card: one figure, the dial it sits on, and what it is against.
 *
 * ── Why this is a composite rather than four panels ───────────────────────
 * A school steers by one number at a time — money in, attendance today, marks
 * entered — and the question about that number is never "what is it". It is
 * "is it good, against what, and which way is it going". Answered by four
 * separate cards, the reader assembles that themselves every single morning.
 *
 * So this puts all four in one block, in the order somebody asks them:
 *
 *   the dial      is it good?          instrument, banded, read at a glance
 *   the figure    what is it?          the largest type on the page
 *   the bar       against what?        the target, and how far along
 *   the chips     which way?           the change, and what it is measured on
 *
 * ── Exactly one per screen ────────────────────────────────────────────────
 * Same rule `DashHero` carries, and for the same reason: a hero figure works
 * because it is the only thing at that size. Two of them is a screen with no
 * lead at all. A dashboard that wants a second instrument wants `Gauge` on its
 * own, or a `Meter`.
 *
 * A server component — `Gauge` is arithmetic and SVG, and nothing here
 * measures.
 */

export interface DialDelta {
  /** Signed. The sign decides the arrow and the colour, never the caller. */
  value: number;
  /** What the change is measured against — "vs the previous 3 months". */
  label: string;
  unit?: '%' | 'pts' | 'abs';
  /**
   * Which direction is the good one.
   *
   * Not cosmetic: a rise in collection is green and a rise in outstanding dues
   * is red, and the component cannot know which it has been handed.
   */
  goodWhen?: 'up' | 'down';
}

interface DialFigureProps {
  /** What the figure counts — "Total fees", sentence case. */
  label: string;
  /** Pre-formatted. The card never guesses a currency or a unit. */
  value: ReactNode;
  /** The dial's reading and its full scale, in the same units as each other. */
  dial?: {
    value: number;
    max: number;
    format: (value: number) => string;
    invert?: boolean;
    /**
     * Tick labels around the rim. Three, not `Gauge`'s six.
     *
     * The dial here is about 13rem wide and the figures on it are money —
     * "₹11.6k", "₹17.4k" — so six of them collide into each other and into the
     * arc. Three (the floor, the middle and full scale) is enough to say what
     * the needle is being measured against, and the exact reading is in 3rem
     * type immediately to the right of it.
     */
    ticks?: number;
  };
  /** The bar under the figure: what the school is aiming at. */
  target?: { label: string; ratio: number };
  deltas?: DialDelta[];
  /** A sparkline, a legend, a link — whatever closes the card. */
  footer?: ReactNode;
  className?: string;
}

export function DialFigure({
  label,
  value,
  dial,
  target,
  deltas = [],
  footer,
  className,
}: DialFigureProps) {
  const pct = target ? Math.min(100, Math.max(0, target.ratio * 100)) : 0;

  return (
    <div className={cn('flex flex-col gap-5', className)}>
      {/* The dial and the figure share a row on a wide card and stack on a
          narrow one. `items-center` rather than `items-start`: the dial is a
          semicircle with its weight along the bottom, and top-aligning it
          leaves the figure floating above a band of empty arc. */}
      <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center">
        {dial && (
          <Gauge
            value={dial.value}
            max={dial.max}
            format={dial.format}
            invert={dial.invert}
            ticks={dial.ticks ?? 3}
            label={label}
            className="w-full max-w-[14rem] shrink-0 sm:w-[14rem]"
          />
        )}

        <div className="min-w-0 flex-1 text-center sm:text-left">
          {/* `break-words`, not `truncate`. This is the largest type on the
              page and the value is a currency string that can reach twelve
              characters — clipping it loses the leading digits, which is the
              one part of a money figure that must never be guessed. */}
          {!dial && <p className="mb-1 text-sm text-muted-foreground">{label}</p>}
          <p className="hero-figure leading-none font-semibold tracking-tight break-words">
            {value}
          </p>

          {target && (
            <div className="mt-3">
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate text-sm text-muted-foreground">
                  {target.label}
                </span>
                <span className="shrink-0 text-sm font-semibold tabular-nums">
                  {Math.round(pct)}%
                </span>
              </div>
              <div
                className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-muted"
                role="meter"
                aria-valuenow={Math.round(pct)}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={target.label}
              >
                <div
                  className="h-full rounded-full bg-primary transition-[width]"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          )}

          {deltas.length > 0 && (
            <div className="mt-3 flex flex-wrap justify-center gap-2 sm:justify-start">
              {deltas.map((delta) => (
                <DeltaChip key={delta.label} {...delta} />
              ))}
            </div>
          )}
        </div>
      </div>

      {footer}
    </div>
  );
}

/**
 * A signed change, as a pill.
 *
 * The arrow says the direction and the colour says whether that direction is
 * good — two different facts that a single green arrow would collapse into one.
 * The measure it is against is written beside it rather than left to a tooltip:
 * "+12%" with nothing after it is the most common way a dashboard lies by
 * omission, because the reader supplies "since last month" and is often wrong.
 */
export function DeltaChip({ value, label, unit = '%', goodWhen = 'up' }: DialDelta) {
  const up = value >= 0;
  const good = goodWhen === 'up' ? up : !up;
  const Arrow = up ? ArrowUpRight : ArrowDownRight;

  const magnitude = Math.abs(value);
  const written =
    unit === 'abs'
      ? magnitude.toLocaleString('en-IN')
      : `${magnitude.toFixed(magnitude < 10 ? 1 : 0)}${unit === 'pts' ? ' pts' : '%'}`;

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium',
        good
          ? 'bg-success-subtle text-success-strong'
          : 'bg-destructive-subtle text-destructive',
      )}
    >
      <Arrow className="size-3.5 shrink-0" aria-hidden />
      <span className="tabular-nums">
        {up ? '+' : '−'}
        {written}
      </span>
      <span className="font-normal opacity-75">{label}</span>
    </span>
  );
}
