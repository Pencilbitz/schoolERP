/**
 * The words and colours of the Tasks module, with no server or React in them —
 * so the list, the dashboard, the detail page and the unit tests all read one
 * definition.
 *
 * ── Stages are the meaning; statuses are the words ─────────────────────────
 * A school names its own statuses ("Waiting for the principal") on
 * /settings/tasks, and each one says which of these five stages it counts as.
 * Everything that has to COUNT — open or closed, overdue, the dashboard's
 * tiles — reads the stage, never the label, so renaming a status can never
 * break a figure. Migration 0644 defines the same five.
 */

export const TASK_STAGES = ['todo', 'doing', 'waiting', 'done', 'dropped'] as const;
export type TaskStage = (typeof TASK_STAGES)[number];

export const STAGE_LABELS: Record<TaskStage, string> = {
  todo: 'Not started',
  doing: 'In progress',
  waiting: 'On hold',
  done: 'Completed',
  dropped: 'Cancelled',
};

/** What a stage means, said under the picker on /settings/tasks. */
export const STAGE_HINTS: Record<TaskStage, string> = {
  todo: 'Open work nobody has begun.',
  doing: 'Open work somebody is on.',
  waiting: 'Open, but stuck on something or someone.',
  done: 'Finished. Sets progress to 100% and stops the clock.',
  dropped: 'Closed without being done.',
};

export function isTaskStage(value: unknown): value is TaskStage {
  return typeof value === 'string' && (TASK_STAGES as readonly string[]).includes(value);
}

/** Open work: what "overdue" and every "open" count are about. */
export function isOpenStage(stage: string | null | undefined): boolean {
  return stage === 'todo' || stage === 'doing' || stage === 'waiting';
}

export const STAGE_CLASS: Record<TaskStage, string> = {
  todo: 'border-border bg-muted/60 text-muted-foreground',
  doing: 'border-sky-500/35 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  waiting: 'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300',
  done: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  dropped: 'border-border bg-muted/40 text-muted-foreground line-through decoration-1',
};

export const STAGE_DOT: Record<TaskStage, string> = {
  todo: 'bg-muted-foreground/60',
  doing: 'bg-sky-500',
  waiting: 'bg-amber-500',
  done: 'bg-emerald-500',
  dropped: 'bg-muted-foreground/40',
};

export const TASK_PRIORITIES = [
  { value: 'urgent', label: 'Urgent' },
  { value: 'high', label: 'High' },
  { value: 'normal', label: 'Normal' },
  { value: 'low', label: 'Low' },
] as const;

export type TaskPriority = (typeof TASK_PRIORITIES)[number]['value'];

export function isTaskPriority(value: unknown): value is TaskPriority {
  return TASK_PRIORITIES.some((p) => p.value === value);
}

export function priorityLabel(value: string): string {
  return TASK_PRIORITIES.find((p) => p.value === value)?.label ?? value;
}

export const PRIORITY_CLASS: Record<TaskPriority, string> = {
  urgent: 'border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300',
  high: 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300',
  normal: 'border-border bg-muted/50 text-muted-foreground',
  low: 'border-border bg-transparent text-muted-foreground',
};

/** "T-12". The number is per school, in the order tasks were made. */
export function taskNo(n: number): string {
  return `T-${n}`;
}

/**
 * The due-date filter's choices, as `task_list`'s `p_due` spells them.
 * `report` (0647) is not a due date but the holder's next update: due today,
 * or overdue.
 */
export const DUE_FILTERS = [
  { value: 'overdue', label: 'Overdue' },
  { value: 'today', label: 'Due today' },
  { value: 'week', label: 'Due in the next 7 days' },
  { value: 'none', label: 'No due date' },
  { value: 'report', label: 'Update due or overdue' },
] as const;

export type DueFilter = (typeof DUE_FILTERS)[number]['value'];

export function isDueFilter(value: unknown): value is DueFilter {
  return DUE_FILTERS.some((d) => d.value === value);
}

/** The open/closed switch over a list. Absent from the URL means "open". */
export const STAGE_FILTERS = [
  { value: 'open', label: 'Open' },
  { value: 'closed', label: 'Closed' },
  { value: 'all', label: 'All' },
] as const;

export type StageFilter = (typeof STAGE_FILTERS)[number]['value'];

export function isStageFilter(value: unknown): value is StageFilter {
  return STAGE_FILTERS.some((s) => s.value === value);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Whole days from `from` to `to`, both 'YYYY-MM-DD', counted in UTC so no clock shift moves them. */
export function daysBetween(from: string, to: string): number {
  const a = Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10));
  const b = Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8, 10));
  return Math.round((b - a) / 86_400_000);
}

/** "12 Dec", or "12 Dec 2027" when it is not this year. */
export function shortDate(iso: string, today?: string): string {
  const day = Number(iso.slice(8, 10));
  const month = MONTHS[Number(iso.slice(5, 7)) - 1] ?? '';
  const year = iso.slice(0, 4);
  return today && today.slice(0, 4) === year ? `${day} ${month}` : `${day} ${month} ${year}`;
}

export type DueTone = 'late' | 'soon' | 'calm' | 'settled';

/**
 * How a due date reads beside a task, relative to the SCHOOL's today (which
 * the server sends; the browser's clock may be in another time zone).
 *
 * A closed task is never "overdue": it says when it was due, quietly.
 */
export function duePhrase(
  dueOn: string | null | undefined,
  today: string,
  stage: string,
): { text: string; tone: DueTone } | null {
  if (!dueOn) return null;
  if (!isOpenStage(stage)) return { text: `Was due ${shortDate(dueOn, today)}`, tone: 'settled' };

  const days = daysBetween(today, dueOn);
  if (days < 0) {
    const late = -days;
    return { text: late === 1 ? 'Overdue by 1 day' : `Overdue by ${late} days`, tone: 'late' };
  }
  if (days === 0) return { text: 'Due today', tone: 'soon' };
  if (days === 1) return { text: 'Due tomorrow', tone: 'soon' };
  if (days < 7) return { text: `Due in ${days} days`, tone: 'calm' };
  return { text: `Due ${shortDate(dueOn, today)}`, tone: 'calm' };
}

/* -------------------------------------------------------------------------- */
/* Regular updates (0647)                                                      */
/* -------------------------------------------------------------------------- */

/**
 * How often whoever assigns a task can ask the person doing it to post an
 * update. The database takes any 1–30 days; these are the ones offered. 0 is
 * "not asked", which is also how `task_edit` is told to stop asking.
 */
export const REPORT_EVERY_OPTIONS = [
  { value: 0, label: 'Not needed' },
  { value: 1, label: 'Every day' },
  { value: 2, label: 'Every 2 days' },
  { value: 3, label: 'Every 3 days' },
  { value: 7, label: 'Every week' },
] as const;

export function reportEveryLabel(days: number | null | undefined): string {
  if (!days) return 'Not asked';
  if (days === 1) return 'Every day';
  if (days === 7) return 'Every week';
  return `Every ${days} days`;
}

/** due: today · late: the day passed without one · ok: not yet. */
export const REPORT_STATES = ['ok', 'due', 'late'] as const;
export type ReportState = (typeof REPORT_STATES)[number];

export function isReportState(value: unknown): value is ReportState {
  return typeof value === 'string' && (REPORT_STATES as readonly string[]).includes(value);
}

/**
 * Where the holder's next update stands, in words, relative to the SCHOOL's
 * today. Null when the task asks for none — or is closed: the database sends
 * no state for closed work. `short` is for a chip in a list.
 */
export function reportPhrase(
  state: ReportState | null | undefined,
  nextOn: string | null | undefined,
  today: string,
  short = false,
): { text: string; tone: DueTone } | null {
  if (!state || !nextOn) return null;
  if (state === 'late') {
    return {
      text: short ? 'Update overdue' : `Update overdue since ${shortDate(nextOn, today)}`,
      tone: 'late',
    };
  }
  if (state === 'due') return { text: 'Update due today', tone: 'soon' };
  if (daysBetween(today, nextOn) === 1) return { text: 'Next update tomorrow', tone: 'calm' };
  return { text: `Next update ${shortDate(nextOn, today)}`, tone: 'calm' };
}

export const DUE_TONE_CLASS: Record<DueTone, string> = {
  late: 'text-destructive font-medium',
  soon: 'text-amber-700 dark:text-amber-400 font-medium',
  calm: 'text-muted-foreground',
  settled: 'text-muted-foreground/80',
};

/** One row of a task's trail, as the timeline and the dashboard feed need it. */
export interface TaskUpdateLike {
  kind: string;
  note: string | null;
  fromStatus?: string | null;
  toStatus: string | null;
  progress: number | null;
  assigneeName: string | null;
}

/**
 * What somebody DID, in a few words: "moved it To do → In progress". The note
 * they wrote is shown separately, under it; this is only the act.
 */
export function describeUpdate(update: TaskUpdateLike): string {
  switch (update.kind) {
    case 'created':
      return update.assigneeName ? `created it for ${update.assigneeName}` : 'created it';
    case 'status': {
      const move = update.fromStatus
        ? `${update.fromStatus} → ${update.toStatus ?? '?'}`
        : (update.toStatus ?? 'a new status');
      return `moved it ${move}`;
    }
    case 'progress':
      return `set progress to ${update.progress ?? 0}%`;
    case 'assigned':
      return update.assigneeName ? `handed it to ${update.assigneeName}` : 'reassigned it';
    case 'edited':
      return 'changed the task';
    case 'note':
    default:
      return 'posted an update';
  }
}

/**
 * Whether an update's note is the reader's own words or a summary the system
 * wrote. `edited` and `assigned` rows carry "Priority High → Urgent · Due …",
 * which reads better as a detail line than as a quoted message.
 */
export function noteIsSummary(kind: string): boolean {
  return kind === 'edited' || kind === 'assigned';
}
