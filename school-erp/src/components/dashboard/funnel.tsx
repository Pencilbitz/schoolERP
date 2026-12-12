import Link from 'next/link';

import { cn } from '@/lib/utils';
import { ordinalRamp, vizColor } from './palette';

export interface FunnelStage {
  label: string;
  value: number;
  href?: string;
}

interface FunnelProps {
  /** In pipeline order, first stage first. The order IS the data here. */
  stages: FunnelStage[];
  format: (value: number) => string;
  /**
   * What each bar is a share of. Defaults to the first stage, which is what
   * makes the bars read as a funnel — every later stage is a fraction of what
   * came in, not of the biggest stage.
   */
  baseline?: number;
  className?: string;
}

/**
 * The stage funnel — an admission pipeline, an approval chain.
 *
 * Coloured from the single-hue ordinal ramp, light to dark, and never from the
 * categorical palette. Six unrelated hues on five ordered stages throws away the
 * one fact the reader needs most: that Evaluation comes after Registration.
 * Darkening as the pipeline narrows also puts the visual weight where the school
 * has the most invested.
 *
 * The percentage beside each stage is against the FIRST stage, not against the
 * one before it. "38% of enquiries reached evaluation" is a sentence a head of
 * admissions can act on; "82% of registrations reached evaluation" is one they
 * have to do arithmetic on to compare with last year.
 */
export function Funnel({ stages, format, baseline, className }: FunnelProps) {
  if (stages.length === 0) return null;

  const base = baseline ?? stages[0].value;
  const ramp = ordinalRamp(stages.length);

  return (
    <ol className={cn('space-y-2.5', className)}>
      {stages.map((stage, index) => {
        const share = base > 0 ? (stage.value / base) * 100 : 0;
        const colour = vizColor(ramp[index]);

        const content = (
          <>
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate text-sm text-foreground">{stage.label}</span>
              <span className="flex shrink-0 items-baseline gap-2">
                <span className="text-sm font-semibold tabular-nums">{format(stage.value)}</span>
                {/* The share is stated, not left to the bar's length — the pale
                    end of the ramp sits under 3:1 on a light ground, so nothing
                    here may be reachable by looking at the colour alone. */}
                <span className="w-10 text-right text-xs text-muted-foreground tabular-nums">
                  {index === 0 ? '—' : `${Math.round(share)}%`}
                </span>
              </span>
            </div>
            <div className="mt-1 h-2.5 w-full rounded-full bg-muted/70">
              <div
                className="h-full rounded-r-[4px]"
                style={{
                  width: `${Math.max(share, stage.value > 0 ? 1.5 : 0)}%`,
                  backgroundColor: colour,
                }}
              />
            </div>
          </>
        );

        return (
          <li key={stage.label}>
            {stage.href ? (
              <Link
                href={stage.href}
                prefetch={false}
                className="-mx-2 block rounded-md px-2 py-1 transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                {content}
              </Link>
            ) : (
              content
            )}
          </li>
        );
      })}
    </ol>
  );
}
