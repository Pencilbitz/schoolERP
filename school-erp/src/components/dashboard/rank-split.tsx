import { ArrowDownRight, ArrowUpRight, Trophy, TriangleAlert } from '@/components/icon-set';
import Link from 'next/link';

import { cn } from '@/lib/utils';
import type { RankRow, Ranking } from '@/features/dashboard/analysis';

/**
 * The two ends of a ranking, and nothing in the middle.
 *
 * ── Why the middle is thrown away ───────────────────────────────────────────
 * A head does not open a dashboard to learn that most classes are about
 * average. They open it to find the one that is not. A full bar list of
 * twenty-four sections is the correct chart and the wrong instrument: it
 * answers "how is every class doing" at the cost of never answering "which
 * class do I need to do something about this morning", because the reader has
 * to scan the whole list to find the ends of it.
 *
 * So this draws three at the top and three at the bottom, each against the
 * school's own line. The full list still exists on the module dashboard, and
 * the panel links to it.
 *
 * ── Distance from the average, not the raw figure alone ─────────────────────
 * "Grade 6 — 84.1%" is a fact. "Grade 6 — 84.1%, 6.8 points under the school"
 * is a finding. The second is what makes the bottom half worth having, and it
 * is why `Ranking` carries an average at all.
 */

interface RankSplitProps {
  ranking: Ranking;
  /** Server component, so a plain formatter is fine — nothing is serialised. */
  format: (value: number) => string;
  /** The unit a gap from the average is stated in. */
  gap?: (delta: number) => string;
  topLabel?: string;
  bottomLabel?: string;
  /** True when a LOW score is the problem — flips which end wears the warning. */
  higherIsBetter?: boolean;
}

export function RankSplit({
  ranking,
  format,
  gap,
  topLabel = 'Performing best',
  bottomLabel = 'Needs attention',
  higherIsBetter = true,
}: RankSplitProps) {
  return (
    <div className="space-y-4">
      <Half
        eyebrow={topLabel}
        icon={Trophy}
        iconClassName="text-success-strong"
        rows={ranking.top}
        average={ranking.average}
        format={format}
        gap={gap}
        good={higherIsBetter}
      />
      <div className="border-t border-border/50 pt-4">
        <Half
          eyebrow={bottomLabel}
          icon={TriangleAlert}
          iconClassName="text-warning-foreground"
          rows={ranking.bottom}
          average={ranking.average}
          format={format}
          gap={gap}
          good={!higherIsBetter}
        />
      </div>
    </div>
  );
}

function Half({
  eyebrow,
  icon: Icon,
  iconClassName,
  rows,
  average,
  format,
  gap,
  good,
}: {
  eyebrow: string;
  icon: typeof Trophy;
  iconClassName: string;
  rows: RankRow[];
  average: number | null;
  format: (value: number) => string;
  gap?: (delta: number) => string;
  good: boolean;
}) {
  return (
    <div>
      <p className="eyebrow mb-2 flex items-center gap-1.5">
        <Icon className={cn('size-3.5', iconClassName)} aria-hidden />
        {eyebrow}
      </p>

      <ul className="space-y-0.5">
        {rows.map((row, index) => {
          const delta = average === null ? null : row.value - average;

          const body = (
            <>
              <span className="w-4 shrink-0 text-xs font-medium text-muted-foreground tabular-nums">
                {index + 1}
              </span>

              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-foreground">{row.label}</span>
                {row.hint && (
                  <span className="block truncate text-xs text-muted-foreground">{row.hint}</span>
                )}
              </span>

              <span className="shrink-0 text-right">
                <span className="block text-sm font-semibold tabular-nums">
                  {format(row.value)}
                </span>
                {delta !== null && Math.abs(delta) >= 0.05 && (
                  <span
                    className={cn(
                      'flex items-center justify-end gap-0.5 text-[0.6875rem] tabular-nums',
                      good ? 'text-success-strong' : 'text-warning-foreground',
                    )}
                  >
                    {delta > 0 ? (
                      <ArrowUpRight className="size-3" aria-hidden />
                    ) : (
                      <ArrowDownRight className="size-3" aria-hidden />
                    )}
                    {gap ? gap(Math.abs(delta)) : format(Math.abs(delta))}
                  </span>
                )}
              </span>
            </>
          );

          return (
            <li key={row.label}>
              {row.href ? (
                <Link
                  href={row.href}
                  prefetch={false}
                  className="-mx-2 flex items-center gap-2.5 rounded-md px-2 py-1.5 transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  {body}
                </Link>
              ) : (
                <div className="flex items-center gap-2.5 py-1.5">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
