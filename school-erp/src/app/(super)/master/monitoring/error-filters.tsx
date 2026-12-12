'use client';

import { FilterBar, useListQuery, type FilterOption } from '@/components/console/list-filters';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { AppErrorSource } from '@/types/database';

const RANGES = [1, 7, 30] as const;

/**
 * The error list's controls.
 *
 * Source is a row of buttons rather than a dropdown because it is a mode, not
 * a narrowing: a render that blew up in the browser, a server action that
 * reported its own failure and a crash on a parent's phone are different
 * animals, and looking at one is a deliberate choice rather than a filter you
 * forget you left on.
 */
export function ErrorFilterBar({
  schools,
  surfaces,
  source,
  days,
}: {
  schools: FilterOption[];
  /**
   * Where in the product, from `context.boundary`. A dropdown rather than more
   * buttons: there are ten of these against the source's three, and the row of
   * buttons is already as wide as it can be on a laptop.
   */
  surfaces: FilterOption[];
  source: AppErrorSource | 'all';
  days: number;
}) {
  const { set } = useListQuery();

  return (
    <FilterBar
      searchPlaceholder="Search message, route or reference…"
      filters={[
        /*
         * `allLabel` on both, because the default is `All ${label.toLowerCase()}`
         * and that renders "All school" / "All surface" — the singular, which
         * reads as a truncation rather than as a choice. The School one has said
         * "All school" since this bar was written; it is one word, in the line
         * being edited anyway.
         */
        { key: 'school', label: 'School', options: schools, allLabel: 'All schools' },
        { key: 'surface', label: 'Surface', options: surfaces, allLabel: 'All surfaces' },
      ]}
      trailing={
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border p-0.5" role="group" aria-label="Where it failed">
            {(
              [
                ['all', 'All'],
                ['client', 'Browser'],
                ['server', 'Server'],
                // 0604. 'App' rather than 'Mobile' because that is the word a
                // school uses: "it works on the website but not in the app".
                ['mobile', 'App'],
              ] as const
            ).map(([value, label]) => (
              <Button
                key={value}
                size="sm"
                variant="ghost"
                aria-pressed={source === value}
                onClick={() => set('source', value === 'all' ? null : value)}
                className={cn(
                  'h-7 px-2.5 text-xs',
                  source === value && 'bg-accent text-accent-foreground',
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
                onClick={() => set('days', range === 7 ? null : String(range))}
                className={cn(
                  'h-7 px-2.5 text-xs',
                  days === range && 'bg-accent text-accent-foreground',
                )}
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
