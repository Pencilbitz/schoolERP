import type { TicketPriority, TicketRaisedAs } from '@/types/database';

/**
 * The help desk's fixed words, and the shape of the ones that are not fixed.
 *
 * Priority is a code-level set, because four levels is what an SLA table can be
 * keyed on and a school inventing a fifth would have no target for it. Status is
 * the opposite: a `ticket_statuses` ROW (0547), so everything here that labels,
 * colours or reasons about one is handed the list rather than importing a
 * constant. Nothing in this module compares a status against a literal.
 */

export const TICKET_PRIORITIES: readonly { value: TicketPriority; label: string }[] = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'urgent', label: 'Urgent' },
] as const;

export function priorityLabel(value: string): string {
  return TICKET_PRIORITIES.find((p) => p.value === value)?.label ?? value;
}

/**
 * The tone a priority is drawn in.
 *
 * Deliberately not four saturated fills. A list column where every row shouts is
 * a column the eye stops reading, and the thing worth finding in it is the one
 * row that says Urgent — so Low and Medium are quiet on purpose.
 */
export const PRIORITY_CLASS: Record<TicketPriority, string> = {
  low: 'border-border bg-muted/50 text-muted-foreground',
  medium: 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  high: 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300',
  urgent: 'border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300',
};

/** Which door a ticket came through, said in words a clerk would use. */
export const RAISED_AS_LABELS: Record<TicketRaisedAs, string> = {
  staff: 'Staff',
  parent: 'Parent',
  student: 'Student',
  office: 'Logged by the office',
};

export function raisedAsLabel(value: string): string {
  return RAISED_AS_LABELS[value as TicketRaisedAs] ?? value;
}

/**
 * One configured status, as every screen consumes it.
 *
 * `slug` is what the column holds and what every filter and form field passes
 * around; `id` is only ever needed by the settings screen that edits the row.
 */
export interface TicketStatusOption {
  id: string;
  slug: string;
  name: string;
  color: string | null;
  /** What a ticket is raised in. Exactly one per school. */
  isDefault: boolean;
  /** Finished here: pinned to 100%, out of the open counts, leaving it is a reopen. */
  isTerminal: boolean;
  isActive: boolean;
  progressFloor: number;
  sortOrder: number;
}

export function findStatus(
  statuses: readonly TicketStatusOption[],
  slug: string,
): TicketStatusOption | null {
  return statuses.find((s) => s.slug === slug) ?? null;
}

/**
 * The configured name, or a readable version of the slug.
 *
 * The fallback is load-bearing rather than defensive: a ticket's status is a
 * slug and not a foreign key precisely so that history survives a school
 * deleting "Waiting on Vendor", and a row still sitting in it has to render as
 * something a person can read.
 */
export function statusLabel(slug: string, statuses: readonly TicketStatusOption[] = []): string {
  const found = findStatus(statuses, slug);
  if (found) return found.name;
  return slug
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

export function statusColor(
  slug: string,
  statuses: readonly TicketStatusOption[] = [],
): string | null {
  return findStatus(statuses, slug)?.color ?? null;
}

export function isTerminalStatus(slug: string, statuses: readonly TicketStatusOption[]): boolean {
  return findStatus(statuses, slug)?.isTerminal ?? false;
}

/** The slugs that mean "still somebody's problem". */
export function openStatusSlugs(statuses: readonly TicketStatusOption[]): string[] {
  return statuses.filter((s) => !s.isTerminal).map((s) => s.slug);
}

/** The slug a ticket is raised in, or the first status for a school with no default. */
export function defaultStatusSlug(statuses: readonly TicketStatusOption[]): string | null {
  return (statuses.find((s) => s.isDefault) ?? statuses[0])?.slug ?? null;
}

/**
 * Is a target missed, and by how much?
 *
 * Null `due` means the school promised nothing for this queue at this priority,
 * which is a truthful answer — every overdue count skips it rather than counting
 * it as met or as breached.
 */
export function overdueBy(due: string | null, settledAt: string | null, now = new Date()): number {
  if (!due) return 0;
  const target = new Date(due).getTime();
  const at = settledAt ? new Date(settledAt).getTime() : now.getTime();
  return at > target ? at - target : 0;
}

/** "2 days", "4 hours", "35 minutes" — the coarsest unit that is still true. */
export function humanDuration(ms: number): string {
  if (ms <= 0) return '—';
  const minutes = Math.round(ms / 60000);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? '' : 's'}`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'}`;
}

/** An SLA is stored in minutes and read by people in hours and days. */
export function minutesLabel(minutes: number): string {
  return humanDuration(minutes * 60000);
}
