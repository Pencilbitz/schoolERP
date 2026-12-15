'use client';

import type { ReactNode } from 'react';

import type { AppIcon } from '@/components/icon-set';

import { cn } from '@/lib/utils';

/**
 * Each tone owns two marks: the tab on the tile's top edge and the chip that
 * holds the glyph. The tab is what a row of tiles is scanned by from across the
 * room; the chip is where the eye lands to confirm which module it is.
 */
const TONES = {
  primary: { chip: 'bg-primary-subtle text-primary-subtle-foreground', tab: 'bg-primary' },
  success: { chip: 'bg-success-subtle text-success-strong', tab: 'bg-success' },
  warning: { chip: 'bg-warning-subtle text-warning-foreground', tab: 'bg-warning' },
  info: { chip: 'bg-info-subtle text-info-strong', tab: 'bg-info' },
  destructive: { chip: 'bg-destructive-subtle text-destructive', tab: 'bg-destructive' },
  neutral: { chip: 'bg-muted text-muted-foreground', tab: 'bg-muted-foreground/40' },
} as const;

export type StatTone = keyof typeof TONES;

interface StatCardProps {
  label: string;
  value: string | number;
  hint?: string;
  icon?: AppIcon;
  tone?: StatTone;
  /** Stagger index, so a row of cards animates in sequence. */
  index?: number;
  className?: string;
}

/**
 * The figure tile above a table (redesigned 2026-12-15).
 *
 * A column, not a row: what is counted and its glyph across the top, the
 * figure under them, the hint as a footnote. The figure sits at the foot of a
 * tile of fixed minimum height, so a row of four share one baseline whatever
 * their labels wrap to — they are compared by their numbers, and numbers that
 * do not line up cannot be compared at a glance.
 *
 * The figure keeps `tabular-nums`: a row of these is frequently the same order
 * of magnitude, and lining figures are what let "1,204" and "1,180" be compared
 * by their shape.
 */
export function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = 'primary',
  index = 0,
  className,
}: StatCardProps) {
  const { chip, tab } = TONES[tone];

  return (
    <div
      /* `min-w-0` is load-bearing, not tidiness. These sit in a grid, whose
         items default to `min-width: auto` — so the truncating figure below
         cannot shrink past its own text and a long one widens the column
         instead of clipping, pushing the row off the page.

         `tile-rise` is a CSS entrance, so the tile shows from the HTML rather
         than waiting for hydration — see globals.css. */
      className={cn('tile-rise h-full min-w-0', className)}
      style={{ animationDelay: `${Math.min(index, 8) * 35}ms` }}
    >
      <div className="surface-lift relative flex h-full min-h-[7.25rem] flex-col border border-paper-border bg-paper px-4 pt-4 pb-3.5 shadow-[var(--paper-shadow)]">
        <span aria-hidden className={cn('absolute top-0 left-4 h-[3px] w-10', tab)} />

        <div className="flex items-start justify-between gap-3">
          <p className="line-clamp-2 min-w-0 text-[0.8125rem] leading-snug font-medium text-muted-foreground">
            {label}
          </p>
          {Icon && (
            <span className={cn('flex size-8 shrink-0 items-center justify-center', chip)}>
              <Icon className="size-4" aria-hidden />
            </span>
          )}
        </div>

        <p className="mt-auto truncate pt-3 text-[1.75rem] leading-none font-semibold tracking-tight text-foreground tabular-nums">
          {value}
        </p>
        {hint && <p className="mt-1.5 truncate text-xs text-muted-foreground">{hint}</p>}
      </div>
    </div>
  );
}

/**
 * The tab colour for a chip wash, for tiles that are handed a class string
 * ("bg-info-subtle text-info-strong") rather than a tone name. A subtle wash
 * names its strong colour; anything else falls back to the brand.
 */
export function tabFromWash(wash: string): string {
  const tone = /\bbg-(primary|success|warning|info|destructive)-subtle\b/.exec(wash)?.[1];
  if (tone) return TONE_TAB[tone] ?? 'bg-primary';
  const palette = /\bbg-([a-z]+)-(?:50|100)\b/.exec(wash)?.[1];
  if (palette) return PALETTE_TAB[palette] ?? 'bg-primary';
  if (/\bbg-muted\b/.test(wash)) return 'bg-muted-foreground/40';
  return 'bg-primary';
}

// Spelled out in full: Tailwind generates only the class names it can read in
// the source, so a tab built as a template string would have no CSS behind it.
const TONE_TAB: Record<string, string> = {
  primary: 'bg-primary',
  success: 'bg-success',
  warning: 'bg-warning',
  info: 'bg-info',
  destructive: 'bg-destructive',
};
const PALETTE_TAB: Record<string, string> = {
  sky: 'bg-sky-500',
  blue: 'bg-blue-500',
  indigo: 'bg-indigo-500',
  violet: 'bg-violet-500',
  purple: 'bg-purple-500',
  fuchsia: 'bg-fuchsia-500',
  pink: 'bg-pink-500',
  rose: 'bg-rose-500',
  red: 'bg-red-500',
  orange: 'bg-orange-500',
  amber: 'bg-amber-500',
  yellow: 'bg-yellow-500',
  lime: 'bg-lime-500',
  green: 'bg-green-500',
  emerald: 'bg-emerald-500',
  teal: 'bg-teal-500',
  cyan: 'bg-cyan-500',
  slate: 'bg-slate-400',
  gray: 'bg-gray-400',
  zinc: 'bg-zinc-400',
  stone: 'bg-stone-400',
};

/**
 * The tile's face without its entrance or its tone table — for the screens
 * that keep their own tile component (their own tone names, a link, a mono
 * figure) but should look like every other figure tile in the app.
 */
export function StatFace({
  label,
  value,
  hint,
  icon,
  chip = 'bg-primary-subtle text-primary-subtle-foreground',
  tab,
  compact = false,
  className,
  valueClassName,
}: {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  /** A glyph element, already sized or not — the chip sizes bare SVGs. */
  icon?: ReactNode;
  chip?: string;
  /** Defaults to the strong colour of `chip`. */
  tab?: string;
  /** A shorter tile for a summary strip of six or more. */
  compact?: boolean;
  className?: string;
  valueClassName?: string;
}) {
  return (
    <div
      className={cn(
        'relative flex h-full min-w-0 flex-col border border-paper-border bg-paper shadow-[var(--paper-shadow)]',
        compact ? 'px-3.5 pt-3 pb-2.5' : 'px-4 pt-3.5 pb-3',
        className,
      )}
    >
      <span aria-hidden className={cn('absolute top-0 left-4 h-[3px] w-8', tab ?? tabFromWash(chip))} />
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 truncate text-[0.8125rem] leading-snug font-medium text-muted-foreground">{label}</div>
        {icon && (
          <span
            className={cn(
              'flex shrink-0 items-center justify-center [&_svg:not([class*=size-])]:size-4',
              compact ? 'size-6' : 'size-7',
              chip,
            )}
            aria-hidden
          >
            {icon}
          </span>
        )}
      </div>
      <div
        className={cn(
          'mt-auto truncate pt-2 leading-none font-semibold tracking-tight text-foreground tabular-nums',
          compact ? 'text-xl' : 'text-2xl',
          valueClassName,
        )}
      >
        {value}
      </div>
      {hint && <div className="mt-1.5 line-clamp-2 text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}
