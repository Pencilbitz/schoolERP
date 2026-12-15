import { cn } from '@/lib/utils';

/**
 * One ratio against a limit — collected against demanded, marks entered against
 * expected, quota used against quota bought.
 *
 * A meter rather than a two-slice pie, which is the same information drawn as a
 * shape people compare badly. The severity is in the fill and the unfilled track
 * is a pale step of the same ramp, so "how far along" and "is that a problem"
 * are both readable in one glance across the whole bar.
 *
 * `invert` is what makes it honest across different questions. 90% of fees
 * collected is good and 90% of an SMS quota spent is not, and a component that
 * always turns red near the top would be wrong about one of them.
 */
interface MeterProps {
  label: string;
  /** 0..1. Values past 1 clamp the bar and are still stated in the caption. */
  ratio: number;
  /** The readout beside the label — "₹4.2L of ₹6L". */
  caption?: string;
  /** True when a HIGH ratio is the bad one (a quota), rather than the good one. */
  invert?: boolean;
  className?: string;
}

/** Severity bands. Same three steps in both directions; only the order flips. */
function severityOf(ratio: number, invert: boolean): 'good' | 'warn' | 'bad' {
  const pressure = invert ? ratio : 1 - ratio;
  if (pressure >= 0.7) return 'bad';
  if (pressure >= 0.35) return 'warn';
  return 'good';
}

const FILL = {
  good: 'bg-success',
  warn: 'bg-warning',
  bad: 'bg-destructive',
} as const;

const TRACK = {
  good: 'bg-success-subtle',
  warn: 'bg-warning-subtle',
  bad: 'bg-destructive-subtle',
} as const;

const INK = {
  good: 'text-success-strong',
  warn: 'text-warning-strong',
  bad: 'text-destructive',
} as const;

export function Meter({ label, ratio, caption, invert = false, className }: MeterProps) {
  const safe = Number.isFinite(ratio) ? Math.max(0, ratio) : 0;
  const severity = severityOf(Math.min(1, safe), invert);
  const percent = safe * 100;

  return (
    <div className={cn('space-y-1.5', className)}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate text-sm text-foreground">{label}</span>
        <span className={cn('shrink-0 text-sm font-semibold tabular-nums', INK[severity])}>
          {percent >= 999 ? '999+%' : `${percent.toFixed(percent < 10 && percent > 0 ? 1 : 0)}%`}
        </span>
      </div>

      <div
        data-keep-line=""
        className={cn('meter-track h-2 w-full overflow-hidden', TRACK[severity])}
        role="meter"
        aria-valuenow={Math.round(percent)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`${label}${caption ? `: ${caption}` : ''}`}
      >
        <div
          className={cn('h-full transition-[width]', FILL[severity])}
          style={{ width: `${Math.min(100, percent)}%` }}
        />
      </div>

      {caption && <p className="text-xs text-muted-foreground tabular-nums">{caption}</p>}
    </div>
  );
}
