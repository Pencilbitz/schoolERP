'use client';

import { useMemo, useState } from 'react';

import { CalendarClock, CircleCheck, CircleX, Hourglass, Undo2 } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { EmptyState } from '@/components/shared/states';
import type { LeaveDocument } from '@/features/leave/attachments';
import { LeaveDocumentRows } from '@/features/leave/leave-documents';
import {
  LEAVE_STATUS_LABEL,
  dayCount,
  leaveDateRange,
  type LeaveRequestStatus,
  type LeaveRequestView,
} from '@/features/student-leave/leave-display';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

/** The icon and colours behind each status label. */
const LEAVE_STATUS: Record<
  LeaveRequestStatus,
  { label: string; icon: typeof Hourglass; rail: string; chip: string }
> = {
  pending: {
    label: LEAVE_STATUS_LABEL.pending,
    icon: Hourglass,
    rail: 'bg-warning',
    chip: 'bg-warning-subtle text-warning-foreground',
  },
  approved: {
    label: LEAVE_STATUS_LABEL.approved,
    icon: CircleCheck,
    rail: 'bg-success',
    chip: 'bg-success-subtle text-success-strong',
  },
  rejected: {
    label: LEAVE_STATUS_LABEL.rejected,
    icon: CircleX,
    rail: 'bg-destructive',
    chip: 'bg-destructive-subtle text-destructive',
  },
  cancelled: {
    label: LEAVE_STATUS_LABEL.cancelled,
    icon: Undo2,
    rail: 'bg-border',
    chip: 'bg-muted text-muted-foreground',
  },
};

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'pending', label: 'Waiting' },
  { key: 'approved', label: 'Approved' },
  { key: 'rejected', label: 'Not approved' },
] as const;

type FilterKey = (typeof FILTERS)[number]['key'];

export function LeaveStatusChip({ status }: { status: LeaveRequestStatus }) {
  const { label, icon: Icon, chip } = LEAVE_STATUS[status];
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium',
        chip,
      )}
    >
      <Icon className="size-3.5" aria-hidden />
      {label}
    </span>
  );
}

/**
 * A read-only history of leave requests, with an optional withdraw button.
 *
 * `onWithdraw` is what separates the parent's copy of this list from the
 * student's: a family may take back a request they opened, a student looking at
 * the same rows may not. Leaving it out renders exactly the same list without
 * the button, rather than a second component.
 */
export function LeaveRequestList({
  requests,
  onWithdraw,
  onCancelApproved,
  today,
  busy,
  emptyTitle = 'No leave requests yet',
  emptyDescription,
  deciderLabel = 'Class teacher',
  documents = {},
  surface = 'portal',
  onDocumentsChanged,
}: {
  requests: LeaveRequestView[];
  onWithdraw?: (id: string) => void;
  /**
   * Cancel an APPROVED request, offered up to and including its first day
   * (0645). Needs `today` — the school's, from the loader — to know which.
   */
  onCancelApproved?: (id: string) => void;
  today?: string;
  busy?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  deciderLabel?: string;
  /** The papers on each request, keyed by request id (0593). */
  documents?: Record<string, LeaveDocument[]>;
  /** Which door the reader came through — see `LeaveDocumentRows`. */
  surface?: 'staff' | 'portal';
  onDocumentsChanged?: () => void;
}) {
  const [filter, setFilter] = useState<FilterKey>('all');

  const counts = useMemo(() => {
    const tally: Record<string, number> = { all: requests.length };
    for (const request of requests) {
      tally[request.status] = (tally[request.status] ?? 0) + 1;
    }
    return tally;
  }, [requests]);

  const visible = filter === 'all' ? requests : requests.filter((row) => row.status === filter);

  if (requests.length === 0) {
    return (
      <EmptyState
        icon={CalendarClock}
        title={emptyTitle}
        description={emptyDescription}
        className="py-8"
      />
    );
  }

  return (
    <div className="space-y-3">
      {requests.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          {FILTERS.filter((item) => item.key === 'all' || (counts[item.key] ?? 0) > 0).map(
            (item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setFilter(item.key)}
                aria-pressed={filter === item.key}
                className={cn(
                  'rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  filter === item.key
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border text-muted-foreground hover:bg-accent/40',
                )}
              >
                {item.label}
                <span className="ml-1.5 tabular-nums opacity-70">{counts[item.key] ?? 0}</span>
              </button>
            ),
          )}
        </div>
      )}

      {visible.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border py-8 text-center text-sm text-muted-foreground">
          Nothing under this filter.
        </p>
      ) : (
        <ul className="divide-y overflow-hidden rounded-lg border">
          {visible.map((request) => {
            const { rail } = LEAVE_STATUS[request.status];
            const canWithdraw = Boolean(onWithdraw) && request.status === 'pending';
            const canCancel =
              Boolean(onCancelApproved) &&
              request.status === 'approved' &&
              today !== undefined &&
              request.start_date >= today;

            return (
              <li
                key={request.id}
                className="relative transition-colors hover:bg-accent/30"
              >
                <span className={cn('absolute inset-y-0 left-0 w-1', rail)} aria-hidden />

                <div className="space-y-2.5 py-3 pr-4 pl-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold tracking-tight">{request.leave_type}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {leaveDateRange(request.start_date, request.end_date)} ·{' '}
                        {dayCount(request.days)}
                      </p>
                    </div>
                    <LeaveStatusChip status={request.status} />
                  </div>

                  {request.reason && (
                    <p className="text-sm text-muted-foreground">{request.reason}</p>
                  )}

                  {/* The papers. Removable only while it is still waiting — a
                      decided application keeps the evidence it was decided on,
                      which is 0593's delete policy. */}
                  {(documents[request.id]?.length ?? 0) > 0 && (
                    <LeaveDocumentRows
                      documents={documents[request.id]!}
                      canRemove={Boolean(onWithdraw) && request.status === 'pending'}
                      surface={surface}
                      onRemoved={onDocumentsChanged}
                    />
                  )}

                  {request.decision_note && request.status !== 'pending' && (
                    <p className="rounded-md bg-muted/60 px-3 py-2 text-xs">
                      <span className="font-medium">
                        {request.decided_by_name ?? deciderLabel} said:{' '}
                      </span>
                      {request.decision_note}
                    </p>
                  )}

                  {(request.created_at || canWithdraw || canCancel) && (
                    <div className="flex items-center justify-between gap-3">
                      {request.created_at ? (
                        <p className="text-xs text-muted-foreground">
                          Applied on {formatDate(request.created_at)}
                        </p>
                      ) : (
                        <span />
                      )}

                      {canCancel && onCancelApproved && (
                        <ConfirmDialog
                          title="Cancel this approved leave?"
                          description="The class teacher will expect your child in class on these dates, and the register will be marked as usual. Approved leave can be cancelled up to its first day."
                          confirmLabel="Cancel leave"
                          destructive
                          onConfirm={() => onCancelApproved(request.id)}
                          trigger={
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 text-destructive"
                              disabled={busy}
                            >
                              Cancel leave
                            </Button>
                          }
                        />
                      )}

                      {canWithdraw && onWithdraw && (
                        <ConfirmDialog
                          title="Withdraw this request?"
                          description="The class teacher will no longer see it waiting for a decision. You can always apply again."
                          confirmLabel="Withdraw"
                          destructive
                          onConfirm={() => onWithdraw(request.id)}
                          trigger={
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 text-destructive"
                              disabled={busy}
                            >
                              Withdraw
                            </Button>
                          }
                        />
                      )}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
