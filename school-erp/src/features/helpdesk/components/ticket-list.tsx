import Link from 'next/link';

import { CircleCheck, Headset, MessageCircle, Ticket } from '@/components/icons';
import { EmptyState } from '@/components/shared/states';
import { TicketProgressBar } from '@/features/helpdesk/components/ticket-controls';
import {
  TicketDoorChip,
  TicketDueChip,
  TicketPriorityChip,
  TicketStatusChip,
} from '@/features/helpdesk/components/ticket-chips';
import type { TicketListRow } from '@/features/helpdesk/queries';
import {
  isTerminalStatus,
  statusColor,
  type TicketStatusOption,
} from '@/features/helpdesk/vocabulary';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { nowMs } from '@/lib/school-time';

/**
 * The desk's working list.
 *
 * ── A table on a desk, cards on a phone ────────────────────────────────────
 * Not a responsive table with a horizontal scrollbar. A clerk works this list
 * forty times a day on a monitor and a table is the right shape there — eight
 * columns the eye can scan down. The same eight columns on a 390px phone are a
 * sideways scroll, and the two things somebody needs from a phone (what is it,
 * how urgent) end up off-screen. So the phone gets the same rows as cards, and
 * both are rendered from the same array with no client JavaScript.
 *
 * ── The whole row is the link ──────────────────────────────────────────────
 * On both. A list where only the subject is clickable is a list people miss on
 * the first try, and the ticket number is the half most often aimed at.
 */
export function TicketList({
  tickets,
  statuses,
  emptyTitle,
  emptyHint,
}: {
  tickets: TicketListRow[];
  statuses: readonly TicketStatusOption[];
  emptyTitle: string;
  emptyHint: string;
}) {
  const now = nowMs();

  if (tickets.length === 0) {
    return <EmptyState icon={Headset} title={emptyTitle} description={emptyHint} />;
  }

  /*
   * One list for every width, drawn as the phone app and chat draw theirs: a
   * status-coloured tile, the subject, when it last moved, who it is from, and
   * where it stands. The old desk table carried the same facts in eight
   * columns; here they are chips under the subject, so a long subject wraps
   * instead of being squeezed into one column.
   */
  return (
    <ul className="surface-card divide-y divide-border overflow-hidden">
      {tickets.map((ticket) => {
        const settled = isTerminalStatus(ticket.status, statuses);
        const color = statusColor(ticket.status, statuses);
        const answered = ticket.firstRespondedAt !== null;
        const Tile = settled ? CircleCheck : answered ? MessageCircle : Ticket;
        return (
          <li key={ticket.id}>
            <Link
              href={`/helpdesk/${ticket.id}`}
              className="flex gap-3 px-4 py-3 transition-colors hover:bg-accent/30"
            >
              <span className="relative mt-0.5 shrink-0">
                <span
                  className={cn(
                    'flex size-11 items-center justify-center rounded-2xl',
                    !color && 'bg-muted text-muted-foreground',
                  )}
                  style={color ? { backgroundColor: `${color}1f`, color } : undefined}
                  aria-hidden
                >
                  <Tile className="size-5" />
                </span>
                {(ticket.priority === 'urgent' || ticket.priority === 'high') && !settled && (
                  <span
                    className={cn(
                      'absolute -top-0.5 -right-0.5 size-3 rounded-full ring-2 ring-card',
                      ticket.priority === 'urgent' ? 'bg-destructive' : 'bg-amber-500',
                    )}
                    aria-label={`${ticket.priority} priority`}
                  />
                )}
              </span>

              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-2">
                  <span
                    className={cn(
                      'min-w-0 flex-1 text-sm text-balance',
                      settled ? 'font-medium text-muted-foreground' : 'font-semibold',
                    )}
                  >
                    {ticket.subject}
                  </span>
                  <span
                    className={cn(
                      'shrink-0 text-[11px] tabular-nums',
                      answered || settled ? 'text-muted-foreground' : 'font-semibold text-primary-strong',
                    )}
                  >
                    {formatDateTime(ticket.updatedAt)}
                  </span>
                </span>

                <span className="mt-0.5 block truncate text-xs font-medium text-primary-strong">
                  {[
                    ticket.ticketNo,
                    ticket.raisedByName,
                    // Who the ticket is ABOUT is often not who raised it, and it is
                    // what a clerk searches the list for.
                    ticket.aboutName ? `about ${ticket.aboutName}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>

                <span className="mt-2 flex flex-wrap items-center gap-1.5">
                  <TicketStatusChip status={ticket.status} statuses={statuses} />
                  <TicketPriorityChip priority={ticket.priority} />
                  <TicketDoorChip raisedAs={ticket.raisedAs} />
                  {ticket.queueName && (
                    <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                      {ticket.queueName}
                      {ticket.categoryName && ` · ${ticket.categoryName}`}
                    </span>
                  )}
                  <TicketDueChip
                    dueAt={ticket.resolutionDueAt}
                    settledAt={ticket.resolvedAt}
                    now={now}
                  />
                  {ticket.reopenedCount > 0 && (
                    <span className="text-[11px] text-amber-700 dark:text-amber-400">
                      reopened {ticket.reopenedCount}×
                    </span>
                  )}
                </span>

                <span className="mt-2 flex items-center gap-3 text-[11px] text-muted-foreground">
                  <span className={cn(!ticket.assigneeName && 'text-amber-700 dark:text-amber-400')}>
                    {ticket.assigneeName ?? 'Nobody yet'}
                    {ticket.departmentName && ` · ${ticket.departmentName}`}
                  </span>
                  <span className="ml-auto hidden w-32 items-center gap-2 sm:flex">
                    <TicketProgressBar value={ticket.progress} />
                    <span className="w-8 shrink-0 text-right tabular-nums">{ticket.progress}%</span>
                  </span>
                </span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
