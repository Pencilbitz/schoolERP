'use client';

import Link from 'next/link';

import { LayoutGrid, UserCog } from '@/components/icons';
import type { AppIcon } from '@/components/icon-set';

import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { ReportingTab } from '@/features/staff/reporting/schema';
import { cn } from '@/lib/utils';

const TABS: { value: ReportingTab; label: string; icon: AppIcon }[] = [
  { value: 'bulk', label: 'Bulk mapping', icon: LayoutGrid },
  { value: 'individual', label: 'One by one', icon: UserCog },
];

/**
 * The two ways to map, as links rather than Radix triggers.
 *
 * The tab is in the URL for the same reason leave setup's is: each half is
 * something somebody bookmarks and lands on, and the server renders only the
 * one asked for. Both halves happen to read the same roster here, so the
 * saving is in the markup rather than the query — but the addressability is
 * the point either way.
 */
export function ReportingTabs({
  active,
  unmapped,
}: {
  active: ReportingTab;
  /** A pill on the bulk tab, so the gap announces itself before it is opened. */
  unmapped?: number;
}) {
  return (
    <Tabs value={active} className="w-full">
      <TabsList variant="line" className="w-full justify-start gap-1 sm:gap-4">
        {TABS.map(({ value, label, icon: Icon }) => (
          <TabsTrigger key={value} value={value} asChild>
            <Link
              href={
                value === 'bulk'
                  ? '/settings/staff-reporting-manager'
                  : `/settings/staff-reporting-manager?tab=${value}`
              }
              scroll={false}
              className="shrink-0 grow-0 px-1 sm:px-0.5"
            >
              <Icon className="size-4" aria-hidden />
              <span className="whitespace-nowrap">{label}</span>
              {value === 'bulk' && unmapped !== undefined && unmapped > 0 && (
                <span
                  className={cn(
                    'ml-0.5 rounded-full px-1.5 py-0.5 text-[0.6875rem] leading-none font-semibold tabular-nums',
                    'bg-warning-subtle text-warning-foreground',
                  )}
                >
                  {unmapped > 99 ? '99+' : unmapped}
                </span>
              )}
            </Link>
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}
