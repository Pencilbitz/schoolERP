'use client';

import { Ban, Clock, Loader2, Undo2, X } from '@/components/icons';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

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
import {
  decideCancellationRequest,
  withdrawCancellationRequest,
} from '@/features/fees/actions';
import { ApprovalChainCell } from '@/features/fees/approval-chain-cell';
import { OWN_REQUEST_DEADLOCK } from '@/features/fees/approval-policy';
import { MODE_LABELS } from '@/features/fees/collection-rules';
import { LedgerNote, LedgerRow, LedgerSheet } from '@/features/fees/ui';
import type { QueuedCancellation } from '@/features/fees/cancellation-queue';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency, formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/** The audit wrapper's own floor for a refusal, restated so the form can mark it. */
const MIN_NOTE = 4;

/**
 * Receipts waiting to be struck, and the decisions on them (0280).
 *
 * ── Why this sits on the cancel screen and not in its own tab ──────────────
 * Because the person who decides one of these has to look at the receipt to do
 * it — who paid, when, how much, and what else that family has paid — and the
 * register with all of that in it is on this page. A separate approvals screen
 * would show the request beautifully and answer none of the questions somebody
 * actually asks before agreeing to un-receive money.
 *
 * ── Why refusing demands a sentence and approving does not ─────────────────
 * Approving agrees with the reason already on the request. Refusing contradicts
 * it, and the clerk who has to go back to a family standing at the window needs
 * to know what they are contradicting it with. The database enforces the same
 * asymmetry, so this is the message rather than the rule.
 */
export function CancellationQueue({
  requests,
  canApprove,
  fourEyes,
}: {
  requests: QueuedCancellation[];
  /** The `approve` grant, and a year still open. Resolved on the server. */
  canApprove: boolean;
  /**
   * Whether the school forbids deciding your own request.
   *
   * Passed in rather than assumed, because the screen must not be stricter than
   * the rule. The Approvals tab offers a school the choice — a one-person
   * office genuinely is both the clerk and the authority — and a queue that
   * hid the buttons anyway would leave that school unable to decide anything
   * it raised, with nothing on screen explaining why.
   */
  fourEyes: boolean;
}) {
  const [target, setTarget] = useState<{
    request: QueuedCancellation;
    approve: boolean;
  } | null>(null);

  const waiting = requests.filter((row) => row.status === 'pending');
  const decided = requests.filter((row) => row.status !== 'pending');

  if (requests.length === 0) return null;

  return (
    <>
      <LedgerSheet
        caption={
          waiting.length > 0
            ? `${waiting.length} receipt${waiting.length === 1 ? '' : 's'} waiting to be struck`
            : 'Recently decided cancellations'
        }
        tone={waiting.length > 0 ? 'warning' : 'default'}
        note={
          waiting.length > 0
            ? 'Nothing here has been cancelled. Each of these receipts is still standing, still settling what it settled, and the family’s dues have not moved.'
            : 'What was asked for and what was decided, so the same request is not raised twice.'
        }
        aside={
          waiting.length > 0 ? (
            <span className="text-sm font-semibold tabular-nums text-warning-strong">
              {formatCurrency(waiting.reduce((sum, row) => sum + row.amount, 0))}
            </span>
          ) : undefined
        }
      >
        {waiting.length > 0 && !canApprove && (
          <LedgerNote tone="info" icon={<Clock className="size-4" aria-hidden />}>
            You can see what is waiting but not decide it — that needs the{' '}
            <strong>Approve</strong> permission on Fees. Whoever the band names is the person this is
            actually waiting on, and it is shown on each row.
          </LedgerNote>
        )}

        {[...waiting, ...decided].map((request) => (
          <RequestRow
            key={request.id}
            request={request}
            canApprove={canApprove}
            fourEyes={fourEyes}
            onDecide={(approve) => setTarget({ request, approve })}
          />
        ))}
      </LedgerSheet>

      <DecisionDialog target={target} onDone={() => setTarget(null)} />
    </>
  );
}

const STATUS: Record<
  QueuedCancellation['status'],
  { label: string; tone: string }
> = {
  pending: { label: 'Waiting', tone: 'bg-warning/15 text-warning-strong' },
  approved: { label: 'Struck', tone: 'bg-destructive-subtle text-destructive' },
  rejected: { label: 'Refused', tone: 'bg-muted text-muted-foreground' },
  withdrawn: { label: 'Taken back', tone: 'bg-muted text-muted-foreground' },
};

function RequestRow({
  request,
  canApprove,
  fourEyes,
  onDecide,
}: {
  request: QueuedCancellation;
  canApprove: boolean;
  fourEyes: boolean;
  onDecide: (approve: boolean) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const waiting = request.status === 'pending';
  /* Their own request, at a school that forbids deciding it. Both halves
     matter: with the two-person rule off, the person who asked may decide, and
     `decideCancellationRequest` allows it. */
  const barred = request.ownRequest && fourEyes;

  function withdraw() {
    startTransition(async () => {
      const done = toastResult(
        await withdrawCancellationRequest(request.id),
        `Request against receipt ${request.receiptNo ?? ''} taken back.`,
      );
      if (done !== undefined) router.refresh();
    });
  }

  return (
    <LedgerRow full className={cn(!waiting && 'bg-muted/25')}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 space-y-1">
          <p className="font-medium">
            <span className="font-mono">{request.receiptNo ?? 'no number'}</span>
            <span
              className={cn(
                'ml-2 inline-block rounded-full px-2 py-0.5 text-xs font-medium',
                STATUS[request.status].tone,
              )}
            >
              {STATUS[request.status].label}
            </span>
          </p>

          <p className="text-sm">
            {request.studentId ? (
              <Link
                href={`/students/${request.studentId}/fees`}
                className="hover:underline"
              >
                {request.studentName}
              </Link>
            ) : (
              request.studentName
            )}
            {request.admissionNo && (
              <span className="text-muted-foreground"> · {request.admissionNo}</span>
            )}
            {request.className && (
              <span className="text-muted-foreground"> · {request.className}</span>
            )}
          </p>

          {/* The reason is the whole request. Given a line of its own rather
              than squeezed beside the figures, because it is what the person
              deciding is actually deciding. */}
          <p className="max-w-prose text-sm text-muted-foreground">“{request.reason}”</p>

          <p className="text-xs text-muted-foreground">
            Asked by {request.requestedByName ?? 'somebody since removed'} on{' '}
            {formatDate(request.requestedOn.slice(0, 10))}
            {request.mode && ` · paid by ${MODE_LABELS[request.mode] ?? request.mode}`}
            {request.paidOn && ` on ${formatDate(request.paidOn.slice(0, 10))}`}
          </p>

          {request.decidedByName && (
            <p className="text-xs text-muted-foreground">
              {request.status === 'approved' ? 'Struck' : 'Decided'} by {request.decidedByName}
              {request.decidedOn && ` on ${formatDate(request.decidedOn.slice(0, 10))}`}
              {request.decisionNote && ` — “${request.decisionNote}”`}
            </p>
          )}
        </div>

        <div className="flex shrink-0 flex-col items-end gap-2">
          <p className="text-lg font-semibold tabular-nums">{formatCurrency(request.amount)}</p>

          {waiting && <ApprovalChainCell chain={request.chain} />}

          {waiting && (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {request.ownRequest && (
                <Button size="sm" variant="ghost" onClick={withdraw} disabled={pending}>
                  {pending ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                  ) : (
                    <Undo2 className="size-4" aria-hidden />
                  )}
                  Take it back
                </Button>
              )}

              {canApprove && !barred && (
                <>
                  <Button size="sm" variant="outline" onClick={() => onDecide(false)}>
                    <X className="size-4" aria-hidden />
                    Refuse
                  </Button>
                  <Button size="sm" variant="destructive" onClick={() => onDecide(true)}>
                    <Ban className="size-4" aria-hidden />
                    Strike it
                  </Button>
                </>
              )}

              {canApprove && barred && (
                /* Said rather than hidden: the person who asked is the one who
                   needs to know why they cannot also wave it through — and when
                   the band names THEM, "somebody else decides it" would send
                   them to wait for a colleague who cannot exist. */
                <p
                  className={cn(
                    'max-w-xs text-xs',
                    request.chain?.yours ? 'text-warning-strong' : 'text-muted-foreground',
                  )}
                >
                  {request.chain?.yours
                    ? OWN_REQUEST_DEADLOCK
                    : 'You asked for this — somebody else decides it.'}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </LedgerRow>
  );
}

function DecisionDialog({
  target,
  onDone,
}: {
  target: { request: QueuedCancellation; approve: boolean } | null;
  onDone: () => void;
}) {
  const router = useRouter();
  const [note, setNote] = useState('');
  const [pending, startTransition] = useTransition();

  const approve = target?.approve ?? false;
  const short = !approve && note.trim().length < MIN_NOTE;

  /* The last signature does the striking; an earlier one only signs. Saying
     which of the two this is stops an approver believing they have reversed a
     payment when they have passed it up a chain. */
  const last =
    !target?.request.chain ||
    target.request.chain.total === 0 ||
    target.request.chain.signed + 1 >= target.request.chain.total;

  function submit() {
    if (!target || short) return;
    startTransition(async () => {
      const done = toastResult(
        await decideCancellationRequest({
          id: target.request.id,
          decision: approve ? 'approved' : 'rejected',
          note: note.trim(),
        }),
        approve
          ? last
            ? `Receipt ${target.request.receiptNo ?? ''} struck — the dues it settled have reopened.`
            : 'Signed. It now goes to the next approver.'
          : `Cancellation refused — receipt ${target.request.receiptNo ?? ''} stands.`,
      );
      if (done) {
        setNote('');
        onDone();
        router.refresh();
      }
    });
  }

  return (
    <Dialog
      open={Boolean(target)}
      onOpenChange={(next) => {
        if (!next) {
          setNote('');
          onDone();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {approve ? 'Strike' : 'Refuse to strike'} receipt {target?.request.receiptNo}
          </DialogTitle>
          <DialogDescription>
            {approve ? (
              last ? (
                <>
                  {target ? formatCurrency(target.request.amount) : ''} stops counting as
                  received and the dues it settled reopen. The receipt number stays used and the
                  paper stays printable, stamped CANCELLED, so the office can show a parent what
                  was reversed.
                </>
              ) : (
                <>
                  Your signature is recorded and the request moves to the next approver. Nothing
                  is struck yet — {target ? formatCurrency(target.request.amount) : ''} still
                  counts as received.
                </>
              )
            ) : (
              <>
                The receipt stands and nothing changes on the family’s account. The person who
                asked will see your reason, so write the one you would give them at the counter.
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        {target && (
          <p className="rounded-md border border-border bg-surface/60 px-3 py-2 text-sm">
            <span className="text-muted-foreground">They asked because: </span>
            {target.request.reason}
          </p>
        )}

        <div className="grid gap-2">
          <Label htmlFor="cancel-decision-note">
            {approve ? 'Note (optional)' : 'Why it is refused'}
          </Label>
          <Textarea
            id="cancel-decision-note"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            rows={2}
            maxLength={300}
            placeholder={
              approve
                ? 'Agreed — the family did pay twice on the 4th.'
                : 'The second payment was for Term 2, not a duplicate.'
            }
          />
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onDone} disabled={pending}>
            Back
          </Button>
          <Button
            variant={approve ? 'destructive' : 'default'}
            onClick={submit}
            disabled={pending || short}
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {approve ? (last ? 'Strike the receipt' : 'Sign it') : 'Refuse'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
