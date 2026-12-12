'use client';

import { Clock, Sheet } from '@/components/icon-set';
import Link from 'next/link';

import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';

/**
 * The two halves of bulk assignment: the sheet, and what previous sheets did.
 *
 * Anchors rather than Radix triggers, because each tab is a different server
 * render — the workbench needs the class list, the history needs an archive
 * listing, and only the active one is ever queried. A tab IS a URL, so "look
 * at the September upload" is a link somebody can send. `asChild` keeps
 * Radix's roving focus and `aria-selected` over real links.
 */
export function AssignBulkTabs({
  active,
  historyCount,
}: {
  active: 'upload' | 'history';
  historyCount?: number;
}) {
  const tabs = [
    { value: 'upload' as const, label: 'Bulk Excel', icon: Sheet, href: '/transport/assign/bulk' },
    {
      value: 'history' as const,
      label: 'Upload history',
      icon: Clock,
      href: '/transport/assign/bulk?tab=history',
      count: historyCount,
    },
  ];

  return (
    <Tabs value={active} className="w-full">
      <TabsList
        variant="line"
        className="w-full justify-start gap-1 overflow-x-auto sm:gap-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map(({ value, label, icon: Icon, href, count }) => (
          <TabsTrigger key={value} value={value} asChild>
            <Link href={href} scroll={false} className="shrink-0 grow-0 px-1 sm:px-0.5">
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
                  {count}
                </span>
              )}
            </Link>
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}
