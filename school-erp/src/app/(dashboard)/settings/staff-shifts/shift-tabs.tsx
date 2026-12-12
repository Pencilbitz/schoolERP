'use client';

import type { AppIcon } from '@/components/icon-set';
import Link from 'next/link';

import { Clock, UserCog } from '@/components/icons';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { ShiftTab } from './tabs';
import { cn } from '@/lib/utils';

const TABS: { value: ShiftTab; label: string; icon: AppIcon }[] = [
  { value: 'shifts', label: 'Shifts', icon: Clock },
  { value: 'roster', label: 'Who Works When', icon: UserCog },
];

/**
 * Anchors rather than Radix triggers, so each tab is a URL somebody can
 * bookmark and only the queries that tab needs ever run — the roster reads
 * every active employee, which is not a price worth paying to edit a time.
 */
export function ShiftTabs({
  active,
  counts,
}: {
  active: ShiftTab;
  /** A pill on the tab, so a gap announces itself before the tab is opened. */
  counts?: Partial<Record<ShiftTab, { value: number; tone?: 'warning' | 'muted' }>>;
}) {
  return (
    <Tabs value={active} className="w-full">
      <TabsList variant="line" className="w-full justify-start gap-1 sm:gap-4">
        {TABS.map(({ value, label, icon: Icon }) => {
          const count = counts?.[value];
          return (
            <TabsTrigger key={value} value={value} asChild>
              <Link
                href={value === 'shifts' ? '/settings/staff-shifts' : `/settings/staff-shifts?tab=${value}`}
                scroll={false}
                className="shrink-0 grow-0 px-1 sm:px-0.5"
              >
                <Icon className="size-4" aria-hidden />
                <span className="whitespace-nowrap">{label}</span>
                {count && count.value > 0 && (
                  <span
                    className={cn(
                      'ml-0.5 rounded-full px-1.5 py-0.5 text-[0.6875rem] leading-none font-semibold tabular-nums',
                      count.tone === 'warning'
                        ? 'bg-warning-subtle text-warning-foreground'
                        : active === value
                          ? 'bg-primary-subtle text-primary-subtle-foreground'
                          : 'bg-muted text-muted-foreground',
                    )}
                  >
                    {count.value > 99 ? '99+' : count.value}
                  </span>
                )}
              </Link>
            </TabsTrigger>
          );
        })}
      </TabsList>
    </Tabs>
  );
}
