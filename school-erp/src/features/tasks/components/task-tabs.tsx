'use client';

import { Gauge, ListTree, Send, UserCheck, type AppIcon } from '@/components/icon-set';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';

import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { TASK_TABS, type TaskTab } from '@/features/tasks/tabs';
import { cn } from '@/lib/utils';

const ICONS: Record<TaskTab, AppIcon> = {
  dashboard: Gauge,
  mine: UserCheck,
  assigned: Send,
  all: ListTree,
};

/**
 * The tabs of /tasks, as links. The filters below them belong to the list the
 * reader is on, so changing tab drops them — "high priority" on My tasks is
 * not a question about what you handed out.
 */
export function TaskTabs({
  active,
  counts,
}: {
  active: TaskTab;
  counts?: Partial<Record<TaskTab, number>>;
}) {
  const params = useSearchParams();

  function href(tab: TaskTab) {
    const next = new URLSearchParams();
    if (tab !== 'dashboard') next.set('tab', tab);
    // The dashboard's whole-school switch survives a trip to a list and back.
    const scope = params.get('scope');
    if (tab === 'dashboard' && scope) next.set('scope', scope);
    const query = next.toString();
    return query ? `/tasks?${query}` : '/tasks';
  }

  return (
    <Tabs value={active} className="w-full">
      <TabsList
        variant="line"
        className="w-full justify-start gap-1 overflow-x-auto sm:gap-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {TASK_TABS.map((tab) => {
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
