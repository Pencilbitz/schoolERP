'use client';

import { ArrowDownRight, ArrowRight, ArrowUpRight, type AppIcon } from '@/components/icon-set';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { useHoverPrefetch } from '@/components/layout/hover-prefetch';
import { cn } from '@/lib/utils';
import { Sparkline } from './sparkline';
import { CATEGORICAL, type VizSlot } from './palette';

/**
 * The dashboard stat tile.
 *
 * The app already has `StatCard`, and this does not replace it: that one is the
 * hairline tile used above the tables, this is the glass one used on the nine
 * overview screens. Three things differ, and each is a decision rather than a
 * restyle:
 *
 *   1. The value uses PROPORTIONAL figures. `tabular-nums` gives every digit the
 *      width of a zero, which is right in a column of receipts and wrong at
 *      1.75rem — "121" comes out looking spaced by hand. Tabular figures stay on
 *      the tile's hint and delta, which do sit in a column across a row of tiles.
 *   2. It carries an optional delta and sparkline, which is what makes a figure
 *      answer "and is that good?" rather than just "how many".
 *   3. The whole tile can be a link. A number on a dashboard is nearly always a
 *      question whose answer is a list somewhere, and making the tile the target
 *      saves a row of "view" buttons.
 */

const TONES = {
  primary: { crown: 'var(--primary)', wash: 'bg-primary-subtle text-primary-subtle-foreground' },
  success: { crown: 'var(--success)', wash: 'bg-success-subtle text-success-strong' },
  warning: { crown: 'var(--warning)', wash: 'bg-warning-subtle text-warning-foreground' },
  info: { crown: 'var(--info)', wash: 'bg-info-subtle text-info-strong' },
  destructive: { crown: 'var(--destructive)', wash: 'bg-destructive-subtle text-destructive' },
  neutral: { crown: 'color-mix(in oklab, var(--muted-foreground) 45%, transparent)', wash: 'bg-muted text-muted-foreground' },
} as const;

export type MetricTone = keyof typeof TONES;

export interface MetricDelta {
  /** Signed. Rendered with its own arrow, so direction never rests on colour. */
  value: number;
  /** What it is a change against — "vs last month". Never omit the period. */
  label: string;
  /**
   * Which direction is the good one. Absent means neither: the figure moved, and
   * the tile says so in neutral ink rather than implying a verdict it cannot
   * support. Enrolment going up is good; cancelled receipts going up is not.
   */
  goodWhen?: 'up' | 'down';
  /** Renders as a percentage rather than an absolute count. */
  unit?: '%' | 'abs';
}

interface MetricTileProps {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: AppIcon;
  tone?: MetricTone;
  delta?: MetricDelta;
  /** Oldest first, twelve points or so. Fewer than two renders nothing. */
  trend?: number[];
  /** The accent for the trend's current point. Defaults to categorical slot 1. */
  trendSlot?: VizSlot;
  href?: string;
  /** Stagger index, so a row animates in sequence rather than all at once. */
  index?: number;
  /**
   * How loudly the tile states itself.
   *
   * `lead` is for the two or three figures a reader opens the page FOR — the
   * money and the register — and it buys them a larger figure and a wider
   * sparkline, nothing else. Deliberately not a different shape or a different
   * colour: a row of eight tiles where two are built differently reads as two
   * unrelated components, and the emphasis has to survive the caller giving a
   * lead tile to a reader whose grants leave only three tiles on the row.
   */
  emphasis?: 'lead' | 'normal';
  /**
   * Lights the tile in its own tone. Per BAND, not per tile — see `GlassSurface`
   * — so a caller washes the whole fixed KPI row or none of it.
   */
  wash?: boolean;
  className?: string;
}

export function MetricTile({
  label,
  value,
  hint,
  icon: Icon,
  tone = 'primary',
  delta,
  trend,
  trendSlot = CATEGORICAL[0],
  href,
  index = 0,
  emphasis = 'normal',
  wash: washed = false,
  className,
}: MetricTileProps) {
  const { crown, wash } = TONES[tone];
  const lead = emphasis === 'lead';
  // A board mounts a row of these; see `hover-prefetch.ts` for why a tile
  // prefetches under the cursor rather than on entering the viewport.
  const hover = useHoverPrefetch(href ?? '');

  const body = (
    <div
      className={cn(
        // The same column as `StatCard` (2026-12-15): a tone tab on the top
        // edge, the label and glyph, the figure, then the change line.
        'relative flex h-full flex-col gap-3 border border-paper-border bg-paper rounded-xl shadow-[var(--paper-shadow)]',
        // Lead emphasis is DIMENSIONAL, so it only applies at the breakpoint
        // where the extra dimension exists. A lead tile spans two columns from
        // `lg`; below that it is the same half-width box as every other tile,
        // and a 2.25rem figure in it clipped "₹72,800.00" to "₹72,800.0".
        lead ? 'p-4 lg:gap-4 lg:p-5' : 'p-4',
        washed && 'bg-[color-mix(in_oklab,var(--crown)_7%,var(--paper))]',
        href && 'transition-[background-color,box-shadow,border-color] hover:border-[color-mix(in_oklab,var(--primary)_32%,var(--paper-border))] hover:shadow-[var(--card-shadow-hover)]',
      )}
      style={{ '--crown': crown } as React.CSSProperties}
    >
      <span aria-hidden className="absolute top-0 left-4 h-[3px] w-10 bg-[var(--crown)]" />
      <div className="flex min-w-0 items-start justify-between gap-2">
        <p className="break-words text-[0.8125rem] font-medium leading-snug text-muted-foreground">{label}</p>
        {Icon && (
          <span
            className={cn(
              'flex shrink-0 items-center justify-center',
              lead ? 'size-8 lg:size-9' : 'size-8',
              wash,
            )}
          >
            <Icon
              className={lead ? 'size-4 lg:size-[1.125rem]' : 'size-4'}
              aria-hidden
            />
          </span>
        )}
      </div>
      <p
        className={cn(
          'break-words leading-none font-semibold tracking-tight text-foreground tabular-nums',
          lead ? 'text-3xl lg:text-4xl' : 'text-3xl',
        )}
      >
        {value}
      </p>

      <div className="mt-auto flex items-end justify-between gap-3">
        <div className="min-w-0 space-y-1">
          {delta && <Delta {...delta} />}
          {/* Wraps to a second line rather than clipping. A tile's hint is the
              sentence that says what the figure MEANS — "A fine builds up for
              every day past the due date", "Bring the originals to the school
              office" — and at the ~180px a tile gets in a two-up phone grid,
              `truncate` cut every one of them mid-word. Clamped at two lines so
              a row of tiles still grows by a bounded amount rather than by
              whatever the longest hint happens to be. */}
          {hint && <p className="line-clamp-2 text-xs text-muted-foreground tabular-nums">{hint}</p>}
        </div>

        {trend && trend.length > 1 && (
          <Sparkline
            values={trend}
            slot={trendSlot}
            width={lead ? 108 : undefined}
            height={lead ? 34 : undefined}
            label={`${label}: trend over the last ${trend.length} points`}
            // Dropped on a phone, where the tile is ~190px wide and a 96px
            // sparkline beside the hint truncated "₹20,450.00 still on demand"
            // to "₹". The shape is worth less than the sentence it was
            // crowding out, and the figure above it is unaffected either way.
            className="hidden shrink-0 sm:block"
          />
        )}
      </div>
    </div>
  );

  return (
    <div
      /*
       * `tile-rise` is a CSS entrance: the tile shows from the server's HTML
       * instead of sitting at `opacity: 0` until hydration — see globals.css.
       *
       * A floor as well as `h-full`.
       *
       * `h-full` keeps a tile flush inside a stretched row. It does nothing in
       * a row that fits its content — and there the tile carrying a trend
       * sparkline is ~14px taller than its neighbours, so a KPI row that is
       * meant to read as one instrument panel came out uneven. The floor is
       * the height of the tallest variant, so the four read as a set either way.
       */
      className={cn('tile-rise h-full min-h-35', className)}
      style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}
    >
      {href ? (
        <Link
          href={href}
          {...hover}
          className="block h-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none"
        >
          {body}
        </Link>
      ) : (
        body
      )}
    </div>
  );
}

/**
 * The change line.
 *
 * Arrow first, then the number, then the period. The arrow is what carries
 * direction — colour only reinforces it, because a red "−4%" and a green "−4%"
 * are the same four characters to a reader who cannot separate the two hues, and
 * because whether down is bad depends entirely on what is being counted.
 */
function Delta({ value, label, goodWhen, unit = 'abs' }: MetricDelta) {
  const flat = value === 0;
  const up = value > 0;
  const good = goodWhen ? (up ? goodWhen === 'up' : goodWhen === 'down') : null;

  const Arrow = flat ? ArrowRight : up ? ArrowUpRight : ArrowDownRight;
  const magnitude = Math.abs(value);
  const figure = unit === '%' ? `${magnitude.toFixed(magnitude < 10 ? 1 : 0)}%` : magnitude.toLocaleString('en-IN');

  return (
    <p
      className={cn(
        'flex items-center gap-1 text-xs font-medium tabular-nums',
        flat || good === null
          ? 'text-muted-foreground'
          : good
            ? 'text-success-strong'
            : 'text-destructive',
      )}
    >
      <Arrow className="size-3.5 shrink-0" aria-hidden />
      <span>
        {flat ? 'no change' : `${up ? '+' : '−'}${figure}`}
      </span>
      <span className="truncate font-normal text-muted-foreground">{label}</span>
    </p>
  );
}
