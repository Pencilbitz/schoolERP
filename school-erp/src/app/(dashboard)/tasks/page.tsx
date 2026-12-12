import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';

import { Plus, Settings2 } from '@/components/icons';
import { PageHeader } from '@/components/shared/page-header';
import { CardsSkeleton, TableSkeleton } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { TaskDashboard } from '@/features/tasks/components/task-dashboard';
import { TaskFilters } from '@/features/tasks/components/task-filters';
import { TaskList } from '@/features/tasks/components/task-list';
import { TaskTabs } from '@/features/tasks/components/task-tabs';
import {
  TASK_LIST_LIMIT,
  getTaskDashboard,
  getTaskSetup,
  listTasks,
  type TaskListFilters,
} from '@/features/tasks/queries';
import { isTaskTab, taskTabDescription, type TaskTab } from '@/features/tasks/tabs';
import type { TaskSetup } from '@/features/tasks/types';
import {
  isDueFilter,
  isStageFilter,
  isTaskPriority,
} from '@/features/tasks/vocabulary';
import { requirePage } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Task Board' };

/** One value, or null. A repeated query parameter is a malformed link, not input. */
function one(value: string | string[] | undefined): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return first && first.length > 0 ? first : null;
}

/**
 * The Task Board: work staff hand to each other (0644).
 *
 * Four tabs, all in the URL, and only the active one is queried. The page does
 * not decide who sees which task — `task_list` and `task_dashboard` answer
 * only with what the caller may see — so a teacher asking for "Everything"
 * gets her own tasks and her projects', and oversight gets the school.
 *
 * Gated on `view` alone: assignees need to see and move their work whether or
 * not they may hand work out themselves. The New task button is what `edit`
 * decides.
 */
export default async function TasksPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePage('tasks');
  const params = await searchParams;

  const requested = one(params.tab);
  const tab: TaskTab = isTaskTab(requested) ? requested : 'dashboard';
  const setup = await getTaskSetup();

  return (
    <>
      <PageHeader
        title="Task Board"
        description={taskTabDescription(tab)}
        breadcrumbs={[{ label: 'Task Board' }]}
        actions={
          <>
            <Button asChild size="sm" variant="ghost">
              <Link href="/settings/tasks">
                <Settings2 className="size-4" aria-hidden />
                {setup.oversees ? 'Projects & statuses' : 'Projects'}
              </Link>
            </Button>
            {setup.canCreate && (
              <Button asChild size="sm">
                <Link href="/tasks/new">
                  <Plus className="size-4" aria-hidden />
                  New task
                </Link>
              </Button>
            )}
          </>
        }
      />

      <Suspense fallback={null}>
        <TaskTabs active={tab} />
      </Suspense>

      <div className="mt-4">
        <Suspense key={`${tab}:${one(params.scope) ?? ''}`} fallback={tab === 'dashboard' ? <CardsSkeleton count={8} /> : <TableSkeleton />}>
          {tab === 'dashboard' ? (
            <DashboardPanel scope={one(params.scope) === 'school' ? 'school' : 'me'} />
          ) : (
            <ListPanel tab={tab} params={params} setup={setup} />
          )}
        </Suspense>
      </div>
    </>
  );
}

async function DashboardPanel({ scope }: { scope: 'me' | 'school' }) {
  const data = await getTaskDashboard(scope);
  return <TaskDashboard data={data} />;
}

async function ListPanel({
  tab,
  params,
  setup,
}: {
  tab: Exclude<TaskTab, 'dashboard'>;
  params: Record<string, string | string[] | undefined>;
  setup: TaskSetup;
}) {
  const stage = one(params.stage);
  const priority = one(params.priority);
  const due = one(params.due);
  const person = one(params.person);

  // On My tasks the other end of every row is whoever GAVE it (a login); on
  // the other tabs it is whoever is DOING it (a staff row).
  const personIsAssigner = tab === 'mine';

  const filters: TaskListFilters = {
    box: tab,
    stage: isStageFilter(stage) ? stage : 'open',
    status: one(params.status),
    priority: isTaskPriority(priority) ? priority : null,
    project: one(params.project),
    assignee: personIsAssigner ? null : person,
    assigner: personIsAssigner ? person : null,
    due: isDueFilter(due) ? due : null,
    search: one(params.q),
  };

  const tasks = await listTasks(filters);

  const people = setup.staff
    .filter((s) => (personIsAssigner ? s.profileId : true))
    .map((s) => ({ id: personIsAssigner ? (s.profileId as string) : s.id, label: s.name }));

  const empty = EMPTY_COPY[tab];
  const filtered =
    filters.stage !== 'open' ||
    Boolean(filters.status || filters.priority || filters.project || person || filters.due || filters.search);

  return (
    <div className="space-y-4">
      <TaskFilters
        statuses={setup.statuses.map((s) => ({ id: s.id, label: s.label }))}
        projects={setup.projects.map((p) => ({ id: p.id, label: p.isArchived ? `${p.name} (archived)` : p.name }))}
        people={people}
        personLabel={personIsAssigner ? 'Assigned by' : 'Assigned to'}
        current={{
          q: filters.search,
          stage: filters.stage,
          status: filters.status,
          priority: filters.priority,
          project: filters.project,
          person,
          due: filters.due,
        }}
      />

      {tab === 'mine' && !setup.linked ? (
        <p className="surface-card px-4 py-6 text-center text-sm text-muted-foreground">
          This login is not linked to a staff record, so nothing can be assigned to it. Use{' '}
          <span className="font-medium text-foreground">Assigned by me</span> to follow the work you hand out.
        </p>
      ) : (
        <TaskList
          tasks={tasks}
          today={setup.today}
          show={tab === 'mine' ? 'assigner' : tab === 'assigned' ? 'assignee' : 'both'}
          emptyTitle={filtered ? 'Nothing matches these filters' : empty.title}
          emptyHint={filtered ? 'Clear a filter, or switch Open to All.' : empty.hint}
        />
      )}

      {tasks.length >= TASK_LIST_LIMIT && (
        <p className="text-xs text-muted-foreground">
          Showing the first {TASK_LIST_LIMIT} tasks. Use the filters to narrow the list.
        </p>
      )}
    </div>
  );
}

/** What an empty tab means, which is different on each one. */
const EMPTY_COPY: Record<Exclude<TaskTab, 'dashboard'>, { title: string; hint: string }> = {
  mine: {
    title: 'Nothing on your plate',
    hint: 'Tasks appear here when a colleague assigns you one, or you assign one to yourself.',
  },
  assigned: {
    title: 'You have not handed out any open work',
    hint: 'Use New task to give a colleague something to do, and follow it here.',
  },
  all: {
    title: 'No open tasks',
    hint: 'Tasks you gave, tasks you were given, and your projects’ tasks appear here.',
  },
};

export const dynamic = 'force-dynamic';
