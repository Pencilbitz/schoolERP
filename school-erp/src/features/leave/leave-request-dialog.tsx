'use client';

import type { ReactNode } from 'react';

import {
  Ban,
  CircleCheck,
  CircleDashed,
  CircleX,
  History,
  Hourglass,
  Send,
  Undo2,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogSection,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import type { LeaveDocument } from '@/features/leave/attachments';
import { dayCount, leaveDateRange, LeaveStatusChip } from '@/features/leave/leave-display';
import { LeaveDocumentRows } from '@/features/leave/leave-documents';
import type { LeaveChainStep, LeaveRequestWithNames } from '@/features/leave/queries';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * One leave application, opened: what was asked, and everything that happened
 * to it — who it went to, who approved or refused at each level, when, and what
 * they wrote.
 *
 * Before this, a decided request could not be opened anywhere. The queue drops
 * a row the moment it is decided, and every other list drew it as a line of
 * text with a chip — so "who approved this?" had no answer on screen, least of
 * all for an administrator looking at leave somebody else had signed off.
 *
 * Read-only. It takes the row it is given (with its chain, from `withNames`)
 * and fetches nothing, so it opens instantly and works the same on every list.
 */

type Tone = 'done' | 'refused' | 'waiting' | 'idle' | 'neutral';

interface HistoryEvent {
  key: string;
  tone: Tone;
  icon: typeof History;
  title: string;
  detail?: string | null;
  at?: string | null;
  note?: string | null;
}

/** The person behind a step: whoever decided it, else whoever it names, else its role. */
function stepWho(step: LeaveChainStep): string {
  return step.decided_by_name ?? step.approver_name ?? step.approver_label;
}

/**
 * Somebody decided a level that named somebody else — an administrator's
 * override (0262 settles the whole level and stamps the actor). Said, because
 * "Approved by Priya" on a level that was Kavita's is otherwise a puzzle.
 */
function onBehalfOf(step: LeaveChainStep): string | null {
  if (!step.decided_by || !step.approver_id || step.decided_by === step.approver_id) return null;
  return step.approver_name ?? step.approver_label;
}

function historyOf(request: LeaveRequestWithNames, own: boolean): HistoryEvent[] {
  const events: HistoryEvent[] = [
    {
      key: 'applied',
      tone: 'neutral',
      icon: Send,
      title: own ? 'You applied' : `Applied by ${request.staff_name}`,
      at: request.created_at,
    },
  ];

  const chain = [...request.chain].sort((a, b) => a.level - b.level);
  const levels = request.levelCount;

  for (const step of chain) {
    const level = levels > 1 ? `Level ${step.level} of ${levels}` : 'Approval';
    const role =
      step.approver_name && step.approver_label !== 'Named approver'
        ? ` · ${step.approver_label}`
        : '';
    const behalf = onBehalfOf(step);
    const detail = `${level}${role}${behalf ? ` · on behalf of ${behalf}` : ''}`;

    if (step.status === 'approved') {
      events.push({
        key: step.id,
        tone: 'done',
        icon: CircleCheck,
        title: `Approved by ${stepWho(step)}`,
        detail,
        at: step.decided_at,
        note: step.note,
      });
    } else if (step.status === 'rejected') {
      events.push({
        key: step.id,
        tone: 'refused',
        icon: CircleX,
        title: `Not approved by ${stepWho(step)}`,
        detail,
        at: step.decided_at,
        note: step.note,
      });
    } else if (step.status === 'pending' && request.status === 'pending') {
      const here = step.level === request.current_level;
      events.push({
        key: step.id,
        tone: here ? 'waiting' : 'idle',
        icon: here ? Hourglass : CircleDashed,
        title: here
          ? `Waiting on ${step.approver_name ?? step.approver_label}`
          : `Next: ${step.approver_name ?? step.approver_label}`,
        detail,
      });
    } else {
      // Skipped (an earlier level refused, so this one was never asked), or
      // still open on a request that was withdrawn before reaching it.
      events.push({
        key: step.id,
        tone: 'idle',
        icon: CircleDashed,
        title: `${step.approver_name ?? step.approver_label} · not reached`,
        detail,
      });
    }
  }

  // A request decided without a chain row (granted outright, or from before
  // chains existed) still says who decided it.
  if (chain.length === 0 && (request.status === 'approved' || request.status === 'rejected')) {
    events.push({
      key: 'decided',
      tone: request.status === 'approved' ? 'done' : 'refused',
      icon: request.status === 'approved' ? CircleCheck : CircleX,
      title: `${request.status === 'approved' ? 'Approved' : 'Not approved'}${
        request.final_decider_name ? ` by ${request.final_decider_name}` : ''
      }`,
      at: request.decided_at,
      note: request.decision_note,
    });
  }

  if (request.status === 'cancelled') {
    // Approved first, then called off — as against withdrawn while waiting.
    const wasApproved = chain.some((step) => step.status === 'approved') && !!request.decided_at;
    const verb = wasApproved ? 'Leave cancelled' : 'Withdrawn';
    events.push({
      key: 'cancelled',
      tone: 'idle',
      icon: wasApproved ? Ban : Undo2,
      title: request.cancelled_by_name ? `${verb} by ${request.cancelled_by_name}` : verb,
      at: request.cancelled_at,
      note: request.cancel_reason,
    });
  }

  return events;
}

const TONE: Record<Tone, string> = {
  done: 'bg-success-subtle text-success-strong',
  refused: 'bg-destructive-subtle text-destructive',
  waiting: 'bg-warning-subtle text-warning-foreground',
  idle: 'bg-muted text-muted-foreground',
  neutral: 'bg-primary/10 text-primary-strong',
};

function Fact({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={cn('min-w-0', wide && 'sm:col-span-2')}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm font-medium break-words">{children}</dd>
    </div>
  );
}

function LeaveRequestBody({
  request,
  documents,
  own,
}: {
  request: LeaveRequestWithNames;
  documents: readonly LeaveDocument[];
  own: boolean;
}) {
  const events = historyOf(request, own);
  const decided = request.status === 'approved' || request.status === 'rejected';

  return (
    <div className="space-y-5">
      <dl className="grid gap-x-4 gap-y-3 rounded-lg border border-border bg-surface/60 px-4 py-3.5 sm:grid-cols-2">
        <Fact label="Status">
          <LeaveStatusChip status={request.status} />
        </Fact>
        <Fact label="Days">
          {dayCount(Number(request.total_days ?? request.days))}
          {request.is_half_day &&
            ` · ${request.half_day_session === 'second_half' ? 'second' : 'first'} half`}
        </Fact>
        <Fact label="Dates">{leaveDateRange(request.start_date, request.end_date)}</Fact>
        <Fact label="Applied">{formatDateTime(request.created_at)}</Fact>
        {decided && (
          <Fact label={request.status === 'approved' ? 'Approved by' : 'Decided by'}>
            {request.final_decider_name ?? '—'}
            {request.decided_at && (
              <span className="block text-xs font-normal text-muted-foreground">
                {formatDateTime(request.decided_at)}
              </span>
            )}
          </Fact>
        )}
        {request.status === 'pending' && request.awaitingName && (
          <Fact label="Waiting on">{request.awaitingName}</Fact>
        )}
        <Fact label="Reason" wide>
          <span className={cn('font-normal', !request.reason && 'text-muted-foreground')}>
            {request.reason || 'No reason given.'}
          </span>
        </Fact>
        {request.decision_note && (
          <Fact label="Decision note" wide>
            <span className="font-normal">“{request.decision_note}”</span>
          </Fact>
        )}
      </dl>

      <DialogSection
        title="History"
        aside={<History className="size-4 text-muted-foreground" aria-hidden />}
      >
        <ol className="relative space-y-4 before:absolute before:top-2 before:bottom-2 before:left-[0.9375rem] before:w-px before:bg-border">
          {events.map((event) => {
            const Icon = event.icon;
            return (
              <li key={event.key} className="relative flex gap-3">
                <span
                  className={cn(
                    'relative z-10 grid size-8 shrink-0 place-items-center rounded-full ring-4 ring-card',
                    TONE[event.tone],
                  )}
                  aria-hidden
                >
                  <Icon className="size-4" />
                </span>
                <div className="min-w-0 flex-1 pt-1">
                  <p className="text-sm font-medium">{event.title}</p>
                  {(event.detail || event.at) && (
                    <p className="text-xs text-muted-foreground">
                      {[event.detail, event.at ? formatDateTime(event.at) : null]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  )}
                  {event.note && (
                    <p className="mt-1.5 rounded-md bg-surface/70 px-2.5 py-1.5 text-sm text-foreground/80">
                      “{event.note}”
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </DialogSection>

      {documents.length > 0 && (
        <DialogSection title="Documents">
          <LeaveDocumentRows documents={documents} />
        </DialogSection>
      )}
    </div>
  );
}

/**
 * Opens one request's details and history. `children` is the trigger — a row,
 * a button — and is rendered as-is (Radix `asChild`), so it must be a single
 * element that can take a ref and an onClick.
 */
export function LeaveRequestDialog({
  request,
  documents = [],
  own = false,
  children,
}: {
  request: LeaveRequestWithNames;
  documents?: readonly LeaveDocument[];
  /**
   * The reader's own application. Said as "You applied" / "Your Sick Leave":
   * a Teacher may not read the `staff` table, so her own name can come back
   * unresolved, and "Unknown staff" on her own leave is nonsense.
   */
  own?: boolean;
  children: ReactNode;
}) {
  return (
    <Dialog>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader icon={History}>
          <DialogTitle>
            {own ? `Your ${request.leave_type}` : `${request.staff_name} · ${request.leave_type}`}
          </DialogTitle>
          <DialogDescription>
            {leaveDateRange(request.start_date, request.end_date)} ·{' '}
            {dayCount(Number(request.total_days ?? request.days))}
          </DialogDescription>
        </DialogHeader>
        <LeaveRequestBody request={request} documents={documents} own={own} />
      </DialogContent>
    </Dialog>
  );
}

/** The History button: the clock icon, with the word beside it from `sm` up. */
export function LeaveHistoryButton({
  request,
  documents,
  own,
  className,
}: {
  request: LeaveRequestWithNames;
  documents?: readonly LeaveDocument[];
  own?: boolean;
  className?: string;
}) {
  return (
    <LeaveRequestDialog request={request} documents={documents} own={own}>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className={cn('text-muted-foreground hover:text-foreground', className)}
        aria-label={
          own
            ? `History of your ${request.leave_type}`
            : `History of ${request.staff_name}'s ${request.leave_type}`
        }
        title="Details and history"
      >
        <History aria-hidden />
        <span className="max-sm:sr-only">History</span>
      </Button>
    </LeaveRequestDialog>
  );
}

/**
 * A whole list row that opens the request: a button, so it is reachable by
 * keyboard, with the History icon at its end as the visible cue. Used by the
 * overview's lists and the approvals page's "Recently decided".
 */
export function LeaveRequestRowButton({
  request,
  documents,
  className,
  children,
}: {
  request: LeaveRequestWithNames;
  documents?: readonly LeaveDocument[];
  className?: string;
  children: ReactNode;
}) {
  return (
    <LeaveRequestDialog request={request} documents={documents}>
      <button
        type="button"
        className={cn(
          'group flex w-full items-start gap-3 text-left transition-colors hover:bg-accent/25 focus-visible:bg-accent/25 focus-visible:outline-none',
          className,
        )}
        title="Open details and history"
      >
        {children}
        <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors group-hover:bg-accent group-hover:text-foreground">
          <History className="size-4" aria-hidden />
          <span className="sr-only">Open details and history</span>
        </span>
      </button>
    </LeaveRequestDialog>
  );
}
