'use client';

import type { AppIcon } from '@/components/icon-set';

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
    <div className="p-4 border border-border/80 bg-card rounded-none shadow-xs flex items-center gap-3">
      <div
        className={cn(
          'size-11 rounded-xl flex items-center justify-center shrink-0',
          TILE_COLOURS[colour],
        )}
      >
        <Icon className="size-5" />
      </div>
      <div className="min-w-0">
        <div className="text-[11px] text-muted-foreground font-semibold truncate">{label}</div>
        <div
          className={cn(
            'font-extrabold text-foreground truncate',
            big ? 'text-lg tabular-nums tracking-tight' : 'text-xs',
            mono && 'font-mono',
          )}
          title={value}
        >
          {value}
        </div>
        {hint && <div className="text-[10px] text-muted-foreground font-mono">{hint}</div>}
      </div>
    </div>
  );
}
