import Link from 'next/link';
import type { AppIcon } from '@/components/icon-set';

import { cn } from '@/lib/utils';
import { ORDINAL_5, ordinalRamp, vizColor } from './palette';

/**
 * The tapering funnel: ordered stages, each drawn at the width of its own count.
 *
 * ── Why the shape, when `Funnel` already exists ────────────────────────────
 * `Funnel` is the honest reading — parallel bars off a common baseline, where
 * two stages can actually be compared. This is the *picture* of a pipeline: it
 * narrows, and the narrowing is the message. Use it where the audience is being
 * shown the season at a glance and the numbers are printed anyway; use `Funnel`
 * where somebody has to work out which stage is leaking.
 *
 * The count and the share are written on every stage for exactly that reason —
 * a trapezoid's width is not a quantity anybody can read off, so nothing here
 * depends on it.
 *
 * ── Ordinal colour, not categorical ────────────────────────────────────────
 * The stages have an order, so they take the single-hue ordinal ramp light to
 * dark. Six unrelated hues would throw away the one thing the reader needs —
 * that Confirmed comes after Evaluation. See `palette.ts`.
 */

export interface PipelineStage {
  label: string;
  value: number;
  icon?: AppIcon;
  href?: string;
}

interface PipelineFunnelProps {
  stages: PipelineStage[];
  format: (value: number) => string;
  /**
   * What every share is a share OF. Defaults to the first stage — the funnel's
   * mouth — so "26%" means "of everything that came in" rather than "of the
   * stage above", which are different numbers and are constantly confused.
   */
  baseline?: number;
  className?: string;
}

/** The narrowest a stage may be drawn, so a zero row is still a readable band. */
const MIN_WIDTH = 34;

export function PipelineFunnel({ stages, format, baseline, className }: PipelineFunnelProps) {
  if (stages.length === 0) return null;

  const top = baseline ?? stages[0]?.value ?? 0;
  const ramp = ordinalRamp(stages.length);

  return (
    <ol className={cn('space-y-1', className)}>
      {stages.map((stage, index) => {
        const share = top > 0 ? stage.value / top : 0;
        const width = MIN_WIDTH + share * (100 - MIN_WIDTH);
        const Icon = stage.icon;

        // The dark end of the ramp needs light ink on it; the pale end does not.
        const invertInk = index >= Math.ceil(stages.length / 2);

        const body = (
          <div
            // The taper: each band is clipped to a trapezoid that meets the one
            // below it, so the stack reads as one funnel rather than a pile of
            // separate bars.
            className="relative flex items-center gap-2 px-3 py-2.5"
            style={{
              width: `${width}%`,
              background: vizColor(ramp[index] ?? ORDINAL_5[2]),
              clipPath: 'polygon(0 0, 100% 0, calc(100% - 10px) 100%, 10px 100%)',
            }}
          >
            {Icon && (
              <Icon
                className={cn('size-4 shrink-0', invertInk ? 'text-white/90' : 'text-black/70')}
                aria-hidden
              />
            )}
            <span
              className={cn(
                'min-w-0 flex-1 truncate text-sm font-medium',
                invertInk ? 'text-white' : 'text-black/85',
              )}
            >
              {stage.label}
            </span>
            <span
              className={cn(
                'shrink-0 text-sm font-semibold tabular-nums',
                invertInk ? 'text-white' : 'text-black/85',
              )}
            >
              {format(stage.value)}
            </span>
          </div>
        );

        return (
          <li key={stage.label} className="flex items-center gap-3">
            {stage.href ? (
              <Link
                href={stage.href}
                prefetch={false}
                className="block min-w-0 flex-1 rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                {body}
              </Link>
            ) : (
              <div className="min-w-0 flex-1">{body}</div>
            )}
            <span className="w-12 shrink-0 text-right text-xs text-muted-foreground tabular-nums">
              {index === 0 ? '—' : `${Math.round(share * 100)}%`}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
