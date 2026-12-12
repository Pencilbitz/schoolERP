'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/button';

/**
 * Draw a long list a batch at a time.
 *
 * ── Why ─────────────────────────────────────────────────────────────────────
 * A table that maps every row it was given is server-rendered in full, so its
 * HTML grows with the school. The fuel log drew every refill the fleet ever
 * logged at about 2.5 KB of markup each, inside a box ten rows tall — 850 KB of
 * HTML on the bulk-data school, nearly all of it below the fold.
 *
 * This only limits what is DRAWN. The rows themselves still arrive whole, so
 * totals, per-vehicle roll-ups, search and CSV export keep working over all of
 * them; only the markup is held back until someone scrolls to the end and asks.
 *
 * No reset when the filters change: a raised limit over a shorter list simply
 * shows all of it, and collapsing someone's expanded view under them because a
 * `router.refresh()` handed in a new array would be the worse surprise.
 */
export function useRowBatches<Row>(rows: readonly Row[], batch = 50) {
  const [limit, setLimit] = useState(batch);
  return {
    shown: rows.length > limit ? rows.slice(0, limit) : rows,
    hidden: Math.max(0, rows.length - limit),
    showMore: () => setLimit((current) => current + batch),
    batch,
  };
}

/** The button at the foot of a batched list. Renders nothing when all are shown. */
export function ShowMoreRows({
  hidden,
  batch,
  onShowMore,
  noun = 'rows',
}: {
  hidden: number;
  batch: number;
  onShowMore: () => void;
  /** Plural, as in "120 more refills". */
  noun?: string;
}) {
  if (hidden <= 0) return null;
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 py-3 text-xs text-muted-foreground">
      <span>
        {hidden.toLocaleString('en-IN')} more {noun} not shown
      </span>
      <Button variant="outline" size="sm" className="h-7 text-xs" onClick={onShowMore}>
        Show {Math.min(batch, hidden).toLocaleString('en-IN')} more
      </Button>
    </div>
  );
}
