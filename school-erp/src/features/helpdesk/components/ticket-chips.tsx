import {
  PRIORITY_CLASS,
  priorityLabel,
  raisedAsLabel,
  statusColor,
  statusLabel,
  type TicketStatusOption,
} from '@/features/helpdesk/vocabulary';
import { cn } from '@/lib/utils';
import type { TicketPriority } from '@/types/database';

/**
 * The three chips a ticket wears, as server components.
 *
 * No `'use client'` anywhere in this file: they render inside the list, the
 * detail page, the dashboard and the portal, all of which are server components.
 * A client boundary here would pull React state into four screens to draw a
 * coloured span.
 */

/**
 * A status, drawn in the colour the school gave it.
 *
 * Deliberately not a `<Badge variant>`. Variants are a fixed palette and a status
 * is a row whose colour an administrator picks (0547), so the colour has to
 * arrive as a value — which is also why it is set through `style` rather than a
 * Tailwind class: `bg-[#16a34a]` cannot be generated for a value the compiler has
 * never seen.
 *
 * The chip is TINTED rather than filled. A list column of saturated badges is
 * harder to read than the names themselves, which are the point of the column.
 */
export function TicketStatusChip({
  status,
  statuses,
  className,
}: {
  status: string;
  statuses: readonly TicketStatusOption[];
  className?: string;
}) {
  const color = statusColor(status, statuses);
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap',
        // The fallback matters: a status the school has since deleted still has
        // tickets sitting in it, and they must render as something legible.
        !color && 'border-border bg-muted/60 text-muted-foreground',
        className,
      )}
      style={
        color
          ? { borderColor: `${color}55`, backgroundColor: `${color}14`, color }
          : undefined
      }
    >
      <span
        className="size-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: color ?? 'currentColor' }}
        aria-hidden
      />
      {statusLabel(status, statuses)}
    </span>
  );
}

export function TicketPriorityChip({
  priority,
  className,
}: {
  priority: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap',
        PRIORITY_CLASS[priority as TicketPriority] ?? PRIORITY_CLASS.low,
        className,
      )}
    >
      {priorityLabel(priority)}
    </span>
  );
}

/**
 * Which door the ticket came through.
 *
 * Worth a chip of its own on the staff list, because it changes how the row is
 * read: a parent's complaint and a colleague's request for a whiteboard marker
 * are the same record and not the same job.
 */
export function TicketDoorChip({ raisedAs }: { raisedAs: string }) {
  const tone =
    raisedAs === 'parent'
      ? 'border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300'
      : raisedAs === 'student'
        ? 'border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-300'
        : 'border-border bg-muted/60 text-muted-foreground';

  return (
    <span
      className={cn(
        'inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap',
        tone,
      )}
    >
      {raisedAsLabel(raisedAs)}
    </span>
  );
}

/**
 * How late a ticket is, or how long is left.
 *
 * Renders NOTHING when there is no target. A queue with no service policy has
 * promised nothing, and an em dash in a column headed "Due" reads as a missing
 * value rather than as an absent promise — so the column is simply empty and the
 * dashboard says how many queues have no targets set.
 */
export function TicketDueChip({
  dueAt,
  settledAt,
  now,
}: {
  dueAt: string | null;
  settledAt: string | null;
  /**
   * The instant to measure against, in epoch milliseconds, read ONCE by the page.
   *
   * Passed in rather than taken from `Date.now()` here, for two reasons. Reading
   * the clock inside a component makes it impure — every row on a list would be
   * measured against a slightly different instant, and `react-hooks/purity`
   * rightly refuses it. And a list where one row says "4h left" and the next says
   * "3h left" about the same deadline is a list nobody trusts twice.
   */
  now: number;
}) {
  if (!dueAt) return null;

  const due = new Date(dueAt).getTime();
  // A settled ticket is measured against when it was SETTLED, not against now —
  // otherwise every ticket ever resolved late keeps getting later for ever.
  const at = settledAt ? new Date(settledAt).getTime() : now;
  const late = at > due;
  const hours = Math.abs(at - due) / 3600000;
  const amount = hours < 24 ? `${Math.round(hours)}h` : `${Math.round(hours / 24)}d`;

  if (settledAt) {
    return (
      <span
        className={cn(
          'inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap',
          late
            ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
            : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
        )}
        title={late ? 'Finished after the target' : 'Finished within the target'}
      >
        {late ? `${amount} late` : 'On time'}
      </span>
    );
  }

  return (
    <span
      className={cn(
        'inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap',
        late
          ? 'border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300'
          : hours < 8
            ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
            : 'border-border bg-muted/60 text-muted-foreground',
      )}
    >
      {late ? `${amount} overdue` : `${amount} left`}
    </span>
  );
}
