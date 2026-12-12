import { CircleCheck, Info, TriangleAlert, Siren } from '@/components/icon-set';
import Link from 'next/link';

import { cn } from '@/lib/utils';
import type { Insight, InsightTone } from '@/features/dashboard/analysis';

/**
 * The findings panel — what the charts beside it actually say.
 *
 * A dashboard full of correct charts still leaves the reader doing the reading.
 * Every sentence here is arithmetic the page has already done on figures that
 * are on the screen anyway: which way the money moved, which section is behind
 * the school, how much of the allowance is gone. None of it costs a query.
 *
 * ── Tone is a claim, and it is made in words as well as in colour ───────────
 * Each row carries an icon whose SHAPE differs — a tick, a triangle, a siren —
 * because a reader who cannot separate green from amber still has to be able to
 * tell "this is fine" from "this is not". Colour reinforces; it never carries.
 */

const TONES: Record<InsightTone, { icon: typeof Info; className: string }> = {
  good: { icon: CircleCheck, className: 'text-success-strong' },
  warning: { icon: TriangleAlert, className: 'text-warning-foreground' },
  critical: { icon: Siren, className: 'text-destructive' },
  neutral: { icon: Info, className: 'text-muted-foreground' },
};

export function InsightList({ insights }: { insights: Insight[] }) {
  if (insights.length === 0) {
    return (
      <p className="py-6 text-center text-sm text-muted-foreground">
        Nothing stands out yet. Findings appear here as the term generates enough
        history to compare against.
      </p>
    );
  }

  return (
    <ul className="space-y-2.5">
      {insights.map((insight) => {
        const { icon: Icon, className } = TONES[insight.tone];

        const body = (
          <>
            <Icon className={cn('mt-0.5 size-4 shrink-0', className)} aria-hidden />
            <span className="min-w-0 text-sm leading-snug text-foreground">{insight.text}</span>
          </>
        );

        return (
          <li key={insight.id}>
            {insight.href ? (
              <Link
                href={insight.href}
                prefetch={false}
                className="-mx-2 flex items-start gap-2.5 rounded-md px-2 py-1.5 transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                {body}
              </Link>
            ) : (
              <span className="flex items-start gap-2.5 px-0 py-1.5">{body}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
