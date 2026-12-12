import { RouteBusy } from '@/components/layout/route-progress';
import { Skeleton } from '@/components/ui/skeleton';

/**
 * Shown while a parent-portal route's server components resolve.
 *
 * The portal's pages read a family's children, their fees and their attendance
 * — several round trips before anything can be painted — and without a boundary
 * here the browser sat on the previous screen for all of them, which reads as a
 * tap that did nothing. The shape mirrors what actually arrives: a heading, a
 * row of summary tiles, then a panel.
 */
export default function ParentPortalLoading() {
  return (
    <div className="space-y-4 sm:space-y-5" aria-busy="true" aria-label="Loading page">
      {/* Holds the top-of-window indicator for exactly as long as this
          fallback is what the user is looking at — see
          `components/layout/route-progress.tsx`. */}
      <RouteBusy />
      <div className="space-y-2 rounded-card border border-card-border bg-card p-4 sm:p-6">
        <Skeleton className="h-7 w-56 max-w-full" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-fill-3">
        {Array.from({ length: 3 }).map((_, index) => (
          <Skeleton key={index} className="h-28" />
        ))}
      </div>
      <Skeleton className="h-72" />
    </div>
  );
}
