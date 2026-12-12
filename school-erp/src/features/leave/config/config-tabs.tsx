'use client';

import { CalendarClock, CalendarDays, CalendarOff, ShieldCheck, UserCog } from '@/components/icons';
import type { AppIcon } from '@/components/icon-set';
import Link from 'next/link';

import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { LeaveConfigTab } from '@/features/leave/config/tabs';
import { cn } from '@/lib/utils';

const TABS: { value: LeaveConfigTab; label: string; icon: AppIcon }[] = [
  { value: 'types', label: 'Leave Types', icon: CalendarOff },
  { value: 'assign', label: 'Assign Leave', icon: UserCog },
  { value: 'approvals', label: 'Approvals', icon: ShieldCheck },
  { value: 'compoff', label: 'Comp Off', icon: CalendarClock },
  { value: 'calendar', label: 'Leave Calendar', icon: CalendarDays },
];

/**
 * The one tab strip for leave setup.
 *
 * Anchors rather than Radix triggers, so each tab is a URL somebody can
 * bookmark and only the queries that tab needs ever run — the same reasoning
 * the staff-side workspace strip carries.
 */
export function LeaveConfigTabs({
  active,
  counts,
}: {
  active: LeaveConfigTab;
  /** A pill on the tab, so a gap announces itself before the tab is opened. */
  counts?: Partial<Record<LeaveConfigTab, { value: number; tone?: 'warning' | 'muted' }>>;
}) {
  return (
    <Tabs value={active} className="w-full">
      <TabsList
        variant="line"
        className="w-full justify-start gap-1 overflow-x-auto sm:gap-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {TABS.map(({ value, label, icon: Icon }) => {
          const count = counts?.[value];
          return (
            <TabsTrigger key={value} value={value} asChild>
              <Link
                href={value === 'types' ? '/settings/leave' : `/settings/leave?tab=${value}`}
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
