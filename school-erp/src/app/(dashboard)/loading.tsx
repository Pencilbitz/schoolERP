import { RouteBusy } from '@/components/layout/route-progress';
import { Skeleton } from '@/components/ui/skeleton';

/** Shown while a dashboard route's server components resolve. */
export default function DashboardLoading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading page">
      {/* Holds the top-of-window indicator for exactly as long as this
          fallback is what the user is looking at — see
          `components/layout/route-progress.tsx`. */}
      <RouteBusy />
      <div className="space-y-2">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-fill-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <Skeleton key={index} className="h-28" />
        ))}
      </div>
      <Skeleton className="h-80" />
    </div>
  );
}
