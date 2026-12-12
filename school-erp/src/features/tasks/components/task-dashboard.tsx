import Link from 'next/link';

import {
  CalendarClock,
  CircleCheck,
  Hourglass,
  Inbox,
  ListChecks,
  Send,
  TriangleAlert,
  Users,
} from '@/components/icons';
import { StatCard, type StatTone } from '@/components/shared/stat-card';
import {
  TaskDueText,
  TaskPriorityChip,
  TaskReportChip,
  TaskStatusChip,
} from '@/features/tasks/components/task-chips';
import type { TaskDashboard as Dashboard } from '@/features/tasks/types';
import {
  STAGE_DOT,
  describeUpdate,
  noteIsSummary,
  taskNo,
} from '@/features/tasks/vocabulary';
import { formatRelative } from '@/lib/format';
import { ink } from '@/lib/hue';
import { cn } from '@/lib/utils';

/**
 * The Tasks dashboard: what is on my plate, how the work I handed out is
 * going, and — for oversight — the same over the whole school.
 *
 * Every figure is a link to the list it counts, filtered, because a number
 * somebody cannot open is a number they have to go and reproduce by hand.
 */
export function TaskDashboard({ data }: { data: Dashboard }) {
  const school = data.scope === 'school';

  return (
    <div className="space-y-6">
      {data.oversees && <ScopeSwitch scope={data.scope} />}

      {!data.linked && !school && (
        <p className="surface-card px-4 py-3 text-sm text-muted-foreground">
          This login is not linked to a staff record, so nothing can be assigned to it. Tasks you
          create still appear under <span className="font-medium text-foreground">Assigned by me</span>.
        </p>
      )}

      {school ? (
        <TileRow
          title="The whole school"
          tiles={[
            { label: 'Open tasks', value: data.all.open, icon: ListChecks, tone: 'primary', href: '/tasks?tab=all' },
            { label: 'Overdue', value: data.all.overdue, icon: TriangleAlert, tone: data.all.overdue ? 'destructive' : 'neutral', href: '/tasks?tab=all&due=overdue' },
            { label: 'Done this week', value: data.all.doneWeek, icon: CircleCheck, tone: 'success', href: '/tasks?tab=all&stage=closed' },
            { label: 'All tasks', value: data.all.total, icon: Inbox, tone: 'neutral', href: '/tasks?tab=all&stage=all' },
          ]}
        />
      ) : (
        <>
          <TileRow
            title="On my plate"
            tiles={[
              { label: 'Open', value: data.mine.open, icon: ListChecks, tone: 'primary', href: '/tasks?tab=mine' },
              { label: 'Overdue', value: data.mine.overdue, icon: TriangleAlert, tone: data.mine.overdue ? 'destructive' : 'neutral', href: '/tasks?tab=mine&due=overdue' },
              { label: 'Due today', value: data.mine.dueToday, icon: CalendarClock, tone: data.mine.dueToday ? 'warning' : 'neutral', href: '/tasks?tab=mine&due=today' },
              { label: 'Done this week', value: data.mine.doneWeek, icon: CircleCheck, tone: 'success', href: '/tasks?tab=mine&stage=closed' },
            ]}
          />
          <TileRow
            title="Handed out by me"
            tiles={[
              { label: 'Open', value: data.given.open, icon: Send, tone: 'info', href: '/tasks?tab=assigned' },
              { label: 'Overdue', value: data.given.overdue, icon: TriangleAlert, tone: data.given.overdue ? 'destructive' : 'neutral', href: '/tasks?tab=assigned&due=overdue' },
              { label: 'On hold', value: data.given.waiting, icon: Hourglass, tone: data.given.waiting ? 'warning' : 'neutral', href: '/tasks?tab=assigned' },
              { label: 'Done this week', value: data.given.doneWeek, icon: CircleCheck, tone: 'success', href: '/tasks?tab=assigned&stage=closed' },
            ]}
          />
        </>
      )}

      <ReportsPanel data={data} />

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Due in the next 7 days" hint="Overdue first">
          {data.dueSoon.length === 0 ? (
            <Quiet>Nothing open is due this week.</Quiet>
          ) : (
            <ul className="divide-y divide-border">
              {data.dueSoon.map((task) => (
                <li key={task.id}>
                  <Link href={`/tasks/${task.id}`} className="flex items-start gap-3 px-4 py-2.5 hover:bg-accent/30">
                    <span className="mt-0.5 font-mono text-xs text-muted-foreground">{taskNo(task.taskNo)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{task.title}</span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                        <TaskDueText dueOn={task.dueOn} today={data.today} stage={task.stage} />
                        <span>· {task.isMine ? `from ${task.creatorName ?? 'someone'}` : `to ${task.assigneeName ?? 'nobody'}`}</span>
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <TaskStatusChip label={task.statusLabel} stage={task.stage} />
                      <TaskPriorityChip priority={task.priority} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Recent updates" hint="The latest 12">
          {data.recent.length === 0 ? (
            <Quiet>No updates yet. They appear here as tasks move.</Quiet>
          ) : (
            <ul className="divide-y divide-border">
              {data.recent.map((update) => (
                <li key={update.id}>
                  <Link href={`/tasks/${update.taskId}`} className="block px-4 py-2.5 hover:bg-accent/30">
                    <p className="text-sm">
                      <span className="font-medium">{update.mine ? 'You' : update.authorName}</span>{' '}
                      <span className="text-muted-foreground">
                        {describeUpdate({
                          kind: update.kind,
                          note: update.note,
                          toStatus: update.toStatus,
                          progress: update.progress,
                          assigneeName: update.assigneeName,
                        })}
                      </span>{' '}
                      <span className="font-mono text-xs text-muted-foreground">{taskNo(update.taskNo)}</span>
                    </p>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">
                      {update.note && !noteIsSummary(update.kind) ? `“${update.note}”` : update.title}
                      {' · '}
                      {formatRelative(update.createdAt)}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title={school ? 'Who is carrying the work' : 'People I gave work to'} icon={Users}>
          {data.people.length === 0 ? (
            <Quiet>{school ? 'No task has been assigned yet.' : 'You have not handed anyone a task yet.'}</Quiet>
          ) : (
            <ul className="space-y-3 p-4">
              {data.people.map((person) => (
                <li key={person.staffId}>
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="truncate font-medium">{person.name}</span>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      {person.open} open
                      {person.overdue > 0 && <span className="text-destructive"> · {person.overdue} late</span>}
                    </span>
                  </div>
                  <Bar
                    value={person.open}
                    max={Math.max(...data.people.map((p) => p.open), 1)}
                    late={person.overdue}
                  />
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Projects">
          {data.projects.length === 0 ? (
            <Quiet>None of these tasks belongs to a project.</Quiet>
          ) : (
            <ul className="space-y-3 p-4">
              {data.projects.map((project) => (
                <li key={project.id}>
                  <Link
                    href={`/tasks?tab=all&project=${project.id}`}
                    className="flex items-baseline justify-between gap-2 text-sm hover:text-primary-strong"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: ink(project.hue) }} aria-hidden />
                      <span className="truncate font-medium">{project.name}</span>
                    </span>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      {project.done}/{project.total} done
                      {project.overdue > 0 && <span className="text-destructive"> · {project.overdue} late</span>}
                    </span>
                  </Link>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${project.total ? Math.round((project.done / project.total) * 100) : 0}%`,
                        backgroundColor: ink(project.hue),
                      }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="By status">
          <StatusBreakdown data={data} />
        </Panel>
      </div>
    </div>
  );
}

/**
 * The progress updates owed (0647): mine that are due today or overdue, and the
 * people I gave work to — or, for oversight, anybody — who have missed one.
 * Drawn only when something is owed: an empty "all reported" panel on every
 * visit would be furniture.
 */
function ReportsPanel({ data }: { data: Dashboard }) {
  if (data.reports.length === 0) return null;
  const school = data.scope === 'school';
  const counts = school
    ? [{ n: data.all.reportLate, words: 'overdue', href: '/tasks?tab=all&due=report' }]
    : [
        { n: data.mine.reportDue, words: 'owed by me', href: '/tasks?tab=mine&due=report' },
        { n: data.given.reportLate, words: 'overdue from others', href: '/tasks?tab=assigned&due=report' },
      ];

  return (
    <section className="surface-card overflow-hidden">
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="text-sm font-semibold">Progress updates</h2>
        <span className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
          {counts
            .filter((c) => c.n > 0)
            .map((c) => (
              <Link key={c.words} href={c.href} className="hover:text-primary-strong">
                {c.n} {c.words}
              </Link>
            ))}
        </span>
      </header>
      <ul className="divide-y divide-border">
        {data.reports.map((task) => (
          <li key={task.id}>
            <Link href={`/tasks/${task.id}`} className="flex items-start gap-3 px-4 py-2.5 hover:bg-accent/30">
              <span className="mt-0.5 font-mono text-xs text-muted-foreground">{taskNo(task.taskNo)}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{task.title}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {task.isMine ? 'Yours to report' : `From ${task.assigneeName ?? 'nobody'}`}
                  {task.lastReportAt ? ` · last update ${formatRelative(task.lastReportAt)}` : ' · no update yet'}
                </span>
              </span>
              <TaskReportChip
                state={task.reportState}
                nextOn={task.nextReportOn}
                today={data.today}
                className="shrink-0"
              />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ScopeSwitch({ scope }: { scope: 'me' | 'school' }) {
  const options = [
    { value: 'me', label: 'My work', href: '/tasks' },
    { value: 'school', label: 'Whole school', href: '/tasks?scope=school' },
  ] as const;
  return (
    <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5" aria-label="Whose tasks">
      {options.map((option) => (
        <Link
          key={option.value}
          href={option.href}
          scroll={false}
          aria-current={scope === option.value ? 'page' : undefined}
          className={cn(
            'rounded-md px-3 py-1 text-xs font-medium transition-colors',
            scope === option.value
              ? 'bg-background text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {option.label}
        </Link>
      ))}
    </div>
  );
}

interface Tile {
  label: string;
  value: number;
  icon: typeof ListChecks;
  tone: StatTone;
  href: string;
}

function TileRow({ title, tiles }: { title: string; tiles: Tile[] }) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold text-muted-foreground">{title}</h2>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((tile, index) => (
          <Link
            key={tile.label}
            href={tile.href}
            className="rounded-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <StatCard label={tile.label} value={tile.value} icon={tile.icon} tone={tile.tone} index={index} />
          </Link>
        ))}
      </div>
    </section>
  );
}

function Panel({
  title,
  hint,
  icon: Icon,
  children,
}: {
  title: string;
  hint?: string;
  icon?: typeof ListChecks;
  children: React.ReactNode;
}) {
  return (
    <section className="surface-card overflow-hidden">
      <header className="flex items-baseline justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          {Icon && <Icon className="size-4 text-muted-foreground" aria-hidden />}
          {title}
        </h2>
        {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
      </header>
      {children}
    </section>
  );
}

function Quiet({ children }: { children: React.ReactNode }) {
  return <p className="px-4 py-8 text-center text-sm text-muted-foreground">{children}</p>;
}

function Bar({ value, max, late }: { value: number; max: number; late: number }) {
  const width = Math.round((value / max) * 100);
  const lateShare = value > 0 ? Math.round((Math.min(late, value) / value) * 100) : 0;
  return (
    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
      <div className="flex h-full" style={{ width: `${width}%` }}>
        <div className="h-full bg-primary" style={{ width: `${100 - lateShare}%` }} />
        <div className="h-full bg-destructive" style={{ width: `${lateShare}%` }} />
      </div>
    </div>
  );
}

function StatusBreakdown({ data }: { data: Dashboard }) {
  const total = data.byStatus.reduce((sum, s) => sum + s.count, 0);
  if (total === 0) return <Quiet>No tasks yet.</Quiet>;
  const priorities = [
    { key: 'urgent', label: 'Urgent', value: data.byPriority.urgent },
    { key: 'high', label: 'High', value: data.byPriority.high },
  ].filter((p) => p.value > 0);

  return (
    <div className="space-y-4 p-4">
      <div className="flex h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden>
        {data.byStatus
          .filter((s) => s.count > 0)
          .map((s) => (
            <div key={s.id} className={STAGE_DOT[s.stage]} style={{ width: `${(s.count / total) * 100}%` }} />
          ))}
      </div>
      <ul className="space-y-1.5">
        {data.byStatus.map((s) => (
          <li key={s.id} className="flex items-center justify-between gap-2 text-sm">
            <Link href={`/tasks?tab=all&stage=all&status=${s.id}`} className="flex min-w-0 items-center gap-2 hover:text-primary-strong">
              <span className={cn('size-2 shrink-0 rounded-full', STAGE_DOT[s.stage])} aria-hidden />
              <span className="truncate">{s.label}</span>
            </Link>
            <span className="tabular-nums text-muted-foreground">{s.count}</span>
          </li>
        ))}
      </ul>
      {priorities.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Open and marked{' '}
          {priorities.map((p, i) => (
            <span key={p.key}>
              {i > 0 && ' and '}
              <span className="font-medium text-foreground">
                {p.value} {p.label.toLowerCase()}
              </span>
            </span>
          ))}
          .
        </p>
      )}
    </div>
  );
}
