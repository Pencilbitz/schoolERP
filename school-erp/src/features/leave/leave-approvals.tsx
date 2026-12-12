'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { CalendarClock, Check, Loader2, X } from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { decideLeaveRequest } from '@/features/leave/actions';
import type { LeaveDocument } from '@/features/leave/attachments';
import { dayCount, leaveDateRange } from '@/features/leave/leave-display';
import { LeaveDocumentRows } from '@/features/leave/leave-documents';
import { LeaveHistoryButton } from '@/features/leave/leave-request-dialog';
import { PersonAvatar } from '@/features/leave/person-avatar';
import type { LeaveRequestBalance, LeaveRequestWithNames } from '@/features/leave/queries';
import { useTransition } from '@/hooks/use-transition';
import { formatRelative } from '@/lib/format';
import { toastResult } from '@/lib/forms';

/**
 * The approval queue for one section of requests — "waiting on you" or "every
 * pending request in the school". Two instances of this on one page, same as
 * the fee concession approve screen, each with its own list of rows.
 *
 * Cards rather than a four-column table. A decision needs the dates, the day
 * count, the reason and the level it has reached read together, and a table row
 * either truncates the reason to nothing or grows a row three lines tall — at
 * which point it has stopped being a table. The Approve and Refuse buttons sit
 * at a fixed place on every card, so the queue can be worked down without the
 * pointer hunting.
 */
/** "3", "3.5" — the half-day engine means these are not always whole. */
function days(value: number): string {
  const rounded = Math.round(value * 2) / 2;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/**
 * The applicant's balance for the type asked for, and what this request would
 * leave. Red when approving would take it below zero — the school may allow
 * that (LWP, negative balance), but the approver should see it first.
 */
function BalanceLine({
  row,
  balance,
}: {
  row: LeaveRequestWithNames;
  balance: LeaveRequestBalance | undefined;
}) {
  if (!balance) return null;
  if (!balance.countsTowardBalance) {
    return <p className="text-xs text-muted-foreground">{row.leave_type}: no balance limit</p>;
  }
  const after = balance.available - Number(row.total_days);
  return (
    <p className="text-xs text-muted-foreground">
      <span className="font-medium text-foreground">{row.leave_type}:</span>{' '}
      <span className="tabular-nums">
        {days(balance.available)} of {days(balance.entitled)} left
      </span>
      {' · '}
      <span className={after < 0 ? 'font-medium text-destructive' : undefined}>
        {days(after)} after this
      </span>
      {balance.pendingElsewhere > 0 && (
        <> · {days(balance.pendingElsewhere)} more waiting on other requests</>
      )}
    </p>
  );
}

export function LeaveApprovals({
  rows,
  documents = {},
  balances = {},
}: {
  rows: LeaveRequestWithNames[];
  /** The applicant's balance behind each request, keyed by request id (0645). */
  balances?: Record<string, LeaveRequestBalance>;
  /**
   * The papers on each request, keyed by request id.
   *
   * Shown to the decider on the queue itself rather than behind a click: the
   * certificate is usually the whole basis of the decision, and a queue that
   * hides it is a queue decided without it.
   */
  documents?: Record<string, LeaveDocument[]>;
}) {
  const router = useRouter();
  const [deciding, setDeciding] = useState<{
    row: LeaveRequestWithNames;
    decision: 'approved' | 'rejected';
  } | null>(null);
  const [note, setNote] = useState('');
  const [pending, startTransition] = useTransition();

  function open(row: LeaveRequestWithNames, decision: 'approved' | 'rejected') {
    setDeciding({ row, decision });
    setNote('');
  }

  function submit() {
    if (!deciding) return;
    startTransition(async () => {
      const result = await decideLeaveRequest({
        id: deciding.row.id,
        decision: deciding.decision,
        note: note.trim(),
      });
      const done = toastResult(
        result,
        deciding.decision === 'approved' ? 'Leave approved.' : 'Leave refused.',
      );
      if (done !== undefined) {
        setDeciding(null);
        router.refresh();
      }
    });
  }

  if (rows.length === 0) return null;

  return (
    <>
      <ul className="space-y-2">
        {rows.map((row) => (
          <li
            key={row.id}
            className="flex flex-wrap items-start gap-3 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] px-4 py-3.5 transition-colors hover:border-border/70 hover:bg-accent/20"
          >
            <PersonAvatar name={row.staff_name} />

            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <p className="font-medium">{row.staff_name}</p>
                <span className="text-sm text-muted-foreground">{row.leave_type}</span>
              </div>

              <p className="text-sm">
                <span className="font-medium">
                  {leaveDateRange(row.start_date, row.end_date)}
                </span>
                <span className="text-muted-foreground">
                  {' · '}
                  {dayCount(Number(row.total_days))}
                  {row.is_half_day &&
                    ` · ${row.half_day_session === 'second_half' ? 'second' : 'first'} half`}
                </span>
              </p>

              {row.reason && <p className="text-sm text-muted-foreground">{row.reason}</p>}

              <BalanceLine row={row} balance={balances[row.id]} />

              <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                <CalendarClock className="size-3.5 shrink-0" aria-hidden />
                Applied {formatRelative(row.created_at)}
                {/* Where the request has reached, which the queue alone cannot
                    say once a policy configures more than one level. */}
                {row.levelCount > 1 && (
                  <>
                    {' · '}level {row.current_level} of {row.levelCount}
                  </>
                )}
                {/* All of them must approve, so a queue that showed only
                    "level 2 of 3" would not say why the request had not moved
                    after this person clicked Approve. */}
                {row.awaitingNames.length > 1 && (
                  <> · {row.awaitingNames.length} approvers must agree</>
                )}
              </p>

              {/* Read-only here: an approver may open every paper on the
                  application and remove none. 0593 gives them no delete. */}
              {(documents[row.id]?.length ?? 0) > 0 && (
                <div className="pt-1">
                  <LeaveDocumentRows documents={documents[row.id]!} />
                </div>
              )}
            </div>

            <div className="flex shrink-0 gap-2 max-sm:w-full">
              {/* Where it has been so far — who approved the earlier levels. */}
              <LeaveHistoryButton request={row} documents={documents[row.id]} />
              <Button
                size="sm"
                variant="outline"
                onClick={() => open(row, 'rejected')}
                disabled={pending}
                className="max-sm:flex-1"
              >
                <X className="size-4" aria-hidden />
                Refuse
              </Button>
              <Button
                size="sm"
                onClick={() => open(row, 'approved')}
                disabled={pending}
                className="max-sm:flex-1"
              >
                <Check className="size-4" aria-hidden />
                Approve
              </Button>
            </div>
          </li>
        ))}
      </ul>

      <Dialog open={deciding !== null} onOpenChange={(next) => !next && setDeciding(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {deciding?.decision === 'approved'
                ? 'Approve this leave request'
                : 'Refuse this leave request'}
            </DialogTitle>
            <DialogDescription>
              {deciding && (
                <>
                  {deciding.row.staff_name} · {deciding.row.leave_type} ·{' '}
                  {leaveDateRange(deciding.row.start_date, deciding.row.end_date)} ·{' '}
                  {dayCount(Number(deciding.row.total_days))}
                  {deciding.row.is_half_day && ' (half day)'}
                </>
              )}
            </DialogDescription>
          </DialogHeader>

          {/* The content again, at the moment of deciding: the reason and the
              balance, so the dialog alone is enough to decide from. */}
          {deciding && (
            <div className="space-y-1.5 rounded-lg border bg-muted/40 px-3 py-2.5">
              {deciding.row.reason ? (
                <p className="text-sm">{deciding.row.reason}</p>
              ) : (
                <p className="text-sm text-muted-foreground">No reason given.</p>
              )}
              <BalanceLine row={deciding.row} balance={balances[deciding.row.id]} />
            </div>
          )}

          <div className="grid gap-2 py-2">
            {/* A refusal must say why — 0162 raises on an empty note, and the
                schema asks for it too, so the label has to stop calling it
                optional or the first rejection is a surprise error. */}
            <Label htmlFor="decision-note">
              {deciding?.decision === 'rejected' ? 'Reason for refusing' : 'Note (optional)'}
            </Label>
            <Textarea
              id="decision-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              rows={3}
              maxLength={300}
              placeholder={
                deciding?.decision === 'approved'
                  ? 'Cover arranged for these dates.'
                  : 'Clashes with the term exams — please reapply for a different week.'
              }
            />
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeciding(null)} disabled={pending}>
              Cancel
            </Button>
            <Button
              onClick={submit}
              disabled={pending || (deciding?.decision === 'rejected' && note.trim() === '')}
              variant={deciding?.decision === 'rejected' ? 'destructive' : 'default'}
            >
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {pending ? 'Saving…' : deciding?.decision === 'approved' ? 'Approve' : 'Refuse'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
