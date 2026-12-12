import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { ArrowLeft, History } from '@/components/icons';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { FamilyTicketThread } from '@/features/helpdesk/components/family-ticket-thread';
import { TicketStatusChip } from '@/features/helpdesk/components/ticket-chips';
import {
  getPortalTicket,
  getPortalTicketStatuses,
} from '@/features/helpdesk/portal-queries';
import { describeTicketEvent } from '@/features/helpdesk/timeline';
import { isTerminalStatus } from '@/features/helpdesk/vocabulary';
import { PanelEmpty, PortalPanel } from '@/features/parents/portal-panel';
import { requireParentPage, sessionCan } from '@/lib/auth/parent-session';
import { formatDate, formatDateTime } from '@/lib/format';

export const metadata: Metadata = { title: 'Request' };

/**
 * One request, as the family sees it.
 *
 * ── What is missing from this page, on purpose ─────────────────────────────
 * No internal notes, no assignee, no priority, no service target, and no progress
 * percentage. Some of those the database refuses outright — the notes have their
 * own table and their own policy — and the rest are the desk's own working
 * apparatus. A family needs three facts: where it got to, what was said, and what
 * they sent. Showing them a percentage and the name of whoever is holding it
 * invites a phone call about the percentage.
 *
 * `status` is shown, because that is the answer to "where did it get to", and the
 * school chose both the word and the colour.
 */
export default async function ParentTicketPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireParentPage('parent_helpdesk');
  const { id } = await params;

  const [ticket, statuses] = await Promise.all([
    getPortalTicket(id, session.userId),
    getPortalTicketStatuses(),
  ]);

  // `tickets_select` decides this. A request belonging to another family comes back
  // as nothing, and 404 rather than 403 is deliberate — "that exists but is not
  // yours" is itself a disclosure.
  if (!ticket) notFound();

  const settled = isTerminalStatus(ticket.status, statuses);

  /*
   * Replying is gated on `view`, not `edit`.
   *
   * A school that switched `edit` off is saying "do not open new requests here" —
   * not "we will ask you a question and refuse your answer". A thread a family can
   * read and cannot finish is worse than no thread. Attaching a file follows the
   * reply, for the same reason: a photograph is usually the answer.
   *
   * The read-only YEAR is different and does stop both: a message on a session the
   * child has been promoted out of is one nobody will look for.
   */
  const mayWrite = sessionCan(session, 'parent_helpdesk', 'view') && !session.isReadOnlyYear;

  return (
    <>
      <PageHeader
        title={ticket.subject}
        description={[ticket.queueName, ticket.categoryName, `sent ${formatDate(ticket.createdAt)}`]
          .filter(Boolean)
          .join(' · ')}
        badge={
          <span className="flex flex-wrap items-center gap-1.5">
            <TicketStatusChip status={ticket.status} statuses={statuses} />
            <span className="font-mono text-xs text-muted-foreground">{ticket.ticketNo}</span>
          </span>
        }
        actions={
          <Button asChild variant="ghost" size="sm">
            <Link href="/parent/helpdesk">
              <ArrowLeft className="size-4" aria-hidden />
              All requests
            </Link>
          </Button>
        }
      />

      <div className="space-y-4">
        <FamilyTicketThread
          ticketId={ticket.id}
          messages={ticket.messages}
          files={ticket.files}
          opening={{ subject: ticket.subject, body: ticket.description, at: ticket.createdAt }}
          settled={settled}
          canReply={mayWrite}
          schoolId={session.schoolId}
          hint={[
            ticket.aboutChild ? `About ${ticket.aboutChild}` : null,
            ticket.reopenedCount > 0
              ? `opened again ${ticket.reopenedCount} time${ticket.reopenedCount === 1 ? '' : 's'} after being marked finished`
              : null,
          ]
            .filter(Boolean)
            .join(' · ') || undefined}
        />

        <PortalPanel
          tone="violet"
          icon={History}
          title="What has happened"
          hint="Every step the school took, in order."
        >
          {ticket.events.length === 0 ? (
            <PanelEmpty>Nothing recorded yet.</PanelEmpty>
          ) : (
            <ol className="space-y-2.5">
              {ticket.events.map((event) => {
                const line = describeTicketEvent(
                  {
                    id: event.id,
                    action: event.action,
                    changes: event.changes,
                    actorName: null,
                    createdAt: event.createdAt,
                  },
                  statuses,
                );
                return (
                  <li key={event.id} className="flex items-start gap-2.5 text-sm">
                    <span
                      className="mt-1.5 size-1.5 shrink-0 rounded-full bg-muted-foreground/40"
                      aria-hidden
                    />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{line.title}</p>
                      {line.detail && (
                        <p className="text-xs text-muted-foreground">{line.detail}</p>
                      )}
                      <p className="text-[11px] text-muted-foreground/80">
                        {formatDateTime(event.createdAt)}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </PortalPanel>
      </div>
    </>
  );
}

export const dynamic = 'force-dynamic';
