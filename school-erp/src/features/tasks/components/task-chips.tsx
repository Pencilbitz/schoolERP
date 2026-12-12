import { MessageSquareDot } from '@/components/icon-set';

import {
  DUE_TONE_CLASS,
  PRIORITY_CLASS,
  STAGE_CLASS,
  STAGE_DOT,
  duePhrase,
  isTaskPriority,
  priorityLabel,
  reportPhrase,
  type ReportState,
  type TaskStage,
} from '@/features/tasks/vocabulary';
import { ink } from '@/lib/hue';
import { cn } from '@/lib/utils';

/**
 * The small marks a task wears in a list, a card and its own page. Server
 * components: none of them does anything but draw.
 */

/** The school's word for the status, coloured by what it means. */
export function TaskStatusChip({
  label,
  stage,
  className,
}: {
  label: string;
  stage: TaskStage;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap',
        STAGE_CLASS[stage],
        className,
      )}
    >
      <span className={cn('size-1.5 shrink-0 rounded-full', STAGE_DOT[stage])} aria-hidden />
      {label}
    </span>
  );
}

/**
 * Normal and low say nothing by default — a list where every row shouts its
 * priority is a list where none of them does. Pass `always` where the field is
 * the point (the task's own page).
 */
export function TaskPriorityChip({
  priority,
  always = false,
  className,
}: {
  priority: string;
  always?: boolean;
  className?: string;
}) {
  if (!always && (priority === 'normal' || priority === 'low')) return null;
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap',
        isTaskPriority(priority) ? PRIORITY_CLASS[priority] : PRIORITY_CLASS.normal,
        className,
      )}
    >
      {priorityLabel(priority)}
    </span>
  );
}

export function TaskDueText({
  dueOn,
  today,
  stage,
  className,
}: {
  dueOn: string | null;
  today: string;
  stage: TaskStage;
  className?: string;
}) {
  const phrase = duePhrase(dueOn, today, stage);
  if (!phrase) return <span className={cn('text-muted-foreground/70', className)}>No due date</span>;
  return <span className={cn(DUE_TONE_CLASS[phrase.tone], className)}>{phrase.text}</span>;
}

/**
 * The holder's next update (0647), only when it is owed: due today or
 * overdue. A task whose next update is days away says nothing in a list — the
 * task's own page says when.
 */
export function TaskReportChip({
  state,
  nextOn,
  today,
  className,
}: {
  state: ReportState | null;
  nextOn: string | null;
  today: string;
  className?: string;
}) {
  if (state !== 'due' && state !== 'late') return null;
  const phrase = reportPhrase(state, nextOn, today, true);
  if (!phrase) return null;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap',
        state === 'late'
          ? 'border-destructive/30 bg-destructive/10 text-destructive'
          : 'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300',
        className,
      )}
      title={reportPhrase(state, nextOn, today)?.text}
    >
      <MessageSquareDot className="size-3" aria-hidden />
      {phrase.text}
    </span>
  );
}

export function TaskProjectTag({
  name,
  hue,
  className,
}: {
  name: string | null;
  hue: number | null;
  className?: string;
}) {
  if (!name) return null;
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-1.5 text-xs', className)}>
      <span
        className="size-2 shrink-0 rounded-full"
        style={{ backgroundColor: ink(hue ?? 260) }}
        aria-hidden
      />
      <span className="truncate">{name}</span>
    </span>
  );
}

export function TaskProgressBar({
  value,
  stage,
  className,
}: {
  value: number;
  stage: TaskStage;
  className?: string;
}) {
  const clamped = Math.max(0, Math.min(100, value));
  return (
    <div
      className={cn('h-1.5 w-full overflow-hidden rounded-full bg-muted', className)}
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label="Progress"
    >
      <div
        className={cn(
          'h-full rounded-full transition-[width]',
          stage === 'done' ? 'bg-emerald-500' : stage === 'waiting' ? 'bg-amber-500' : 'bg-primary',
        )}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}
