import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * The pieces the whole-school popups share — promote (0625) and undo (0626) —
 * so the two read as one pair: the same tiles across the top, the same way of
 * saying "1,240 students".
 */

export const plural = (n: number, one: string, many = `${one}s`) =>
  `${formatNumber(n)} ${n === 1 ? one : many}`;

const TALLY_TONES = {
  primary: 'border-primary/25 bg-primary-subtle/40',
  success: 'border-success/30 bg-success-subtle/40',
  warning: 'border-warning/40 bg-warning-subtle/60',
  destructive: 'border-destructive/30 bg-destructive-subtle/50',
  neutral: 'border-border bg-surface/60',
} as const;

export function Tally({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint: string;
  tone: keyof typeof TALLY_TONES;
}) {
  return (
    <div className={cn('min-w-0 rounded-lg border px-3.5 py-2.5', TALLY_TONES[tone])}>
      <p className="text-[0.6875rem] font-semibold tracking-wide text-muted-foreground uppercase">
        {label}
      </p>
      <p className="text-base font-semibold tabular-nums">{value}</p>
      <p className="truncate text-xs text-muted-foreground" title={hint}>
        {hint}
      </p>
    </div>
  );
}
