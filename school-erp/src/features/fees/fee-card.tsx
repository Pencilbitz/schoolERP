import Link from 'next/link';
import type { ReactNode } from 'react';

import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import type { FeeColour } from '@/types/database';

import { FEE_RAIL, FEE_TILE, tileInitials } from './colour';

/**
 * The card a fee category or head is listed as.
 *
 * ── What this used to be ───────────────────────────────────────────────────
 * A 140px block of saturated colour with the code in a ring on it, and a white
 * foot carrying the name. The colour was doing real work — a grid of twenty
 * heads called "DAY SCHOOL FEE" and "DAY BOARDING FEE" is two careful readings
 * apart, and the eye finds the orange one first — but at that size it was a
 * poster, and it made the one screen a bursar opens most look nothing like the
 * rest of the ERP.
 *
 * The colour is kept twice over, at a size the product uses elsewhere: a rail
 * down the left edge at full strength, and the initials chip. Both survive a
 * glance; neither is the loudest thing on the page. The card underneath is the
 * ERP's own, so this grid now reads like the settings grid that sent the reader
 * here.
 *
 * ── Why the whole card is still the target, without being one <a> ──────────
 * A grid where only the title is clickable makes people aim, and aiming at a
 * 14px word is a worse target than the block it sits in. But a card wrapped in
 * an anchor cannot hold a second link — and some cards need one: an optional
 * fee head is useless until somebody is mapped onto it, and that roll is a
 * different destination from the head's editor.
 *
 * So the title's link stretches over the card with an `::after` overlay, which
 * is the same target with none of the nesting, and anything in `action` is
 * lifted above it. Screen readers get one link named by the title instead of a
 * link wrapping the whole tile's text, which is also the better reading.
 */
export function FeeCard({
  href,
  name,
  code,
  colour,
  meta,
  metaLabel,
  notes,
  dimmed,
  action,
}: {
  href: string;
  name: string;
  code: string | null;
  colour: FeeColour;
  /** The one fact under the name — a count, or what kind of thing this is. */
  meta?: string;
  /** Announced to a screen reader, which cannot see that "8" means students. */
  metaLabel?: string;
  /**
   * Short phrases naming how this card is narrowed — "Girls only", "RTE only".
   *
   * Shown here rather than only inside the editor because the grid is where a
   * bursar asks "why is this head not on that child's bill", and a head that
   * reaches half its classes looks identical to one that reaches all of them
   * until you open it.
   */
  notes?: string[];
  /** Retired. Still listed, visibly out of use. */
  dimmed?: boolean;
  /**
   * A second destination, on the card.
   *
   * For the one job that cannot wait until somebody has opened the record —
   * mapping students onto an optional head, which is what decides whether it
   * bills anybody at all. Lifted above the title's overlay so it is a real
   * button rather than a decoration the card's own link swallows.
   */
  action?: ReactNode;
}) {
  return (
    <Card
      className={cn(
        'group relative h-full gap-3 overflow-hidden pl-6 transition-all',
        'hover:-translate-y-0.5 hover:border-primary/45 hover:shadow-md',
        'focus-within:border-primary/45 focus-within:shadow-md',
        // Faded, not hidden and not struck through: a retired head is still a
        // real record somebody may need to open and restore.
        dimmed && 'opacity-60',
      )}
    >
      <span
        className={cn('absolute inset-y-0 left-0 w-1', FEE_RAIL[colour] ?? FEE_RAIL.sky)}
        aria-hidden
      />

      <CardHeader className="gap-3">
        <span
          className={cn(
            'flex size-10 items-center justify-center rounded-lg text-sm font-semibold tracking-wide',
            FEE_TILE[colour] ?? FEE_TILE.sky,
          )}
          aria-hidden
        >
          {tileInitials(code, name)}
        </span>
        <CardTitle className="truncate">
          {/* The overlay IS the card's click target. `z-0` keeps it under
              anything the action slot lifts to `z-10`, so a button inside a
              card stays a button. */}
          <Link
            href={href}
            className={cn(
              'after:absolute after:inset-0 after:z-0 after:content-[""]',
              'rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            )}
          >
            {name}
          </Link>
        </CardTitle>
      </CardHeader>

      <CardContent className="space-y-1.5">
        {meta && (
          <p className="truncate text-sm text-muted-foreground">
            {metaLabel ? <span className="sr-only">{metaLabel}: </span> : null}
            {meta}
          </p>
        )}
        {notes && notes.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {notes.map((note) => (
              <span
                key={note}
                className="rounded-full border border-border px-2 py-0.5 text-[11px] leading-tight text-muted-foreground"
              >
                {note}
              </span>
            ))}
          </div>
        )}
      </CardContent>

      {action && <CardFooter className="relative z-10">{action}</CardFooter>}
    </Card>
  );
}

/** The grid the cards sit in — one shape, so the three screens agree. */
export function FeeCardGrid({ children }: { children: React.ReactNode }) {
  return <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-fill-4">{children}</div>;
}
