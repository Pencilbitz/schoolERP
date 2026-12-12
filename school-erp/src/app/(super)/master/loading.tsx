import { RouteBusy } from '@/components/layout/route-progress';
import { Skeleton } from '@/components/ui/skeleton';

/**
 * Shown while a master-console route's server components resolve.
 *
 * The console's screens aggregate across every tenant rather than within one,
 * so they are the slowest server renders in the product — and they were the
 * only major surface with no boundary in front of them.
 *
 * The shapes below trace the chrome every console screen now shares — a header
 * card, a KPI row, then panels — so the page does not visibly rearrange itself
 * the moment the real content lands.
 */
export default function MasterConsoleLoading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading page">
      {/* Holds the top-of-window indicator for exactly as long as this
          fallback is what the user is looking at — see
          `components/layout/route-progress.tsx`. */}
      <RouteBusy />

      <div className="surface-card overflow-hidden">
        <Skeleton className="h-[3px] w-full rounded-none" />
        <div className="flex items-start gap-4 p-4 sm:p-5">
          <Skeleton className="size-10 shrink-0 rounded-lg" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-6 w-56" />
            <Skeleton className="h-4 w-full max-w-2xl" />
          </div>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {Array.from({ length: 5 }).map((_, index) => (
          <Skeleton key={index} className="h-28 rounded-card" />
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Skeleton className="h-72 rounded-card lg:col-span-2" />
        <Skeleton className="h-72 rounded-card" />
      </div>
    </div>
  );
}
