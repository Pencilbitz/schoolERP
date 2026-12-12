'use client';

import { cn } from '@/lib/utils';
import { formatNumber } from '@/lib/format';

interface QuotaMeterProps {
  label: string;
  used: number;
  /** Null or undefined means unlimited — no bar, no false ceiling. */
  limit: number | null | undefined;
  unit?: string;
  hint?: string;
  className?: string;
}

/**
 * Usage against an entitlement.
 *
 * Deliberately renders nothing bar-shaped when there is no limit: a full-width
 * green bar for an unlimited plan reads as "at capacity" at a glance, which is
 * the opposite of the truth.
 */
export function QuotaMeter({ label, used, limit, unit, hint, className }: QuotaMeterProps) {
  const unlimited = limit === null || limit === undefined || limit <= 0;
  const percent = unlimited ? null : Math.min(999, Math.round((used / limit) * 100));
  const suffix = unit ? ` ${unit}` : '';

  const tone =
    percent === null
      ? 'bg-muted-foreground/30'
      : percent >= 100
        ? 'bg-destructive'
        : percent >= 80
          ? 'bg-warning'
          : 'bg-primary';

  return (
    <div className={cn('space-y-1.5', className)}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate text-sm text-muted-foreground">{label}</span>
        <span className="shrink-0 text-sm font-medium tabular-nums">
          {formatNumber(Math.round(used))}
          {suffix}
          {unlimited ? (
            <span className="ml-1 text-xs font-normal text-muted-foreground">/ unlimited</span>
          ) : (
            <span className="ml-1 text-xs font-normal text-muted-foreground">
              / {formatNumber(limit)}
              {suffix}
            </span>
          )}
        </span>
      </div>

      {!unlimited && (
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
          <div
            role="progressbar"
            aria-valuenow={percent ?? 0}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={`${label} usage`}
            className={cn('h-full rounded-full transition-[width] duration-300', tone)}
            style={{ width: `${Math.min(percent ?? 0, 100)}%` }}
          />
        </div>
      )}

      {(hint || percent !== null) && (
        <p className="text-xs text-muted-foreground">
          {percent !== null && (
            <span
              className={cn(
                percent >= 100 && 'font-medium text-destructive',
                percent >= 80 && percent < 100 && 'font-medium text-warning-strong',
              )}
            >
              {percent}% used
            </span>
          )}
          {percent !== null && hint ? ' · ' : ''}
          {hint}
        </p>
      )}
    </div>
  );
}
