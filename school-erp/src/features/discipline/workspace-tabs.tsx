'use client';

import {
  ClipboardList,
  Gauge,
  LineChart,
  ShieldAlert,
  Users,
  type AppIcon,
} from '@/components/icon-set';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';

import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { SCOPE_PARAMS, type DisciplineTab } from '@/features/discipline/tabs';
import { cn } from '@/lib/utils';

const TABS: { value: DisciplineTab; label: string; icon: AppIcon }[] = [
  { value: 'overview', label: 'Overview', icon: Gauge },
  { value: 'incidents', label: 'Incidents', icon: ClipboardList },
  { value: 'review', label: 'Review & Action', icon: ShieldAlert },
  { value: 'offenders', label: 'Repeat Offenders', icon: Users },
  { value: 'reports', label: 'Reports', icon: LineChart },
];


/**
 * The one tab strip for the whole Discipline module.
 *
 * Anchors rather than Radix triggers, because each tab is a different server
 * render: the panel below is built from the database for the active tab only,
 * so a tab IS a URL — it can be linked, bookmarked, opened in a new tab and
 * shared, and only the rows that tab needs are ever queried. `asChild` keeps
 * Radix's roving focus and `aria-selected` over real links.
 */
export function DisciplineWorkspaceTabs({
  active,
  counts,
}: {
  active: DisciplineTab;
  /** Shown as a pill on the tab, so the queue announces itself before it is opened. */
  counts?: Partial<Record<DisciplineTab, number>>;
}) {
  const params = useSearchParams();

  function href(tab: DisciplineTab) {
    const next = new URLSearchParams();
    for (const key of SCOPE_PARAMS) {
      const value = params.get(key);
      if (value) next.set(key, value);
    }
    if (tab !== 'overview') next.set('tab', tab);
    const query = next.toString();
    return query ? `/discipline?${query}` : '/discipline';
  }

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
              <Link href={href(value)} scroll={false} className="shrink-0 grow-0 px-1 sm:px-0.5">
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
