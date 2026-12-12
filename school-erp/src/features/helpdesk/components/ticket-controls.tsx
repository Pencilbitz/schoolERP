'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Loader2 } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import {
  assignTicket,
  changeTicketProgress,
  changeTicketStatus,
  moveTicket,
} from '@/features/helpdesk/actions';
import {
  allowedNextStatuses,
  isReopenTransition,
  nearestProgressStep,
  PROGRESS_STEPS,
} from '@/features/helpdesk/status-rules';
import {
  isTerminalStatus,
  statusLabel,
  TICKET_PRIORITIES,
  type TicketStatusOption,
} from '@/features/helpdesk/vocabulary';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * The controls on a ticket's detail page.
 *
 * ── Why each of these says why it is disabled ──────────────────────────────
 * Every control here can be legitimately unavailable to the person looking at
 * it: a teacher who raised the ticket may reply and not move it; an agent may
 * move it and not assign it; a family member has neither. A `disabled` select
 * that silently refuses to open is the single most reported complaint about the
 * desk this module is modelled on — the reader cannot tell the control apart
 * from a broken one. So where a control is withheld, a sentence takes its place
 * and names who CAN do it.
 *
 * ── And why they submit on change ──────────────────────────────────────────
 * A status, a percentage and an assignee are each one decision. Wrapping them in
 * a form with a Save button asks the reader to confirm a choice they have already
 * made, and a page with four Save buttons on it has none.
 */

export interface StaffOption {
  id: string;
  label: string;
}

/* -------------------------------------------------------------------------- */
/* Status                                                                     */
/* -------------------------------------------------------------------------- */

export function TicketStatusControl({
  ticketId,
  status,
  statuses,
  canRespond,
  canManage,
  canReopen,
}: {
  ticketId: string;
  status: string;
  statuses: readonly TicketStatusOption[];
  canRespond: boolean;
  canManage: boolean;
  /** `helpdesk:approve`. Leaving a finished status is the manager's decision. */
  canReopen: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [note, setNote] = useState('');
  const [noteOpen, setNoteOpen] = useState(false);

  const canEdit = canRespond || canManage;

  const options = allowedNextStatuses(statuses, status).filter(
    (option) => !isReopenTransition(statuses, status, option.slug) || canReopen,
  );

  if (!canEdit) {
    return (
      <p className="text-xs text-muted-foreground">
        The status is{' '}
        <span className="font-medium text-foreground">{statusLabel(status, statuses)}</span>. Only
        this queue’s agents can change it.
      </p>
    );
  }

  const move = (next: string) => {
    if (next === status) return;
    start(async () => {
      const result = await changeTicketStatus({
        ticket_id: ticketId,
        status: next,
        note: note.trim() || null,
      });
      handleActionResult(result, {
        successMessage: `Status set to ${statusLabel(next, statuses)}.`,
      });
      if (result.ok) {
        setNote('');
        setNoteOpen(false);
        router.refresh();
      }
    });
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <Select value={status} onValueChange={move} disabled={pending}>
          <SelectTrigger className="h-9 w-full" aria-label="Ticket status">
            <SelectValue>{statusLabel(status, statuses)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {/* The current status is listed so the trigger has something to
                resolve against; picking it is a no-op above. */}
            <SelectItem value={status}>{statusLabel(status, statuses)}</SelectItem>
            {options.map((option) => (
              <SelectItem key={option.slug} value={option.slug}>
                {option.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {pending && <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" aria-hidden />}
      </div>

      {noteOpen ? (
        <div className="space-y-1.5">
          <Label htmlFor="status-note" className="text-xs">
            A note for the next change
          </Label>
          <Textarea
            id="status-note"
            rows={2}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Why the status is changing. The person who raised the request does not see this."
          />
          {/* Said plainly, because it is the kind of thing somebody assumes the
              other way round and then writes something they would not have. */}
          <p className="text-xs text-muted-foreground">
            Saved as an internal note. Choose the new status above to apply it.
          </p>
        </div>
      ) : (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-xs"
          onClick={() => setNoteOpen(true)}
        >
          Add a note with the change
        </Button>
      )}

      {!canReopen && isTerminalStatus(status, statuses) && (
        <p className="text-xs text-muted-foreground">
          This ticket is finished. Reopening it needs the desk manager — or the
          requester can reopen it by replying.
        </p>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Progress                                                                   */
/* -------------------------------------------------------------------------- */

export function TicketProgressControl({
  ticketId,
  progress,
  status,
  statuses,
  canRespond,
  canManage,
}: {
  ticketId: string;
  progress: number;
  status: string;
  statuses: readonly TicketStatusOption[];
  canRespond: boolean;
  canManage: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  const settled = isTerminalStatus(status, statuses);
  const canEdit = (canRespond || canManage) && !settled;
  const value = Math.min(100, Math.max(0, Math.round(progress)));

  const move = (next: string) => {
    start(async () => {
      const result = await changeTicketProgress({ ticket_id: ticketId, progress: next });
      handleActionResult(result, { successMessage: `Progress set to ${next}%.` });
      if (result.ok) router.refresh();
    });
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <TicketProgressBar value={value} />
        <span className="w-9 shrink-0 text-right text-xs font-medium tabular-nums">{value}%</span>
      </div>

      {canEdit ? (
        <Select value={String(nearestProgressStep(value))} onValueChange={move} disabled={pending}>
          <SelectTrigger className="h-8" aria-label="Per cent complete">
            <SelectValue>{`${nearestProgressStep(value)}%`}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {PROGRESS_STEPS.map((step) => (
              <SelectItem key={step} value={String(step)}>
                {step}%
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <p className="text-xs text-muted-foreground">
          {settled
            ? `Complete — the ticket is ${statusLabel(status, statuses)}.`
            : 'Only this queue’s agents can move this.'}
        </p>
      )}
    </div>
  );
}

/**
 * The bar on its own, for a list row.
 *
 * A stored 47% is shown as 47% even though the select only offers tens: the bar
 * tells the truth and the select is how a person sets a new one.
 */
export function TicketProgressBar({ value }: { value: number }) {
  const pct = Math.min(100, Math.max(0, Math.round(value)));
  return (
    <span
      className="flex h-1.5 w-full min-w-10 overflow-hidden rounded-full bg-muted"
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <span
        className={cn(
          'h-full rounded-full transition-[width]',
          pct >= 100 ? 'bg-success' : 'bg-primary',
        )}
        style={{ width: `${pct}%` }}
      />
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* Assignee                                                                   */
/* -------------------------------------------------------------------------- */

const UNASSIGNED = '__none__';

export function TicketAssigneeControl({
  ticketId,
  assignedToId,
  assignedToName,
  staff,
  canAssign,
}: {
  ticketId: string;
  assignedToId: string | null;
  assignedToName: string | null;
  staff: StaffOption[];
  canAssign: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  if (!canAssign) {
    return (
      <p className="text-sm">
        {assignedToName ?? <span className="text-muted-foreground">Nobody yet</span>}
      </p>
    );
  }

  const move = (next: string) => {
    start(async () => {
      const result = await assignTicket({
        ticket_id: ticketId,
        assigned_to: next === UNASSIGNED ? null : next,
      });
      handleActionResult(result, {
        successMessage: next === UNASSIGNED ? 'Assignment cleared.' : 'Ticket assigned.',
      });
      if (result.ok) router.refresh();
    });
  };

  return (
    <Select value={assignedToId ?? UNASSIGNED} onValueChange={move} disabled={pending}>
      <SelectTrigger className="h-9 w-full" aria-label="Assigned to">
        <SelectValue>{assignedToName ?? 'Nobody yet'}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={UNASSIGNED}>No one, so leave it for the queue</SelectItem>
        {staff.map((person) => (
          <SelectItem key={person.id} value={person.id}>
            {person.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/* -------------------------------------------------------------------------- */
/* Queue and priority                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Moving a ticket to another queue, and re-prioritising it.
 *
 * One control for both, because they are the same decision more often than not:
 * a ticket that belongs to Transport rather than General is usually also a ticket
 * whose urgency was judged by the wrong desk. And the category has to be re-picked
 * either way — a category belongs to one queue, so carrying it across would label
 * the ticket with something its new queue has never heard of.
 */
export function TicketRoutingControl({
  ticketId,
  queueId,
  priority,
  queues,
  categoriesByQueue,
  canManage,
}: {
  ticketId: string;
  queueId: string;
  priority: string;
  queues: StaffOption[];
  categoriesByQueue: Record<string, StaffOption[]>;
  canManage: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(false);
  const [nextQueue, setNextQueue] = useState(queueId);
  const [nextCategory, setNextCategory] = useState<string>(UNASSIGNED);
  const [nextPriority, setNextPriority] = useState(priority);

  if (!canManage) return null;

  const categories = categoriesByQueue[nextQueue] ?? [];
  const changed = nextQueue !== queueId || nextPriority !== priority;

  const submit = () => {
    start(async () => {
      const result = await moveTicket({
        ticket_id: ticketId,
        queue_id: nextQueue,
        category_id: nextCategory === UNASSIGNED ? null : nextCategory,
        priority: nextPriority as 'low' | 'medium' | 'high' | 'urgent',
      });
      handleActionResult(result, { successMessage: 'Ticket re-routed.' });
      if (result.ok) {
        setOpen(false);
        router.refresh();
      }
    });
  };

  if (!open) {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="w-full"
        onClick={() => setOpen(true)}
      >
        Move or re-prioritise
      </Button>
    );
  }

  return (
    <div className="space-y-2.5 rounded-lg border border-border bg-muted/30 p-3">
      <div className="space-y-1.5">
        <Label className="text-xs">Queue</Label>
        <Select
          value={nextQueue}
          onValueChange={(value) => {
            setNextQueue(value);
            // The old category cannot survive the move — see the header.
            setNextCategory(UNASSIGNED);
          }}
        >
          <SelectTrigger className="h-9 w-full">
            <SelectValue>{queues.find((q) => q.id === nextQueue)?.label ?? 'Choose'}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {queues.map((queue) => (
              <SelectItem key={queue.id} value={queue.id}>
                {queue.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1.5">
        <Label className="text-xs">Category</Label>
        <Select
          value={nextCategory}
          onValueChange={setNextCategory}
          disabled={categories.length === 0}
        >
          <SelectTrigger className="h-9 w-full">
            <SelectValue>
              {nextCategory === UNASSIGNED
                ? categories.length === 0
                  ? 'This queue has no categories'
                  : 'None'
                : (categories.find((c) => c.id === nextCategory)?.label ?? 'None')}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={UNASSIGNED}>None</SelectItem>
            {categories.map((category) => (
              <SelectItem key={category.id} value={category.id}>
                {category.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1.5">
        <Label className="text-xs">Priority</Label>
        <Select value={nextPriority} onValueChange={setNextPriority}>
          <SelectTrigger className="h-9 w-full">
            <SelectValue>
              {TICKET_PRIORITIES.find((p) => p.value === nextPriority)?.label ?? 'Medium'}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {TICKET_PRIORITIES.map((p) => (
              <SelectItem key={p.value} value={p.value}>
                {p.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {changed && (
        <p className="text-xs text-muted-foreground">
          Changing either one restarts the response clock. A ticket that has just
          arrived at the right desk has not been late there yet.
        </p>
      )}

      <div className="flex gap-2">
        <Button type="button" size="sm" onClick={submit} disabled={pending || !changed}>
          {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
          Apply
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => {
            setOpen(false);
            setNextQueue(queueId);
            setNextPriority(priority);
            setNextCategory(UNASSIGNED);
          }}
        >
          Cancel
        </Button>
      </div>
    </div>
  );
}
