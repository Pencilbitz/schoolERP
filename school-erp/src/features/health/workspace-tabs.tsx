'use client';

import {
  AlertTriangle,
  HeartPulse,
  LineChart,
  Package,
  Stethoscope,
  Syringe,
  type AppIcon,
} from '@/components/icon-set';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';

import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { SCOPE_PARAMS, type HealthTab } from '@/features/health/tabs';
import { cn } from '@/lib/utils';

const TABS: { value: HealthTab; label: string; icon: AppIcon }[] = [
  { value: 'overview', label: 'Overview', icon: HeartPulse },
  { value: 'visits', label: 'Nurse Visits', icon: Stethoscope },
  { value: 'immunizations', label: 'Immunisations', icon: Syringe },
  { value: 'incidents', label: 'Incidents', icon: AlertTriangle },
  { value: 'medicines', label: 'Medicine Stock', icon: Package },
  { value: 'reports', label: 'Reports', icon: LineChart },
];

/**
 * The one tab strip for the whole Health & Medical module.
 *
 * Anchors rather than Radix triggers, because each tab is a different server
 * render: the panel below is built from the database for the active tab only,
 * so a tab IS a URL — it can be linked, bookmarked, opened in a new tab and
 * shared, and only the rows that tab needs are ever queried. `asChild` keeps
 * Radix's roving focus and `aria-selected` over real links.
 */
export function HealthWorkspaceTabs({
  active,
  counts,
}: {
  active: HealthTab;
  /** Shown as a pill on the tab, so a queue announces itself before it is opened. */
  counts?: Partial<Record<HealthTab, number>>;
}) {
  const params = useSearchParams();

  function href(tab: HealthTab) {
    const next = new URLSearchParams();
    for (const key of SCOPE_PARAMS) {
      const value = params.get(key);
      if (value) next.set(key, value);
    }
    if (tab !== 'overview') next.set('tab', tab);
    const query = next.toString();
    return query ? `/health?${query}` : '/health';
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
