import { RouteBusy } from '@/components/layout/route-progress';
import { Skeleton } from '@/components/ui/skeleton';

/**
 * What the counter looks like while it is being built.
 *
 * ── Why this route in particular ───────────────────────────────────────────
 * It is the heaviest read in the module: the whole fee card priced, the
 * promotion chain walked for arrears, the concessions and optional heads this
 * child is mapped to, the school's open instruments, the challans, and every
 * receipt the family has been handed. That is deliberate — the counter is
 * loaded once so the clerk never waits between clicks — but it means the wait
 * is all at the door, and the door is a row somebody just clicked with a parent
 * standing in front of them.
 *
 * ── Why it is not the list's skeleton ──────────────────────────────────────
 * A `loading.tsx` covers its segment AND its children, so without this file the
 * roll's skeleton would be what a clerk saw after clicking a student — a list
 * shape resolving into a payment screen, which reads as the wrong page loading.
 * The shape here is the counter's own: who is paying, the three steps, the bill
 * and the summary beside it.
 */
export default function Loading() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Opening the counter">
      {/* Holds the top-of-window indicator for exactly as long as this
          fallback is what the user is looking at — see
          `components/layout/route-progress.tsx`. */}
      <RouteBusy />
      {/* Who is paying, over the year's account. */}
      <section className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
        <div className="flex items-center gap-4 px-5 py-4">
          <Skeleton className="size-14 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1">
            <Skeleton className="h-5 w-52 max-w-full" />
            <Skeleton className="mt-2 h-2.5 w-80 max-w-full" />
          </div>
          <Skeleton className="h-8 w-32 shrink-0" />
        </div>
        <dl className="grid gap-px border-t border-border bg-border sm:grid-cols-2 lg:grid-cols-4 2xl:grid-fill-4">
          {Array.from({ length: 8 }).map((_, index) => (
            <div key={index} className="bg-card px-5 py-3">
              <Skeleton className="h-2.5 w-20" />
              <Skeleton className="mt-2 h-5 w-24" />
            </div>
          ))}
        </dl>
      </section>

      {/* The three steps. */}
      <div className="grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-3 2xl:grid-fill-3">
        {Array.from({ length: 3 }).map((_, index) => (
          <div key={index} className="flex items-center gap-3 bg-card px-4 py-3">
            <Skeleton className="size-6 shrink-0 rounded-full" />
            <div className="min-w-0 flex-1">
              <Skeleton className="h-3 w-28" />
              <Skeleton className="mt-1.5 h-2.5 w-20" />
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_20rem] xl:items-start">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] px-3 py-2.5">
            <Skeleton className="h-7 w-56" />
            <Skeleton className="ml-auto h-8 w-40" />
          </div>

          <div className="overflow-hidden rounded-lg border border-border">
            <div className="flex h-10 items-center gap-4 border-b border-border bg-surface px-3">
              {Array.from({ length: 6 }).map((_, index) => (
                <Skeleton key={index} className="h-2.5 flex-1" />
              ))}
            </div>
            {Array.from({ length: 6 }).map((_, rowIndex) => (
              <div
                key={rowIndex}
                className="flex items-center gap-4 border-b border-border px-3 py-3 last:border-0"
              >
                <Skeleton className="size-4 shrink-0 rounded-sm" />
                <Skeleton className="size-7 shrink-0 rounded-full" />
                <Skeleton className="h-3.5 flex-1" />
                {Array.from({ length: 4 }).map((_, colIndex) => (
                  <Skeleton key={colIndex} className="h-3.5 w-20" />
                ))}
              </div>
            ))}
          </div>
        </div>

        {/* The running total, where it will actually be. */}
        <aside className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
          <div className="border-b border-border bg-surface px-4 py-2.5">
            <Skeleton className="h-2.5 w-28" />
          </div>
          <div className="space-y-3 px-4 py-4">
            <Skeleton className="h-8 w-36" />
            <Skeleton className="h-2.5 w-40" />
            <div className="space-y-2 border-t border-border pt-3">
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-full" />
            </div>
            <Skeleton className="h-11 w-full" />
          </div>
        </aside>
      </div>
    </div>
  );
}
