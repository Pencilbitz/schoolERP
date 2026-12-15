'use client';

import { AlertTriangle, Inbox, Loader2, type AppIcon } from '@/components/icon-set';
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

/* -------------------------------------------------------------------------- */
/* Empty                                                                       */
/* -------------------------------------------------------------------------- */

interface EmptyStateProps {
  icon?: AppIcon;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}

/**
 * The dashed border is gone deliberately. A dashed box says "drop something
 * here"; an empty list is not a drop target, it is a surface with nothing on it
 * yet. So it is drawn as the same surface as a populated one, just quieter.
 */
export function EmptyState({
  icon: Icon = Inbox,
  title,
  description,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex min-w-0 flex-col items-center justify-center gap-3 rounded-card border border-card-border bg-card px-4 py-9 text-center sm:px-6 sm:py-12',
        className,
      )}
    >
      <div className="flex size-11 items-center justify-center rounded-lg bg-muted">
        <Icon className="size-5 text-muted-foreground" aria-hidden />
      </div>
      <div className="min-w-0 space-y-1 break-words">
        <p className="text-base leading-snug font-semibold text-foreground">{title}</p>
        {description && (
          <p className="mx-auto max-w-sm text-sm text-muted-foreground">{description}</p>
        )}
      </div>
      {action}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Error                                                                       */
/* -------------------------------------------------------------------------- */

interface ErrorStateProps {
  title?: string;
  description?: string;
  onRetry?: () => void;
  className?: string;
}

export function ErrorState({
  title = 'Could not load this page',
  description = 'Try again in a moment.',
  onRetry,
  className,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center justify-center gap-3 rounded-card border border-destructive/25 bg-destructive-subtle px-6 py-10 text-center',
        className,
      )}
    >
      <div className="flex size-10 items-center justify-center rounded-md bg-destructive-subtle">
        <AlertTriangle className="size-5 text-destructive" aria-hidden />
      </div>
      <div className="space-y-1">
        <p className="text-sm font-semibold text-foreground">{title}</p>
        <p className="mx-auto max-w-sm text-sm text-muted-foreground">{description}</p>
      </div>
      {onRetry && (
        <Button variant="outline" size="sm" className="min-h-11" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Loading                                                                     */
/* -------------------------------------------------------------------------- */

export function LoadingState({ label = 'Loading…' }: { label?: string }) {
  return (
    <div role="status" className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
      <Loader2 className="size-4 animate-spin text-primary-strong" aria-hidden />
      <span>{label}</span>
    </div>
  );
}

/**
 * Shaped like the table it stands in for — a header strip over hairline-
 * separated rows — so the page does not jump when the real rows arrive.
 */
export function TableSkeleton({
  rows = 6,
  columns = 5,
  className,
}: {
  rows?: number;
  columns?: number;
  className?: string;
}) {
  return (
    <div
      className={cn('surface-card overflow-hidden', className)}
      aria-busy="true"
      aria-label="Loading table"
    >
      <div className="flex h-11 items-center gap-4 border-b-2 border-gold bg-gold-wash px-4">
        {Array.from({ length: columns }).map((_, i) => (
          <Skeleton key={i} className={cn('h-2.5 flex-1', i === 0 && 'max-w-[4rem]')} />
        ))}
      </div>
      {Array.from({ length: rows }).map((_, rowIndex) => (
        <div
          key={rowIndex}
          className="flex items-center gap-4 border-b border-border/70 px-4 py-4 last:border-0"
        >
          {Array.from({ length: columns }).map((_, colIndex) => (
            <Skeleton
              key={colIndex}
              className={cn('h-3.5 flex-1', colIndex === 0 && 'max-w-[4rem]')}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

export function CardsSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="surface-card space-y-3 p-5">
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-3 w-3/4" />
          <Skeleton className="h-3 w-2/3" />
        </div>
      ))}
    </div>
  );
}
