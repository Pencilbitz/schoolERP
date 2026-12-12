import { CheckCircle2, CircleDashed, CircleSlash, Clock, MinusCircle } from '@/components/icon-set';

import { cn } from '@/lib/utils';
import { CHROME, STATUS, vizColor } from './palette';

/**
 * The states a register can be in — present, absent, late, on leave, holiday.
 *
 * Status colours are reserved: none of these four may ever stand in for "series
 * 4", and no categorical slot may stand in for a state. They also never carry
 * meaning alone. Two of them sit under 3:1 on a light ground, and more
 * fundamentally a reader who cannot separate amber from orange must still be able
 * to tell "late" from "absent" — so every state ships with its own glyph and its
 * own word, and the colour is the thing that makes them findable rather than the
 * thing that makes them legible.
 *
 * The icon is chosen here rather than passed in, which is what guarantees that
 * pairing at every call site.
 */
export type SplitState = 'present' | 'absent' | 'late' | 'leave' | 'holiday';

const STATES = {
  present: { label: 'Present', icon: CheckCircle2, slot: STATUS.good, ink: 'text-success-strong' },
  absent: { label: 'Absent', icon: CircleSlash, slot: STATUS.critical, ink: 'text-destructive' },
  late: { label: 'Late', icon: Clock, slot: STATUS.warning, ink: 'text-warning-strong' },
  leave: { label: 'On leave', icon: MinusCircle, slot: STATUS.serious, ink: 'text-warning-strong' },
  holiday: { label: 'Holiday', icon: CircleDashed, slot: { light: '#8a8a86', dark: '#8a8a86' }, ink: 'text-muted-foreground' },
} as const satisfies Record<SplitState, unknown>;

export const SPLIT_STATE_LABELS: Record<SplitState, string> = {
  present: STATES.present.label,
  absent: STATES.absent.label,
  late: STATES.late.label,
  leave: STATES.leave.label,
  holiday: STATES.holiday.label,
};

interface StatusSplitProps {
  counts: Partial<Record<SplitState, number>>;
  /** Hides states with no rows, so an ordinary day is not four empty tiles. */
  hideEmpty?: boolean;
  className?: string;
}

export function StatusSplit({ counts, hideEmpty = true, className }: StatusSplitProps) {
  const order: SplitState[] = ['present', 'absent', 'late', 'leave', 'holiday'];
  const rows = order
    .map((state) => ({ state, value: counts[state] ?? 0 }))
    .filter((row) => !hideEmpty || row.value > 0);

  const total = rows.reduce((sum, row) => sum + row.value, 0);

  if (total === 0) {
    return (
      <p className={cn('text-sm text-muted-foreground', className)}>
        Nothing marked yet. The split appears once the register is filled in.
      </p>
    );
  }

  return (
    <div className={cn('space-y-3', className)}>
      {/* One bar, so the shape of the day is readable before any number is. The
          2px separators are the well's own colour showing through the gap. */}
      <div
        className="flex h-2.5 gap-0.5 overflow-hidden rounded-full"
        style={{ backgroundColor: CHROME.well }}
        role="img"
        aria-label={rows.map((row) => `${SPLIT_STATE_LABELS[row.state]} ${row.value}`).join(', ')}
      >
        {rows.map((row) => (
          <span
            key={row.state}
            className="h-full shrink-0"
            style={{
              width: `${(row.value / total) * 100}%`,
              backgroundColor: vizColor(STATES[row.state].slot),
            }}
          />
        ))}
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
        {rows.map((row) => {
          const state = STATES[row.state];
          const Icon = state.icon;
          return (
            <div key={row.state} className="min-w-0">
              <dt className={cn('flex items-center gap-1.5 text-xs font-medium', state.ink)}>
                <Icon className="size-3.5 shrink-0" aria-hidden />
                <span className="truncate">{state.label}</span>
              </dt>
              <dd className="mt-0.5 flex items-baseline gap-1.5">
                <span className="text-lg leading-none font-semibold [font-variant-numeric:proportional-nums]">
                  {row.value.toLocaleString('en-IN')}
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {Math.round((row.value / total) * 100)}%
                </span>
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}
