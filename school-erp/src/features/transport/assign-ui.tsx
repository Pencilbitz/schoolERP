'use client';

import type { AppIcon } from '@/components/icon-set';

import { StatFace } from '@/components/shared/stat-card';
import { cn } from '@/lib/utils';

/**
 * The tile the transport screens use everywhere: a tinted icon box, a small
 * label and one bold figure. Shared by the student and staff assign screens so
 * the two cannot drift apart — they sit behind the same list and a person
 * moving between them should not be able to tell they are different pages.
 */
export const TILE_COLOURS = {
  emerald: 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600',
  blue: 'bg-blue-100 dark:bg-blue-950/60 text-blue-600',
  purple: 'bg-purple-100 dark:bg-purple-950/60 text-purple-600',
  orange: 'bg-orange-100 dark:bg-orange-950/60 text-orange-600',
  cyan: 'bg-cyan-100 dark:bg-cyan-950/60 text-cyan-600',
  rose: 'bg-rose-100 dark:bg-rose-950/60 text-rose-600',
} as const;

export function StatTile({
  icon: Icon,
  colour,
  label,
  value,
  hint,
  mono,
  big,
}: {
  icon: AppIcon;
  colour: keyof typeof TILE_COLOURS;
  label: string;
  value: string;
  hint?: string | null;
  mono?: boolean;
  big?: boolean;
}) {
  return (
    <StatFace
      icon={<Icon />}
      chip={TILE_COLOURS[colour]}
      label={label}
      value={<span title={value}>{value}</span>}
      valueClassName={cn(!big && 'text-sm', mono && 'font-mono')}
      hint={hint ? <span className="font-mono">{hint}</span> : undefined}
    />
  );
}
