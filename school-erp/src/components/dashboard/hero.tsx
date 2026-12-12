import type { AppIcon } from '@/components/icon-set';
import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

/**
 * The one number a dashboard leads with.
 *
 * Exactly one per screen — that is the whole mechanism. A hero figure works
 * because it is the only thing at that size, so the eye lands on it before it
 * reads anything; two of them is a screen with no lead at all, and nine tiles at
 * 3rem is a wall.
 *
 * Which number gets the slot is a decision about the module, not a layout
 * choice: it should be the figure the person opening this screen came to check.
 * Fees leads on what has come in, Attendance on who is in today, Inventory on
 * what the stock is worth.
 *
 * The supporting facts beside it are deliberately small and plain. They are the
 * context that makes the lead figure mean something — the year it covers, what it
 * was last month, how much of it is still outstanding — and the moment they grow
 * a colour or a border they start competing with it.
 */

const CROWN = {
  primary: 'var(--primary)',
  success: 'var(--success)',
  warning: 'var(--warning)',
  info: 'var(--info)',
  destructive: 'var(--destructive)',
  neutral: 'var(--border)',
} as const;

export interface HeroFact {
  label: string;
  value: ReactNode;
}

interface DashHeroProps {
  /** Sentence case, no trailing colon — "Collected this year". */
  label: string;
  value: ReactNode;
  /** One line under the figure: the period, the caveat, what it excludes. */
  caption?: ReactNode;
  icon?: AppIcon;
  tone?: keyof typeof CROWN;
  /** Up to four short label/value pairs down the right-hand side. */
  facts?: HeroFact[];
  /** A chart, a meter, or a button block. Replaces `facts` when both are given. */
  aside?: ReactNode;
  className?: string;
}

export function DashHero({
  label,
  value,
  caption,
  icon: Icon,
  tone = 'primary',
  facts,
  aside,
  className,
}: DashHeroProps) {
  return (
    <section
      className={cn('glass glass-crown glass-wash relative overflow-hidden', className)}
      style={{ '--crown': CROWN[tone] } as React.CSSProperties}
      aria-label={label}
    >
      <div className="flex flex-col gap-6 p-5 lg:flex-row lg:items-center lg:justify-between lg:gap-10">
        <div className="min-w-0">
          <p className="eyebrow flex items-center gap-2">
            {Icon && <Icon className="size-3.5 shrink-0" aria-hidden />}
            {label}
          </p>
          <p className="hero-figure mt-2 text-foreground">{value}</p>
          {caption && (
            <p className="mt-2 max-w-xl text-sm text-muted-foreground">{caption}</p>
          )}
        </div>

        {aside ? (
          <div className="w-full shrink-0 lg:max-w-sm">{aside}</div>
        ) : (
          facts &&
          facts.length > 0 && (
            <dl
              className={cn(
                'grid shrink-0 gap-x-8 gap-y-3',
                facts.length > 2 ? 'grid-cols-2' : 'grid-cols-1 sm:grid-cols-2',
              )}
            >
              {facts.map((fact) => (
                <div key={fact.label} className="min-w-0">
                  <dt className="truncate text-xs text-muted-foreground">{fact.label}</dt>
                  <dd className="mt-0.5 text-base leading-none font-semibold tabular-nums">
                    {fact.value}
                  </dd>
                </div>
              ))}
            </dl>
          )
        )}
      </div>
    </section>
  );
}
