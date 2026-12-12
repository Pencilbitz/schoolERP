import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';

import { ArrowLeft, History } from '@/components/icons';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import {
  TicketAssigneeControl,
  TicketProgressControl,
  TicketRoutingControl,
  TicketStatusControl,
} from '@/features/helpdesk/components/ticket-controls';
import {
  TicketDoorChip,
  TicketDueChip,
  TicketPriorityChip,
} from '@/features/helpdesk/components/ticket-chips';
import { TicketFiles } from '@/features/helpdesk/components/ticket-files';
import {
  TicketConversation,
  TicketInternalNotes,
} from '@/features/helpdesk/components/ticket-thread';
import {
  getAssignableStaff,
  getCategoriesByQueue,
  getQueues,
  getTicket,
  getTicketCapabilities,
  getTicketStatuses,
} from '@/features/helpdesk/queries';
import { describeTicketEvent } from '@/features/helpdesk/timeline';
import { isTerminalStatus } from '@/features/helpdesk/vocabulary';
import { canApprove } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { formatDateTime } from '@/lib/format';
import { nowMs } from '@/lib/school-time';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Ticket' };

/**
 * One ticket.
 *
 * ── Everything on this page is rendered from a row-level answer ────────────
 * `getTicketCapabilities` asks the database the same three questions its own
 * policies ask — may this reader respond, manage, or is the ticket theirs — and
 * every control below is drawn from those rather than from the session's module
 * grant. That is the whole reason those functions exist as functions: a status
 * dropdown that opens because the page thought the reader was an agent and then
 * refuses every change because the database disagreed is the single most reported
 * defect in the desk this module is modelled on.
 *
 * ── And the page is honest about what it cannot do ─────────────────────────
 * A withheld control is replaced by a sentence naming who CAN, never rendered
 * disabled and empty. See `ticket-controls.tsx`.
 */
export default async function TicketDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requirePage('helpdesk');
  const { id } = await params;

  const ticket = await getTicket(id);
  // `tickets_select` has already decided this: a ticket in another school, or one
  // this reader has no standing on, comes back as nothing — which is a 404 and not
  // a 403, because saying "that exists but is not yours" is itself a disclosure.
  if (!ticket) notFound();

  const [capabilities, statuses, staff, queues, categoriesByQueue] = await Promise.all([
    getTicketCapabilities(id),
    getTicketStatuses(),
    getAssignableStaff(),
    getQueues(),
    getCategoriesByQueue(),
  ]);

  const isRaiser = ticket.raisedById === session.userId;
  const settled = isTerminalStatus(ticket.status, statuses);
  // Oversight, which is also what reopening a finished ticket asks for.
  const canReopen = canApprove(session, 'helpdesk');

  // One instant for both due-date chips below, for the reason in `TicketDueChip`.
  const now = nowMs();

  const nameFor = (value: string) =>
    staff.find((person) => person.id === value)?.label ??
    queues.find((queue) => queue.id === value)?.label ??
    null;

  return (
    <>
      <PageHeader
        title={ticket.subject}
        description={[
          ticket.queueName,
          ticket.categoryName,
          `raised ${formatDateTime(ticket.createdAt)}`,
        ]
          .filter(Boolean)
          .join(' · ')}
        breadcrumbs={[
          { label: 'Help Desk', href: '/helpdesk' },
          { label: ticket.ticketNo },
        ]}
        badge={
          // The ticket number is NOT repeated here: the breadcrumb above already
          // ends in it, and printing it twice 30px apart reads as two different
          // numbers until you look closely.
          <span className="flex flex-wrap items-center gap-1.5">
            <TicketPriorityChip priority={ticket.priority} />
            <TicketDoorChip raisedAs={ticket.raisedAs} />
            {ticket.whatsappNumber && (
              <Link
                href={`/communication/whatsapp?with=${ticket.whatsappNumber.replace(/\D/g, '').slice(-10)}`}
                className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-700 hover:underline dark:text-emerald-300"
              >
                raised on WhatsApp — open chat
              </Link>
            )}
            {ticket.reopenedCount > 0 && (
              <span className="rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                reopened {ticket.reopenedCount}×
              </span>
            )}
          </span>
        }
        actions={
          <Button asChild variant="ghost" size="sm">
            <Link href="/helpdesk">
              <ArrowLeft className="size-4" aria-hidden />
              Back to the desk
            </Link>
          </Button>
        }
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <TicketConversation
            ticketId={ticket.id}
            messages={ticket.messages}
            viewerId={session.userId}
            schoolId={session.schoolId}
            opening={{
              subject: ticket.subject,
              body: ticket.description,
              who: ticket.raiser?.name ?? ticket.raisedByName ?? null,
              mine: isRaiser,
              at: ticket.createdAt,
            }}
            files={ticket.files.filter((file) => !file.internal)}
            /* The raiser may always answer their own ticket, whether or not they
               are an agent anywhere — that is what `ticket_messages_insert`'s
               second arm admits, and the page has to agree with it. */
            canReply={capabilities.canRespond || capabilities.isMine || isRaiser}
            replyReopens={(capabilities.isMine || isRaiser) && !capabilities.canRespond && settled}
          />

          <TicketInternalNotes
            ticketId={ticket.id}
            notes={ticket.notes}
            canAdd={capabilities.canRespond || capabilities.canManage}
            schoolId={session.schoolId}
            viewerId={session.userId}
            files={ticket.files.filter((file) => file.internal)}
            // Everybody on the roll who could be told. Whether they can OPEN the
            // ticket is a separate question the notification does not answer —
            // tagging is a nudge, never a grant.
            colleagues={staff.map((person) => ({ value: person.id, label: person.label }))}
          />
        </div>

        <div className="space-y-4">
          <section className="surface-card overflow-hidden">
            <header className="border-b border-border bg-gradient-to-br from-emerald-50/90 to-transparent px-4 py-3 dark:from-emerald-500/10">
              <h2 className="text-sm font-semibold tracking-tight">Where it stands</h2>
            </header>

            <div className="space-y-4 p-4">
              <Field label="Status">
                <TicketStatusControl
                  ticketId={ticket.id}
                  status={ticket.status}
                  statuses={statuses}
                  canRespond={capabilities.canRespond}
                  canManage={capabilities.canManage}
                  canReopen={canReopen}
                />
              </Field>

              <Field label="Progress">
                <TicketProgressControl
                  ticketId={ticket.id}
                  progress={ticket.progress}
                  status={ticket.status}
                  statuses={statuses}
                  canRespond={capabilities.canRespond}
                  canManage={capabilities.canManage}
                />
              </Field>

              <Field label="Assigned to">
                <TicketAssigneeControl
                  ticketId={ticket.id}
                  assignedToId={ticket.assignedToId}
                  assignedToName={ticket.assigneeName}
                  staff={staff}
                  canAssign={capabilities.canManage}
                />
              </Field>

              <TicketRoutingControl
                ticketId={ticket.id}
                queueId={ticket.queueId}
                priority={ticket.priority}
                queues={queues.map((queue) => ({ id: queue.id, label: queue.label }))}
                categoriesByQueue={categoriesByQueue}
                canManage={capabilities.canManage}
              />
            </div>
          </section>

          <section className="surface-card overflow-hidden">
            <header className="border-b border-border bg-gradient-to-br from-sky-50/90 to-transparent px-4 py-3 dark:from-sky-500/10">
              <h2 className="text-sm font-semibold tracking-tight">Who and when</h2>
            </header>

            <dl className="divide-y">
              {/*
                Who raised it, with enough to act on without leaving the page —
                which account they hold, where they sit in the school, and how to
                reach them. The form used to ask a reporter to type this; they had
                already told us by signing in.
              */}
              <Row label="Raised by">
                <span className="flex flex-wrap items-center justify-end gap-x-1.5">
                  {ticket.raiser?.name ?? ticket.raisedByName ?? '—'}
                  <TicketDoorChip raisedAs={ticket.raisedAs} />
                </span>
              </Row>
              {ticket.raiser?.placement && (
                <Row label="Department">{ticket.raiser.placement}</Row>
              )}
              {ticket.raiser?.reference && (
                <Row label="Staff no.">
                  <span className="font-mono text-xs">{ticket.raiser.reference}</span>
                </Row>
              )}
              {ticket.aboutName && <Row label="About">{ticket.aboutName}</Row>}
              {ticket.raiser?.phone && (
                <Row label="Phone">
                  {/* A number on a ticket is a number somebody is about to ring. */}
                  <a href={`tel:${ticket.raiser.phone}`} className="hover:text-primary">
                    {ticket.raiser.phone}
                  </a>
                </Row>
              )}
              {ticket.raiser?.email && (
                <Row label="Email">
                  <a
                    href={`mailto:${ticket.raiser.email}`}
                    className="break-all hover:text-primary"
                  >
                    {ticket.raiser.email}
                  </a>
                </Row>
              )}
              <Row label="Owned by">{ticket.departmentName ?? 'Not set yet'}</Row>
              <Row label="First reply">
                {ticket.firstRespondedAt ? (
                  formatDateTime(ticket.firstRespondedAt)
                ) : (
                  <span className="text-amber-700 dark:text-amber-400">Nobody has replied</span>
                )}
              </Row>
              <Row label="Answer due">
                {ticket.responseDueAt ? (
                  <span className="flex flex-wrap items-center justify-end gap-1.5">
                    {formatDateTime(ticket.responseDueAt)}
                    <TicketDueChip
                      dueAt={ticket.responseDueAt}
                      settledAt={ticket.firstRespondedAt}
                      now={now}
                    />
                  </span>
                ) : (
                  /* A queue with no target has promised nothing, and that is a
                     truthful answer rather than a gap. */
                  <span className="text-muted-foreground">No target set</span>
                )}
              </Row>
              <Row label="Finish due">
                {ticket.resolutionDueAt ? (
                  <span className="flex flex-wrap items-center justify-end gap-1.5">
                    {formatDateTime(ticket.resolutionDueAt)}
                    <TicketDueChip dueAt={ticket.resolutionDueAt} settledAt={ticket.resolvedAt} now={now} />
                  </span>
                ) : (
                  <span className="text-muted-foreground">No target set</span>
                )}
              </Row>
              {ticket.resolvedAt && (
                <Row label="Resolved">{formatDateTime(ticket.resolvedAt)}</Row>
              )}
              <Row label="Last touched">{formatDateTime(ticket.updatedAt)}</Row>
            </dl>
          </section>

          {/* Every file in one list, with the remove button the bubbles do not carry. */}
          <TicketFiles
            files={ticket.files}
            canDelete={capabilities.canManage}
            emptyHint="Attach one with the paperclip in the conversation."
          />

          <section className="surface-card overflow-hidden">
            <header className="flex items-center gap-3 border-b border-border bg-gradient-to-br from-violet-50/90 to-transparent px-4 py-3 dark:from-violet-500/10">
              <span
                className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-violet-100 text-violet-700 dark:bg-violet-500/20 dark:text-violet-200"
                aria-hidden
              >
                <History className="size-4" />
              </span>
              <div className="min-w-0">
                <h2 className="text-sm font-semibold tracking-tight">Everything that happened</h2>
                <p className="text-xs text-muted-foreground">
                  Written by the database. No one can edit this.
                </p>
              </div>
            </header>

            <div className="p-4">
              {ticket.events.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing recorded yet.</p>
              ) : (
                <ol className="space-y-2.5">
                  {ticket.events.map((event) => {
                    const line = describeTicketEvent(
                      {
                        id: event.id,
                        action: event.action,
                        changes: event.changes,
                        actorName: event.actorName,
                        createdAt: event.createdAt,
                      },
                      statuses,
                      nameFor,
                    );
                    return (
                      <li key={event.id} className="flex items-start gap-2.5 text-sm">
                        <span
                          className={cn(
                            'mt-1.5 size-1.5 shrink-0 rounded-full',
                            line.tone === 'good'
                              ? 'bg-success'
                              : line.tone === 'warn'
                                ? 'bg-destructive'
                                : line.tone === 'progress'
                                  ? 'bg-primary'
                                  : 'bg-muted-foreground/40',
                          )}
                          aria-hidden
                        />
                        <div className="min-w-0 flex-1">
                          <p className="font-medium">{line.title}</p>
                          {line.detail && (
                            <p className="text-xs text-muted-foreground">{line.detail}</p>
                          )}
                          <p className="text-[11px] text-muted-foreground/80">
                            {[event.actorName, formatDateTime(event.createdAt)]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          </section>
        </div>
      </div>
    </>
  );
}

/** A labelled block in the standing panel, where the control needs its own line. */
function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}

/**
 * A label/value row.
 *
 * Both halves WRAP. They truncated first, and on a 390px phone that clipped the
 * two things the row exists to say — a parent's phone number came out as
 * "98765 43…" and a due date as "02 Oct 2026, 1…". `min-w-0` on the text column
 * is load-bearing: a flex item defaults to `min-width: auto`, so a `truncate`d
 * line refuses to shrink and widens the row instead of ellipsising.
 */
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-4 py-2.5">
      <dt className="min-w-0 basis-24 text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 flex-1 text-right text-sm font-medium">{children}</dd>
    </div>
  );
}

export const dynamic = 'force-dynamic';
