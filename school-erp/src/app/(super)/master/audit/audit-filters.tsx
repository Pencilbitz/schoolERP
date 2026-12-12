'use client';

import { FilterBar, useListQuery, type FilterOption } from '@/components/console/list-filters';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { ActorScope } from '@/features/platform/audit/queries';

const RANGES = [7, 30, 90] as const;

/**
 * The audit list's controls.
 *
 * Two of them are not ordinary filters and are therefore not in the FilterBar:
 *
 *  * Actor scope is a MODE, not a narrowing. "Operators" and "everyone" answer
 *    different questions and one of them returns two orders of magnitude more
 *    rows, so it reads as a pair of buttons rather than a dropdown that looks
 *    like the others.
 *  * The date range changes what the server queries at all — the row cap is
 *    applied after it — so it belongs next to the scope, where its effect on
 *    completeness is visible.
 */
export function AuditFilterBar({
  actions,
  schools,
  actorScope,
  days,
}: {
  actions: FilterOption[];
  schools: FilterOption[];
  actorScope: ActorScope;
  days: number;
}) {
  const { set } = useListQuery();

  return (
    <FilterBar
      searchPlaceholder="Search summary, entity or actor…"
      filters={[
        { key: 'action', label: 'Action', options: actions },
        { key: 'school', label: 'School', options: schools },
      ]}
      trailing={
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border p-0.5" role="group" aria-label="Actor scope">
            {(
              [
                ['operators', 'Platform'],
                ['everyone', 'Everyone'],
              ] as const
            ).map(([value, label]) => (
              <Button
                key={value}
                size="sm"
                variant="ghost"
                aria-pressed={actorScope === value}
                onClick={() => set('actor', value === 'operators' ? null : value)}
                className={cn(
                  'h-7 px-2.5 text-xs',
                  actorScope === value && 'bg-accent text-accent-foreground',
                )}
              >
                {label}
              </Button>
            ))}
          </div>

          <div className="flex rounded-lg border p-0.5" role="group" aria-label="Date range">
            {RANGES.map((range) => (
              <Button
                key={range}
                size="sm"
                variant="ghost"
                aria-pressed={days === range}
                onClick={() => set('days', range === 30 ? null : String(range))}
                className={cn('h-7 px-2.5 text-xs', days === range && 'bg-accent text-accent-foreground')}
              >
                {range}d
              </Button>
            ))}
          </div>
        </div>
      }
    />
  );
}
