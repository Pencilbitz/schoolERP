import { AlertTriangle, Info, type AppIcon } from '@/components/icon-set';
import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

/**
 * A sentence the screen has to say before the button is pressed.
 *
 * Three of these sit on this page — same rank, same weight, so they are drawn
 * once rather than three times by hand. The tone carries the whole difference:
 * amber for "you are about to do something odd", red for "this deletes rows".
 */
const TONES = {
  warning: {
    box: 'border-warning/40 bg-warning-subtle/60',
    icon: 'text-warning-strong',
  },
  destructive: {
    box: 'border-destructive/30 bg-destructive-subtle/70',
    icon: 'text-destructive',
  },
  info: {
    box: 'border-info/30 bg-info-subtle/60',
    icon: 'text-info-strong',
  },
} as const;

export function Notice({
  tone = 'warning',
  icon: Icon,
  children,
  className,
}: {
  tone?: keyof typeof TONES;
  icon?: AppIcon;
  children: ReactNode;
  className?: string;
}) {
  const { box, icon } = TONES[tone];
  const Glyph = Icon ?? (tone === 'info' ? Info : AlertTriangle);

  return (
    <div
      className={cn(
        'flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-sm',
        box,
        className,
      )}
    >
      <Glyph className={cn('mt-0.5 size-4 shrink-0', icon)} aria-hidden />
      <div className="min-w-0 leading-relaxed text-foreground/90">{children}</div>
    </div>
  );
}
