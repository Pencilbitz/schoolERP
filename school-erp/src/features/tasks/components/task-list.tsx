import { MessageSquare } from '@/components/icon-set';
import Link from 'next/link';

// Through the client re-export: it is handed to `EmptyState`, a client component.
import { ListChecks } from '@/components/icons';

import { EmptyState } from '@/components/shared/states';
import {
  TaskDueText,
  TaskPriorityChip,
  TaskProgressBar,
  TaskProjectTag,
  TaskReportChip,
  TaskStatusChip,
} from '@/features/tasks/components/task-chips';
import type { TaskCard } from '@/features/tasks/types';
import { taskNo } from '@/features/tasks/vocabulary';

/**
 * A list of tasks: cards on a phone, a table on a desk.
 *
 * `show` decides which person column is drawn. On My tasks the reader is the
 * assignee of every row, so the column that says anything is who gave it; on
 * Assigned by me it is the other way round; on Everything both are news.
 */
export function TaskList({
  tasks,
  today,
  show,
  emptyTitle,
  emptyHint,
}: {
  tasks: TaskCard[];
  today: string;
  show: 'assigner' | 'assignee' | 'both';
  emptyTitle: string;
  emptyHint: string;
}) {
  if (tasks.length === 0) {
    return <EmptyState icon={ListChecks} title={emptyTitle} description={emptyHint} />;
  }

  const people = (task: TaskCard) =>
    [
      show !== 'assigner' && (task.assigneeName ? `to ${task.assigneeName}` : 'unassigned'),
      show !== 'assignee' && task.creatorName && `from ${task.creatorName}`,
    ]
      .filter(Boolean)
      .join(' · ');

  return (
    <>
      {/* ── Phone ─────────────────────────────────────────────────────────── */}
      <ul className="space-y-2 md:hidden">
        {tasks.map((task) => (
          <li key={task.id} className="surface-card overflow-hidden">
            <Link href={`/tasks/${task.id}`} className="block px-4 py-3 hover:bg-accent/30">
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                <span className="font-mono text-xs text-muted-foreground">{taskNo(task.taskNo)}</span>
                <TaskDueText dueOn={task.dueOn} today={today} stage={task.stage} className="text-xs" />
              </div>
              <p className="mt-0.5 text-sm font-medium text-balance">{task.title}</p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <TaskStatusChip label={task.statusLabel} stage={task.stage} />
                <TaskPriorityChip priority={task.priority} />
                <TaskReportChip state={task.reportState} nextOn={task.nextReportOn} today={today} />
                <TaskProjectTag name={task.projectName} hue={task.projectHue} className="text-muted-foreground" />
              </div>
              <div className="mt-2 flex items-center gap-2">
                <TaskProgressBar value={task.progress} stage={task.stage} />
                <span className="w-8 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                  {task.progress}%
                </span>
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">{people(task)}</p>
            </Link>
          </li>
        ))}
      </ul>

      {/* ── Desk ──────────────────────────────────────────────────────────── */}
      <div className="hidden overflow-x-auto md:block">
        <div className="surface-card min-w-full overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-left">
                <Th className="w-20">Task</Th>
                <Th>Title</Th>
                <Th className="w-36">Status</Th>
                <Th className="w-32">Progress</Th>
                {show !== 'assigner' && <Th className="w-40">Assigned to</Th>}
                {show !== 'assignee' && <Th className="w-40">Assigned by</Th>}
                <Th className="w-36">Due</Th>
              </tr>
            </thead>
            <tbody>
              {tasks.map((task) => (
                <tr key={task.id} className="border-b border-border last:border-0 hover:bg-accent/30">
                  <Td>
                    <Link href={`/tasks/${task.id}`} className="font-mono text-xs hover:text-primary-strong">
                      {taskNo(task.taskNo)}
                    </Link>
                  </Td>
                  <Td>
                    <Link href={`/tasks/${task.id}`} className="font-medium hover:text-primary-strong">
                      {task.title}
                    </Link>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
                      <TaskPriorityChip priority={task.priority} className="px-1.5 py-0 text-[11px]" />
                      <TaskReportChip
                        state={task.reportState}
                        nextOn={task.nextReportOn}
                        today={today}
                        className="py-0"
                      />
                      <TaskProjectTag name={task.projectName} hue={task.projectHue} className="text-[11px]" />
                      {task.notes > 0 && (
                        <span className="inline-flex items-center gap-1">
                          <MessageSquare className="size-3" aria-hidden />
                          {task.notes}
                        </span>
                      )}
                    </div>
                  </Td>
                  <Td>
                    <TaskStatusChip label={task.statusLabel} stage={task.stage} />
                  </Td>
                  <Td>
                    <div className="flex items-center gap-2">
                      <TaskProgressBar value={task.progress} stage={task.stage} />
                      <span className="w-8 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                        {task.progress}%
                      </span>
                    </div>
                  </Td>
                  {show !== 'assigner' && (
                    <Td className="text-muted-foreground">
                      {task.assigneeName ?? <span className="text-amber-700 dark:text-amber-400">Nobody</span>}
                    </Td>
                  )}
                  {show !== 'assignee' && <Td className="text-muted-foreground">{task.creatorName ?? '—'}</Td>}
                  <Td>
                    <TaskDueText dueOn={task.dueOn} today={today} stage={task.stage} className="text-xs" />
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

function Th({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <th className={`px-3 py-2.5 text-xs font-medium tracking-wide text-muted-foreground ${className ?? ''}`}>
      {children}
    </th>
  );
}

function Td({ children, className }: { children: React.ReactNode; className?: string }) {
  return <td className={`px-3 py-2.5 align-top ${className ?? ''}`}>{children}</td>;
}
