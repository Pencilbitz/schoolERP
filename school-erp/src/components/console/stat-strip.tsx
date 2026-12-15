'use client';

import Link from 'next/link';
import type { CSSProperties } from 'react';

import { ArrowDownRight, ArrowRight, ArrowUpRight, Minus, type AppIcon } from '@/components/icons';
import { consoleHue } from '@/features/platform/console-hues';
import type { ConsoleModule } from '@/features/platform/permissions';
import { chip, crown, ink } from '@/lib/hue';
import { cn } from '@/lib/utils';

export interface StatItem {
  key: string;
  label: string;
  value: string | number;
  hint?: string;
  icon?: AppIcon;
  tone?: 'primary' | 'success' | 'warning' | 'destructive' | 'info' | 'neutral';
  /** Percentage change against the previous period. */
  delta?: number | null;
  /** Higher is worse for this metric (overdue, churn) — flips the delta colour. */
  invertDelta?: boolean;
  /** Drill-through: the list this number came from, filtered identically. */
  href?: string;
  /** 0–1. Draws a hairline fill along the foot — share of a total, or of a quota. */
  progress?: number | null;
}

const TONE_CLASS = {
  primary: 'text-primary-strong',
  success: 'text-success-strong',
  warning: 'text-warning-strong',
  destructive: 'text-destructive',
  info: 'text-info-strong',
  neutral: 'text-muted-foreground',
} as const;

/**
 * Semantic tone → hue, so a tile's chip agrees with its words.
 *
 * `primary` carries no verdict, so it defers to the module's own hue — which is
 * what makes a stat row on Plans read violet and the same row on Subscriptions
 * read green, without either one claiming anything about the number.
 */
const TONE_HUE = {
  success: 152,
  warning: 72,
  destructive: 16,
  info: 258,
  neutral: 232,
} as const;

/** Columns follow the count, so four tiles never leave a fifth of a row empty. */
const COLUMNS: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-1 sm:grid-cols-2',
  3: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-fill-3',
  4: 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-fill-4',
  5: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 2xl:grid-fill-5',
  6: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 2xl:grid-fill-6',
};

/**
 * The KPI row above every console list.
 *
 * Distinct from the tenant app's `StatCard`: denser, delta-aware, and every tile
 * is a link to the rows behind it. A number an operator cannot open is
 * decoration (docs/architecture/super-admin/01-dashboard.md BR-2).
 *
 * ── Why the tiles are separate cards now ───────────────────────────────────
 * They used to share one bordered box divided by hairlines, which was correct
 * when the whole product was flat. It is not any more — `globals.css` reverses
 * that rule and cards float on a tinted canvas, where a single wide box of
 * hairline cells reads as a table of numbers rather than as five things you can
 * open. Each tile is its own surface, and the ones that lead somewhere lift.
 *
 * ── Why the animation is opt-in ────────────────────────────────────────────
 * It used to always stagger in. On a dashboard, opened once, that is right. On
 * a list screen whose filters re-render the row, it reads as the page
 * reloading on every keystroke — the same trap `board-atoms`' `Figure` exists
 * to avoid. So `animate` is off unless a dashboard asks for it.
 */
export function StatStrip({
  items,
  module,
  animate = false,
  className,
}: {
  items: StatItem[];
  /** Supplies the hue for tiles that carry no semantic tone. */
  module?: ConsoleModule;
  animate?: boolean;
  className?: string;
}) {
  const moduleHue = consoleHue(module);

  return (
    <div className={cn('grid gap-3', COLUMNS[items.length] ?? COLUMNS[5], className)}>
      {items.map((item, index) => (
        <StatTile
          key={item.key}
          item={item}
          index={index}
          moduleHue={moduleHue}
          animate={animate}
        />
      ))}
    </div>
  );
}

function StatTile({
  item,
  index,
  moduleHue,
  animate,
}: {
  item: StatItem;
  index: number;
  moduleHue: number;
  animate: boolean;
}) {
  const Icon = item.icon;
  const tone = item.tone ?? 'neutral';
  const hue = tone === 'primary' ? moduleHue : TONE_HUE[tone];

  const body = (
    <>
      <span className="absolute top-0 left-4 h-[3px] w-10" style={crown(hue)} aria-hidden />

      <div className="flex flex-1 flex-col gap-2 p-4">
        {/* `min-h-8` on the caption, not just on the chip: a label that wraps
            to two lines ("Schools on a plan") would otherwise push its own
            figure down, and a row of tiles whose numbers sit at four different
            heights reads as four unrelated cards. */}
        <div className="flex min-h-8 items-start gap-2.5">
          <p className="line-clamp-2 min-w-0 flex-1 text-[0.8125rem] leading-snug font-medium break-words text-muted-foreground">
            {item.label}
          </p>
          {Icon && (
            <span
              className="nav-chip flex size-7 shrink-0 items-center justify-center"
              style={chip(hue)}
              aria-hidden
            >
              <Icon className="size-4" />
            </span>
          )}
          {item.href && (
            <ArrowRight
              className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
              aria-hidden
            />
          )}
        </div>

        <div className="flex flex-wrap items-baseline gap-2">
          <p
            className={cn(
              'text-2xl leading-none font-semibold tabular-nums tracking-tight',
              tone !== 'neutral' && tone !== 'primary' && TONE_CLASS[tone],
            )}
          >
            {item.value}
          </p>
          {item.delta !== undefined && item.delta !== null && (
            <DeltaChip value={item.delta} invert={item.invertDelta} />
          )}
        </div>

        {item.hint && <p className="line-clamp-2 text-xs text-muted-foreground">{item.hint}</p>}

        {item.progress !== undefined && item.progress !== null && (
          <div className="mt-auto h-1 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full"
              style={{
                width: `${Math.min(100, Math.max(0, item.progress * 100))}%`,
                backgroundColor: ink(hue),
              }}
              aria-hidden
            />
          </div>
        )}
      </div>
    </>
  );

  const shell = item.href ? (
    <Link
      href={item.href}
      className="surface-card surface-lift group relative flex h-full flex-col overflow-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      {body}
    </Link>
  ) : (
    <div className="surface-card relative flex h-full flex-col overflow-hidden">{body}</div>
  );

  if (!animate) return shell;

  return (
    // A CSS entrance, so the tile shows from the HTML rather than waiting for
    // hydration — see `tile-rise` in globals.css.
    <div className="tile-rise h-full" style={{ animationDelay: `${Math.min(index, 8) * 30}ms` }}>
      {shell}
    </div>
  );
}

function DeltaChip({ value, invert = false }: { value: number; invert?: boolean }) {
  const flat = Math.abs(value) < 0.05;
  const good = invert ? value < 0 : value > 0;
  const Icon = flat ? Minus : value > 0 ? ArrowUpRight : ArrowDownRight;

  return (
    <span
      className={cn(
        'inline-flex items-center gap-0.5 rounded-sm px-1 py-0.5 text-xs font-medium tabular-nums',
        flat
          ? 'bg-muted text-muted-foreground'
          : good
            ? 'bg-success-subtle text-success-strong'
            : 'bg-destructive-subtle text-destructive',
      )}
    >
      <Icon className="size-3" aria-hidden />
      {flat ? '0%' : `${Math.abs(value).toFixed(1)}%`}
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* Share bar                                                                   */
/* -------------------------------------------------------------------------- */

export interface ShareSlice {
  key: string;
  label: string;
  value: number;
  hue: number;
  href?: string;
}

/**
 * A composition — plan mix, status mix — as one bar plus a legend.
 *
 * A donut would need a chart library in a client chunk to say the same thing;
 * a stacked bar says it in CSS, and the legend below carries the numbers so the
 * colours are never load-bearing. Slices of zero are dropped rather than drawn
 * as a hairline nobody can point at.
 */
export function ShareBar({
  slices,
  className,
  emptyLabel = 'Nothing to show yet',
}: {
  slices: ShareSlice[];
  className?: string;
  emptyLabel?: string;
}) {
  const present = slices.filter((slice) => slice.value > 0);
  const total = present.reduce((sum, slice) => sum + slice.value, 0);

  if (total === 0) {
    return <p className={cn('text-sm text-muted-foreground', className)}>{emptyLabel}</p>;
  }

  return (
    <div className={cn('space-y-3', className)}>
      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
        {present.map((slice) => (
          <span
            key={slice.key}
            className="h-full"
            style={{ width: `${(slice.value / total) * 100}%`, backgroundColor: ink(slice.hue) }}
          />
        ))}
      </div>

      <ul className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2">
        {present.map((slice) => {
          const row = (
            <>
              <span
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: ink(slice.hue) }}
                aria-hidden
              />
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{slice.label}</span>
              <span className="shrink-0 font-medium tabular-nums">{slice.value}</span>
              <span className="w-10 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                {Math.round((slice.value / total) * 100)}%
              </span>
            </>
          );

          return (
            <li key={slice.key} className="text-sm">
              {slice.href ? (
                <Link
                  href={slice.href}
                  className="flex items-center gap-2 rounded-md px-1 py-0.5 transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  {row}
                </Link>
              ) : (
                <span className="flex items-center gap-2 px-1 py-0.5">{row}</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Rank list                                                                   */
/* -------------------------------------------------------------------------- */

export interface RankRow {
  key: string;
  label: string;
  hint?: string;
  value: string;
  /** 0–1, against the largest row. A comparison, never a verdict. */
  share: number;
  href?: string;
}

/**
 * "Biggest N by X" — a label, a bar and a figure.
 *
 * The bar is `tone="primary"`-style throughout on purpose: it compares this row
 * with the largest row and says nothing about whether the number is good. See
 * `board-atoms`' `Meter` for the same distinction and why getting it wrong
 * paints the busiest tenant green.
 */
export function RankList({
  rows,
  hue,
  className,
}: {
  rows: RankRow[];
  hue: number;
  className?: string;
}) {
  return (
    <ul className={cn('space-y-2.5', className)}>
      {rows.map((row) => {
        const body = (
          <>
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate text-sm font-medium">{row.label}</span>
              <span className="shrink-0 text-sm tabular-nums">{row.value}</span>
            </div>
            <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <span
                className="block h-full rounded-full"
                style={{
                  width: `${Math.min(100, Math.max(2, row.share * 100))}%`,
                  backgroundColor: ink(hue, 0.85),
                }}
                aria-hidden
              />
            </div>
            {row.hint && <p className="mt-1 truncate text-xs text-muted-foreground">{row.hint}</p>}
          </>
        );

        return (
          <li key={row.key}>
            {row.href ? (
              <Link
                href={row.href}
                className="block rounded-md px-1 py-1 transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                {body}
              </Link>
            ) : (
              <div className="px-1 py-1">{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/* -------------------------------------------------------------------------- */
/* Spark bars                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * A short series as bars — twelve months of provisioning, say.
 *
 * Every bar carries its own `title`, so the figure behind a column is reachable
 * without a chart library and without a tooltip layer. An all-zero series draws
 * flat stubs rather than nothing, because "no schools joined" is information.
 */
export function SparkBars({
  points,
  hue,
  className,
}: {
  points: { label: string; value: number }[];
  hue: number;
  className?: string;
}) {
  const max = Math.max(1, ...points.map((point) => point.value));

  return (
    <div className={cn('space-y-2', className)}>
      <div className="flex h-24 items-end gap-1.5">
        {points.map((point) => (
          <div
            key={point.label}
            // `h-full` is load-bearing: a percentage height resolves against the
            // parent's height, and a flex child left at `auto` has none — every
            // bar collapsed to its own minimum and the chart drew a flat line.
            className="flex h-full min-w-0 flex-1 flex-col items-center justify-end"
            title={`${point.label}: ${point.value}`}
          >
            <span className="text-[0.625rem] leading-4 tabular-nums text-muted-foreground">
              {point.value > 0 ? point.value : ''}
            </span>
            <span
              className="w-full rounded-t-sm"
              style={
                {
                  // The 1rem is the value label's own line, kept out of the
                  // bar's share — without it a full-height bar plus its caption
                  // is taller than the box and the tallest column clips.
                  height: `calc((100% - 1rem) * ${Math.max(0.03, point.value / max).toFixed(4)})`,
                  backgroundColor: point.value > 0 ? ink(hue, 0.8) : 'var(--muted)',
                } as CSSProperties
              }
              aria-hidden
            />
          </div>
        ))}
      </div>
      <div className="flex gap-1.5">
        {points.map((point) => (
          <span
            key={point.label}
            className="min-w-0 flex-1 truncate text-center text-[0.625rem] text-muted-foreground"
          >
            {point.label}
          </span>
        ))}
      </div>
    </div>
  );
}
