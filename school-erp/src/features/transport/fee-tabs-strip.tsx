'use client';

import { Clock, MapPin, Sheet, type AppIcon } from '@/components/icon-set';
import Link from 'next/link';

import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';

import type { TransportFeeTab } from './fee-tabs';

const TABS: { value: TransportFeeTab; label: string; icon: AppIcon }[] = [
  { value: 'stops', label: 'Routes & stops', icon: MapPin },
  { value: 'bulk', label: 'Bulk Excel', icon: Sheet },
  { value: 'history', label: 'Upload history', icon: Clock },
];

/**
 * The three ways a school touches a transport price.
 *
 * Anchors rather than Radix triggers, because each tab is a different server
 * render: the stop grid, the bulk sheet and the upload log are built from
 * different queries and only the active one is ever run. A tab IS a URL, so it
 * can be linked, bookmarked and shared — "look at the September upload" is a
 * link somebody can send. `asChild` keeps Radix's roving focus and
 * `aria-selected` over real links.
 */
export function TransportFeeTabs({
  active,
  counts,
}: {
  active: TransportFeeTab;
  /** Shown as a pill, so a history announces itself before it is opened. */
  counts?: Partial<Record<TransportFeeTab, number>>;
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
                href={value === 'stops' ? '/transport/fees' : `/transport/fees?tab=${value}`}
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
