import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';

import { Pencil } from '@/components/icons';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import {
  TaskDueText,
  TaskPriorityChip,
  TaskProgressBar,
  TaskProjectTag,
  TaskStatusChip,
} from '@/features/tasks/components/task-chips';
import { TaskTimeline } from '@/features/tasks/components/task-timeline';
import { TaskDeleteButton, TaskUpdatePanel } from '@/features/tasks/components/task-update-panel';
import { getTaskDetail, getTaskSetup } from '@/features/tasks/queries';
import {
  DUE_TONE_CLASS,
  reportEveryLabel,
  reportPhrase,
  shortDate,
  taskNo,
} from '@/features/tasks/vocabulary';
import { requirePage } from '@/lib/auth/session';
import { formatDateTime } from '@/lib/format';

export const metadata: Metadata = { title: 'Task' };

/**
 * One task: what it is, where it stands, and the trail of updates.
 *
 * Every control is drawn from `task_detail`'s own answer — may this reader
 * manage it, move it, delete it — which is the same rule the write functions
 * enforce, so a button is never shown that the database would refuse.
 */
export default async function TaskPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePage('tasks');
  const { id } = await params;

  const [detail, setup] = await Promise.all([getTaskDetail(id), getTaskSetup()]);
  // Not there, or not this reader's to see: a 404 either way, because "that
  // exists but is not yours" is itself a disclosure.
  if (!detail) notFound();

  const { task } = detail;
  const label = taskNo(task.taskNo);
  const report = reportPhrase(task.reportState, task.nextReportOn, setup.today);

  // Said to the person doing it, above the box they answer in, when an update
  // is owed today or overdue. Nobody else is prompted: it is not theirs to post.
  const reportPrompt =
    task.isMine && task.nextReportOn && (task.reportState === 'due' || task.reportState === 'late')
      ? task.reportState === 'due'
        ? 'Your update is due today. Write what you did and what comes next.'
        : `Your update has been overdue since ${shortDate(task.nextReportOn, setup.today)}. Write what is going on.`
      : null;

  return (
    <>
      <PageHeader
        title={task.title}
        description={[
          task.projectName,
          task.creatorName && `assigned by ${task.creatorName}`,
          `on ${formatDateTime(task.createdAt)}`,
        ]
          .filter(Boolean)
          .join(' · ')}
        breadcrumbs={[{ label: 'Task Board', href: '/tasks' }, { label }]}
        badge={
          <span className="flex flex-wrap items-center gap-1.5">
            <TaskStatusChip label={task.statusLabel} stage={task.stage} />
            <TaskPriorityChip priority={task.priority} />
          </span>
        }
        actions={
          <>
            {detail.canDelete && <TaskDeleteButton taskId={task.id} label={label} />}
            {detail.canManage && (
              <Button asChild size="sm" variant="outline">
                <Link href={`/tasks/${task.id}/edit`}>
                  <Pencil className="size-4" aria-hidden />
                  Edit
                </Link>
              </Button>
            )}
          </>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-4">
          <section className="surface-card space-y-3 p-4 sm:p-5">
            <div className="flex items-center gap-3">
              <TaskProgressBar value={task.progress} stage={task.stage} className="h-2" />
              <span className="w-10 shrink-0 text-right text-sm font-semibold tabular-nums">{task.progress}%</span>
            </div>
            {task.details ? (
              <p className="text-sm whitespace-pre-wrap">{task.details}</p>
            ) : (
              <p className="text-sm text-muted-foreground">No details were given.</p>
            )}
          </section>

          <TaskUpdatePanel
            taskId={task.id}
            statuses={setup.statuses}
            currentStatusId={task.statusId}
            currentProgress={task.progress}
            canMove={detail.canMove}
            prompt={reportPrompt}
            promptTone={task.reportState === 'late' ? 'late' : 'soon'}
          />

          <section className="surface-card p-4 sm:p-5">
            <h2 className="mb-4 text-sm font-semibold">Updates</h2>
            <TaskTimeline updates={detail.updates} />
          </section>
        </div>

        <aside className="surface-card h-fit divide-y divide-border text-sm">
          <Fact label="Task">{label}</Fact>
          <Fact label="Assigned to">
            {task.assigneeName ?? <span className="text-amber-700 dark:text-amber-400">Nobody</span>}
            {task.isMine && <span className="text-muted-foreground"> (you)</span>}
          </Fact>
          <Fact label="Assigned by">
            {task.creatorName ?? '—'}
            {task.isGiven && <span className="text-muted-foreground"> (you)</span>}
          </Fact>
          <Fact label="Due">
            {task.dueOn ? (
              <>
                {shortDate(task.dueOn)}
                <TaskDueText dueOn={task.dueOn} today={setup.today} stage={task.stage} className="block text-xs" />
              </>
            ) : (
              <span className="text-muted-foreground">No due date</span>
            )}
          </Fact>
          {task.startOn && <Fact label="Starts">{shortDate(task.startOn)}</Fact>}
          {task.reportEvery !== null && (
            <Fact label="Progress updates">
              {reportEveryLabel(task.reportEvery)}
              {report && <span className={`block text-xs ${DUE_TONE_CLASS[report.tone]}`}>{report.text}</span>}
              <span className="block text-xs text-muted-foreground">
                {task.lastReportAt
                  ? `Last from ${task.isMine ? 'you' : (task.assigneeName ?? 'them')}: ${formatDateTime(task.lastReportAt)}`
                  : `None from ${task.isMine ? 'you' : (task.assigneeName ?? 'them')} yet`}
              </span>
            </Fact>
          )}
          <Fact label="Priority">
            <TaskPriorityChip priority={task.priority} always />
          </Fact>
          <Fact label="Project">
            {task.projectName ? (
              <TaskProjectTag name={task.projectName} hue={task.projectHue} className="text-sm" />
            ) : (
              <span className="text-muted-foreground">None</span>
            )}
          </Fact>
          {task.completedAt && <Fact label="Completed">{formatDateTime(task.completedAt)}</Fact>}
          <Fact label="Your part">{STANDING_WORDS[detail.standing]}</Fact>
        </aside>
      </div>
    </>
  );
}

const STANDING_WORDS: Record<string, string> = {
  oversight: 'You oversee every task in the school.',
  creator: 'You assigned this task.',
  coordinator: 'You coordinate its project.',
  assignee: 'You are doing this task.',
  member: 'You are on its project’s team.',
};

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="px-4 py-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="mt-0.5">{children}</div>
    </div>
  );
}
