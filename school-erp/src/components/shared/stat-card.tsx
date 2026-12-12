'use client';

import type { AppIcon } from '@/components/icon-set';

import { cn } from '@/lib/utils';

/**
 * Each tone owns one wash — the ground of the icon square and the ink of the
 * glyph in it. The row is scannable by that square: you find "fees" by its
 * colour before you have read a single word.
 *
 * There used to be a second carrier, a 4px rail down the left edge, and it is
 * gone. Colour was being stated twice on a tile the size of a business card,
 * and the rail was the weaker of the two: a 4px stripe reads as a hue, while a
 * 44px square reads as a hue AND holds the glyph that says which module the hue
 * belongs to. One landmark per tile, and it is the one carrying the icon.
 */
const TONES = {
  primary: 'bg-primary-subtle text-primary-subtle-foreground',
  success: 'bg-success-subtle text-success-strong',
  warning: 'bg-warning-subtle text-warning-foreground',
  info: 'bg-info-subtle text-info-strong',
  destructive: 'bg-destructive-subtle text-destructive',
  neutral: 'bg-muted text-muted-foreground',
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
 * The figure tile above a table.
 *
 * Read as a sentence, top to bottom: the number, then what it counts. That is
 * the reverse of the label-over-value order this used to carry, and the reason
 * is what the tile is for. A row of four of these is scanned, not read — the
 * eye lands on the figure, and the label is the caption it consults only for
 * the one figure that surprised it. Putting the caption first makes every tile
 * cost two fixations instead of one.
 *
 * The figure keeps `tabular-nums` — unlike `MetricTile`'s, which drops them.
 * The difference is size: these sit at 1.75rem in a row of four that share a
 * baseline and are frequently the same order of magnitude, so lining figures
 * are what let "1,204" and "1,180" be compared by their shape.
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
  const wash = TONES[tone];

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
      <div className="surface-card surface-lift flex h-full items-center gap-4 px-4 py-4">
        {Icon && (
          <span
            className={cn(
              'flex size-11 shrink-0 items-center justify-center rounded-[0.75rem]',
              wash,
            )}
          >
            <Icon className="size-5" aria-hidden />
          </span>
        )}

        <div className="min-w-0 space-y-0.5">
          <p className="truncate text-[1.75rem] leading-none font-semibold tabular-nums tracking-tight">
            {value}
          </p>
          <p className="truncate text-sm text-muted-foreground">{label}</p>
          {hint && <p className="truncate text-xs text-muted-foreground/80">{hint}</p>}
        </div>
      </div>
    </div>
  );
}
