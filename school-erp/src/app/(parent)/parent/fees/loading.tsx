import { RouteBusy } from '@/components/layout/route-progress';
import { Skeleton } from '@/components/ui/skeleton';

/**
 * Shown while any of the six fee routes resolves.
 *
 * ── One file for the whole area ────────────────────────────────────────────
 * This is the nearest Suspense boundary for `/parent/fees` and everything
 * under it, so the menu, the pay page, the breakdown, the bills, the receipts
 * and the certificates all share it. Five near-identical copies would be five
 * things to keep in step for a shape nobody looks at for more than a second.
 *
 * ── Why not inherit the portal's ───────────────────────────────────────────
 * `parent/loading.tsx` is dashboard-shaped — a heading, three tiles in a
 * three-column grid, then a tall panel — because it was drawn for the home
 * screen. Every page in this area is a heading, one wide band or panel, and
 * then a LIST, so the inherited fallback flashed a layout that none of the six
 * destinations resolve into. A skeleton that does not match what arrives is
 * worse than a plain spinner: it promises a shape and then replaces it.
 *
 * The band is the tallest thing on two of the six and absent on the other
 * four; it is drawn anyway, because guessing wrong downward (a short skeleton
 * growing into a tall page) shifts less of the screen than guessing wrong
 * upward.
 */
export default function ParentFeesLoading() {
  return (
    <div className="space-y-4 sm:space-y-5" aria-busy="true" aria-label="Loading fees">
      {/* Holds the top-of-window indicator for exactly as long as this
          fallback is what the user is looking at. */}
      <RouteBusy />

      <div className="space-y-2 rounded-card border border-card-border bg-card p-4 sm:p-6">
        <Skeleton className="h-7 w-32" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>

      {/* The answer band: a tall card with a figure in it. */}
      <Skeleton className="h-56" />

      {/* The list — options on the menu, rows on every other page. */}
      <div className="space-y-3">
        {Array.from({ length: 4 }).map((_, index) => (
          <Skeleton key={index} className="h-20" />
        ))}
      </div>
    </div>
  );
}
