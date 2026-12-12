'use client';

import { CalendarRange, Scale, Send, type AppIcon } from '@/components/icon-set';
import Link from 'next/link';

import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { LeaveTab } from '@/features/leave/tabs';
import { cn } from '@/lib/utils';

const TABS: { value: LeaveTab; label: string; icon: AppIcon }[] = [
  { value: 'overview', label: 'Staff Leave', icon: CalendarRange },
  { value: 'apply', label: 'Apply for Leave', icon: Send },
  { value: 'balances', label: 'Leave Balances', icon: Scale },
];

/**
 * The one tab strip for the staff leave workspace.
 *
 * Anchors rather than Radix triggers, because each tab is a different server
 * render: the panel below is built from the database for the active tab only,
 * so a tab IS a URL — linkable, bookmarkable, shareable — and only the queries
 * that tab needs ever run. `asChild` keeps Radix's roving focus and
 * `aria-selected` over real links.
 */
export function LeaveWorkspaceTabs({
  active,
  counts,
  available,
}: {
  active: LeaveTab;
  /** Shown as a pill on the tab, so a queue announces itself before it is opened. */
  counts?: Partial<Record<LeaveTab, number>>;
  /**
   * The tabs this login may open, or null for all of them.
   *
   * A tab it cannot open is dropped rather than drawn disabled: the Staff Leave
   * overview is the module's own screen, and a greyed-out tab on a page titled
   * Staff Leave invites the same click once a week for ever. What is left is a
   * coherent two-tab workspace — apply, and see what is left.
   */
  available?: readonly LeaveTab[] | null;
}) {
  const shown = available ? TABS.filter((tab) => available.includes(tab.value)) : TABS;

  return (
    <Tabs value={active} className="w-full">
      <TabsList
        variant="line"
        className="w-full justify-start gap-1 overflow-x-auto sm:gap-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {shown.map(({ value, label, icon: Icon }) => {
          const count = counts?.[value];
          return (
            <TabsTrigger key={value} value={value} asChild>
              <Link
                href={value === 'overview' ? '/staff/leave' : `/staff/leave?tab=${value}`}
                scroll={false}
                className="shrink-0 grow-0 px-1 sm:px-0.5"
              >
                <Icon className="size-4" aria-hidden />
                <span className="whitespace-nowrap">{label}</span>
                {count !== undefined && count > 0 && (
                  <span
                    className={cn(
                      'ml-0.5 rounded-full px-1.5 py-0.5 text-[0.6875rem] leading-none font-semibold tabular-nums',
                      active === value
                        ? 'bg-primary-subtle text-primary-subtle-foreground'
                        : 'bg-muted text-muted-foreground',
                    )}
                  >
                    {count > 99 ? '99+' : count}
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
