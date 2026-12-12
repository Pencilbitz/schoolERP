'use client';

import {
  Gauge,
  Headset,
  Inbox,
  ListChecks,
  TriangleAlert,
  UserRound,
  type AppIcon,
} from '@/components/icon-set';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';

import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DESK_TABS, type DeskTab } from '@/features/helpdesk/tabs';
import { cn } from '@/lib/utils';

const ICONS: Record<DeskTab, AppIcon> = {
  open: Headset,
  mine: UserRound,
  unassigned: Inbox,
  overdue: TriangleAlert,
  all: ListChecks,
  dashboard: Gauge,
};

/**
 * The desk's tab strip.
 *
 * Anchors rather than Radix triggers, because each tab is a different server
 * render: only the active bucket's rows are queried, so a tab IS a URL — linkable,
 * bookmarkable, and shareable in an email. `asChild` keeps Radix's roving focus
 * and `aria-selected` over real links.
 *
 * ── The filters survive the tab, and the tab survives the filters ──────────
 * Every parameter currently in the address bar is carried across, minus `tab`
 * itself. So somebody who filtered to Transport and then clicks Overdue gets
 * overdue transport tickets rather than starting again — and the filter bar, which
 * builds its own links the same way, cannot throw them off the tab they are on.
 */
export function DeskTabs({
  active,
  counts,
}: {
  active: DeskTab;
  /** Shown as a pill, so a queue announces itself before it is opened. */
  counts?: Partial<Record<DeskTab, number>>;
}) {
  const params = useSearchParams();

  function href(tab: DeskTab) {
    const next = new URLSearchParams(params.toString());
    next.delete('tab');
    if (tab !== 'open') next.set('tab', tab);
    const query = next.toString();
    return query ? `/helpdesk?${query}` : '/helpdesk';
  }

  return (
    <Tabs value={active} className="w-full">
      <TabsList
        variant="line"
        className="w-full justify-start gap-1 overflow-x-auto sm:gap-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {DESK_TABS.map((tab) => {
          const Icon = ICONS[tab.key];
          const count = counts?.[tab.key];
          return (
            <TabsTrigger key={tab.key} value={tab.key} asChild>
              <Link href={href(tab.key)} scroll={false} className="shrink-0 grow-0 px-1 sm:px-0.5">
                <Icon className="size-4" aria-hidden />
                <span className="whitespace-nowrap">{tab.label}</span>
                {count !== undefined && count > 0 && (
                  <span
                    className={cn(
                      'ml-0.5 rounded-full px-1.5 py-0.5 text-[0.6875rem] leading-none font-semibold tabular-nums',
                      active === tab.key
                        ? 'bg-primary-subtle text-primary-subtle-foreground'
                        : tab.key === 'overdue'
                          ? 'bg-destructive-subtle text-destructive'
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
