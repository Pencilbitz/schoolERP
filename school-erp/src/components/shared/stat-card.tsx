'use client';

import type { ReactNode } from 'react';

import type { AppIcon } from '@/components/icon-set';

import { STAT_TONES as TONES, type StatTone } from '@/components/shared/stat-tones';
import { cn } from '@/lib/utils';

/*
 * Each tone owns two marks, as the VisionBitz figure tile draws them (see
 * `stat-tones.ts`): the gradient chip the glyph sits in, and a soft glow in
 * the tile's top-right corner. The chip is where the eye lands to confirm
 * which figure it is; the glow tints the tile just enough that a row of them
 * can be told apart without reading.
 */
export type { StatTone };

/** The tile's shell, shared by `StatCard` and `StatFace`. */
const SHELL =
  'group @container relative isolate flex h-full min-w-0 flex-col overflow-hidden rounded-2xl border border-card-border bg-card shadow-[var(--card-shadow)] transition-[translate,box-shadow] duration-200 hover:shadow-[var(--card-shadow-hover)] motion-safe:hover:-translate-y-px';

const CHIP =
  'grid shrink-0 place-items-center rounded-[0.625rem] bg-gradient-to-br text-white shadow-md transition-transform duration-200 group-hover:scale-105';

const GLOW =
  'pointer-events-none absolute -top-14 -right-14 -z-10 size-32 rounded-full opacity-70 blur-2xl transition-opacity duration-300 group-hover:opacity-100';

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
 * The figure's size steps down with its length and with the tile's width
 * (container units), so "₹12,40,500" fits a narrow tile on one line and "42"
 * still reads as the headline in a wide one.
 */
function figureSize(value: ReactNode): string {
  const length = typeof value === 'string' || typeof value === 'number' ? String(value).length : 0;
  if (length > 12) return 'text-[length:clamp(1.0625rem,9.5cqi,1.5rem)]';
  if (length > 8) return 'text-[length:clamp(1.125rem,12cqi,1.75rem)]';
  return 'text-[length:clamp(1.25rem,15cqi,1.875rem)]';
}

/**
 * The figure tile above a table (VisionBitz, 2026-12-15).
 *
 * The chip and what is counted across the top, the figure under them in bold,
 * the hint as a footnote. The top row is as tall as the chip, and a label is
 * clamped to two lines that fit inside it, so a row of four share one baseline
 * for their figures whatever their labels wrap to.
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
  const { chip, glow } = TONES[tone];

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
      <div className={cn(SHELL, 'p-3.5 sm:p-4')}>
        <span aria-hidden className={cn(GLOW, glow)} />

        <div className="flex min-h-8 items-center gap-2.5">
          {Icon && (
            <span className={cn(CHIP, 'size-8', chip)}>
              <Icon className="size-4" aria-hidden />
            </span>
          )}
          <p className="line-clamp-2 min-w-0 flex-1 text-[0.8125rem] leading-4 font-medium text-muted-foreground">
            {label}
          </p>
        </div>

        <p
          className={cn(
            'mt-auto truncate pt-2.5 leading-none font-bold tracking-tight text-foreground tabular-nums',
            figureSize(value),
          )}
        >
          {value}
        </p>
        {hint && <p className="mt-1.5 truncate text-xs text-muted-foreground">{hint}</p>}
      </div>
    </div>
  );
}

// Spelled out in full: Tailwind generates only the class names it can read in
// the source, so a class built as a template string would have no CSS behind it.
const TONE_FROM_NAME: Record<string, StatTone> = {
  primary: 'primary',
  success: 'success',
  warning: 'warning',
  info: 'info',
  destructive: 'destructive',
};
const PALETTE_CHIP: Record<string, string> = {
  sky: 'from-sky-400 to-sky-600 shadow-sky-600/30',
  blue: 'from-blue-400 to-blue-600 shadow-blue-600/30',
  indigo: 'from-indigo-400 to-indigo-600 shadow-indigo-600/30',
  violet: 'from-violet-400 to-violet-600 shadow-violet-600/30',
  purple: 'from-purple-400 to-purple-600 shadow-purple-600/30',
  fuchsia: 'from-fuchsia-400 to-fuchsia-600 shadow-fuchsia-600/30',
  pink: 'from-pink-400 to-pink-600 shadow-pink-600/30',
  rose: 'from-rose-400 to-rose-600 shadow-rose-600/30',
  red: 'from-red-400 to-red-600 shadow-red-600/30',
  orange: 'from-orange-400 to-orange-600 shadow-orange-600/30',
  amber: 'from-amber-400 to-amber-600 shadow-amber-600/30',
  yellow: 'from-yellow-400 to-yellow-600 shadow-yellow-600/30',
  lime: 'from-lime-400 to-lime-600 shadow-lime-600/30',
  green: 'from-green-400 to-green-600 shadow-green-600/30',
  emerald: 'from-emerald-400 to-emerald-600 shadow-emerald-600/30',
  teal: 'from-teal-400 to-teal-600 shadow-teal-600/30',
  cyan: 'from-cyan-400 to-cyan-600 shadow-cyan-600/30',
  slate: 'from-slate-400 to-slate-600 shadow-slate-600/30',
  gray: 'from-gray-400 to-gray-600 shadow-gray-600/30',
  zinc: 'from-zinc-400 to-zinc-600 shadow-zinc-600/30',
  stone: 'from-stone-400 to-stone-600 shadow-stone-600/30',
};
const PALETTE_GLOW: Record<string, string> = {
  sky: 'bg-sky-400/20',
  blue: 'bg-blue-400/20',
  indigo: 'bg-indigo-400/20',
  violet: 'bg-violet-400/20',
  purple: 'bg-purple-400/20',
  fuchsia: 'bg-fuchsia-400/20',
  pink: 'bg-pink-400/20',
  rose: 'bg-rose-400/20',
  red: 'bg-red-400/20',
  orange: 'bg-orange-400/20',
  amber: 'bg-amber-400/25',
  yellow: 'bg-yellow-400/25',
  lime: 'bg-lime-400/20',
  green: 'bg-green-400/20',
  emerald: 'bg-emerald-400/20',
  teal: 'bg-teal-400/20',
  cyan: 'bg-cyan-400/20',
  slate: 'bg-slate-400/15',
  gray: 'bg-gray-400/15',
  zinc: 'bg-zinc-400/15',
  stone: 'bg-stone-400/15',
};

/**
 * The chip and glow for a class string, for tiles that are handed a wash
 * ("bg-info-subtle text-info-strong", "bg-sky-50 text-sky-700") or a solid
 * ("bg-success", "bg-sky-500") rather than a tone name. Anything else falls
 * back to the brand.
 */
function marksFrom(classes: string | undefined): { chip: string; glow: string } {
  if (!classes) return TONES.primary;
  const tone = /\bbg-(primary|success|warning|info|destructive)(?:-subtle)?\b/.exec(classes)?.[1];
  if (tone) return TONES[TONE_FROM_NAME[tone] ?? 'primary'];
  const palette = /\bbg-([a-z]+)-(?:50|100|400|500|600)\b/.exec(classes)?.[1];
  if (palette && PALETTE_CHIP[palette]) return { chip: PALETTE_CHIP[palette], glow: PALETTE_GLOW[palette] };
  if (/\bbg-muted\b/.test(classes)) return TONES.neutral;
  return TONES.primary;
}

/**
 * The tile's face without its entrance or its tone table — for the screens
 * that keep their own tile component (their own tone names, a link, a mono
 * figure) but should look like every other figure tile in the app.
 *
 * `chip` is the wash those screens already pass ("bg-info-subtle …"); it now
 * picks the gradient chip and glow of that colour. `tab` (a solid such as
 * "bg-success") used to colour a tab on the top edge; it now colours the glow,
 * and the chip when there is no `chip`.
 */
export function StatFace({
  label,
  value,
  hint,
  icon,
  chip,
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
  /** Tints the corner glow; defaults to the colour of `chip`. */
  tab?: string;
  /** A shorter tile for a summary strip of six or more. */
  compact?: boolean;
  className?: string;
  valueClassName?: string;
}) {
  const chipMarks = marksFrom(chip ?? tab);
  const glow = tab ? marksFrom(tab).glow : chipMarks.glow;

  return (
    <div className={cn(SHELL, compact ? 'p-3' : 'p-3.5 sm:p-4', className)}>
      <span aria-hidden className={cn(GLOW, glow)} />
      <div className={cn('flex items-center gap-2.5', compact ? 'min-h-6' : 'min-h-8')}>
        {icon && (
          <span
            className={cn(CHIP, '[&_svg:not([class*=size-])]:size-4', compact ? 'size-6 rounded-md' : 'size-8', chipMarks.chip)}
            aria-hidden
          >
            {icon}
          </span>
        )}
        <div className="line-clamp-2 min-w-0 flex-1 text-[0.8125rem] leading-4 font-medium text-muted-foreground">
          {label}
        </div>
      </div>
      <div
        className={cn(
          'mt-auto truncate pt-2.5 leading-none font-bold tracking-tight text-foreground tabular-nums',
          compact ? 'text-xl' : figureSize(value),
          valueClassName,
        )}
      >
        {value}
      </div>
      {hint && <div className="mt-1.5 line-clamp-2 text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}
