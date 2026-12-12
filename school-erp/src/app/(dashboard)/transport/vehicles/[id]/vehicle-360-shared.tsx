'use client';

import type { ReactNode } from 'react';
import type { AppIcon } from '@/components/icon-set';

import type { BusRider, Shift, TripStatus } from '@/features/transport/vehicle-360';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

/** The card every section of the 360 page sits in. */
export function Panel({
  title,
  description,
  icon: Icon,
  actions,
  children,
  className,
  bodyClassName,
}: {
  title: string;
  description?: string;
  icon?: AppIcon;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section
      className={cn(
        'overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]',
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          {Icon && (
            <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary-strong">
              <Icon className="size-4" />
            </div>
          )}
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-foreground">{title}</h2>
            {description && <p className="text-[11px] text-muted-foreground">{description}</p>}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      <div className={cn('p-4', bodyClassName)}>{children}</div>
    </section>
  );
}

/** A label over a value, for fact strips. */
export function Fact({
  label,
  value,
  hint,
  mono,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  mono?: boolean;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
        {label}
      </dt>
      <dd className={cn('mt-0.5 truncate text-xs font-semibold text-foreground', mono && 'font-mono')}>
        {value}
      </dd>
      {hint && <dd className="truncate text-[10px] text-muted-foreground">{hint}</dd>}
    </div>
  );
}

export const SHIFT_LABELS: Record<Shift, string> = {
  morning: 'Morning pick-up',
  afternoon: 'Afternoon drop',
  evening: 'Evening drop',
};

export const TRIP_STATUS_LABELS: Record<TripStatus, string> = {
  scheduled: 'Scheduled',
  started: 'On the road',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export const TRIP_STATUS_VARIANT: Record<
  TripStatus,
  'info' | 'warning' | 'success' | 'destructive'
> = {
  scheduled: 'info',
  started: 'warning',
  completed: 'success',
  cancelled: 'destructive',
};

export const DIRECTION_LABELS: Record<BusRider['direction'], string> = {
  pickup: 'Pick-up only',
  drop: 'Drop only',
  both: 'Both ways',
};

/** `07:20:00` → `07:20`; a timestamp → `7:20 AM` on the school clock. */
export function clock(value: string | null | undefined): string {
  if (!value) return '—';
  if (/^\d{2}:\d{2}/.test(value) && value.length <= 8) return value.slice(0, 5);
  return formatDate(value, 'h:mm a');
}

/** Minutes between two timestamps, or null when either end is missing. */
export function minutesBetween(start: string | null, end: string | null): number | null {
  if (!start || !end) return null;
  const ms = new Date(end).getTime() - new Date(start).getTime();
  return Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 60_000) : null;
}

export function formatDuration(minutes: number | null): string {
  if (minutes === null) return '—';
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function initialsOf(name: string): string {
  const parts = name.split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}
