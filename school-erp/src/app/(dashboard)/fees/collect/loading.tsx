import { RouteBusy } from '@/components/layout/route-progress';
import { Skeleton } from '@/components/ui/skeleton';

/**
 * What the roll looks like while it is being fetched.
 *
 * ── Why this route needed one at all ────────────────────────────────────────
 * Every control on this screen is a URL parameter, so every one of them is a
 * server round trip — and the expensive ones are `<Link>` navigations rather
 * than transitions: the balance chips, the year, the pager, and every arrival
 * from the counter after a receipt. Those show this boundary. Without it the
 * clerk presses "Defaulters", the old page sits there fully interactive with
 * nothing moving, and they press it again. On a class of four hundred with
 * balances to batch that pause is seconds long.
 *
 * The select filters stay as they are: `CollectFilters` pushes inside a
 * transition, which deliberately keeps the current rows legible and says
 * "Loading…" in the bar instead. Replacing a readable list with a skeleton
 * because somebody opened a dropdown would be the worse trade.
 *
 * ── Why a skeleton and not a spinner ────────────────────────────────────────
 * The shape is the message. A frame the size of the roll, with the header, the
 * balance chips and fifteen rows already ruled, says "the same list, being
 * re-cut" — which is what actually happened. A centred spinner says the page
 * went away, and the page did not.
 */
export default function Loading() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading the roll">
      {/* Holds the top-of-window indicator for exactly as long as this
          fallback is what the user is looking at — see
          `components/layout/route-progress.tsx`. */}
      <RouteBusy />
      {/* The class's standing. Two panes, like `LedgerStatement`. */}
      <section className="grid gap-px overflow-hidden rounded-lg border border-border bg-border md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="bg-card px-5 py-5">
          <Skeleton className="h-2.5 w-28" />
          <Skeleton className="mt-3 h-9 w-44" />
          <Skeleton className="mt-3 h-2.5 w-full max-w-sm" />
        </div>
        <div className="grid grid-cols-2 gap-px bg-border">
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="bg-card px-5 py-3.5">
              <Skeleton className="h-2.5 w-16" />
              <Skeleton className="mt-2 h-5 w-24" />
            </div>
          ))}
        </div>
      </section>

      {/* The filter bar: search over one line of narrowing controls. */}
      <section className="rounded-lg border border-border bg-surface/60">
        <div className="p-3">
          <Skeleton className="h-10 w-full" />
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-border/70 px-3 py-2.5">
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-8 w-36" />
          <Skeleton className="h-8 w-[9.5rem]" />
        </div>
      </section>

      <section className="rounded-lg border border-border">
        <div className="flex items-center justify-between gap-4 rounded-t-lg border-b border-border bg-surface px-4 py-3">
          <div className="flex items-center gap-2.5">
            <Skeleton className="size-4 rounded-full" />
            <div>
              <Skeleton className="h-3 w-32" />
              <Skeleton className="mt-1.5 h-2.5 w-48" />
            </div>
          </div>
          <Skeleton className="h-8 w-36" />
        </div>

        {/* The four balance chips, in their own shape — they are the control a
            clerk is most likely to have just pressed. */}
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-surface/40 px-4 py-2.5">
          {['5.5rem', '5.5rem', '5rem', '5.5rem'].map((width, index) => (
            <Skeleton key={index} className="h-6 rounded-full" style={{ width }} />
          ))}
        </div>

        <div className="divide-y divide-border">
          {Array.from({ length: 8 }).map((_, index) => (
            <div key={index} className="flex items-center gap-3 border-l-4 border-l-transparent px-4 py-3">
              <Skeleton className="size-9 shrink-0 rounded-full" />
              <div className="min-w-0 flex-1">
                <Skeleton className="h-3.5 w-40 max-w-full" />
                <Skeleton className="mt-1.5 h-2.5 w-24" />
              </div>
              <Skeleton className="hidden h-5 w-16 md:block" />
              <Skeleton className="hidden h-3.5 w-32 md:block" />
              <Skeleton className="h-3.5 w-20" />
              <Skeleton className="hidden h-5 w-20 rounded-full md:block" />
            </div>
          ))}
        </div>

        <div className="rounded-b-lg border-t border-border bg-muted/30 px-4 py-3">
          <Skeleton className="h-3 w-56" />
        </div>
      </section>
    </div>
  );
}
