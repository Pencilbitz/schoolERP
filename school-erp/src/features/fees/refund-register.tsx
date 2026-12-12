'use client';

import { Check, Clock, Loader2, Undo2, X } from '@/components/icons';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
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
import { decideFeeRefund } from '@/features/fees/actions';
import { ApprovalChainCell, type ChainView } from '@/features/fees/approval-chain-cell';
import { OWN_REQUEST_DEADLOCK } from '@/features/fees/approval-policy';
import { MODE_LABELS, type PaymentMode } from '@/features/fees/collection-rules';
import { PrintReversalButton } from '@/features/fees/print-reversal-button';
import { LedgerNote, LedgerRow, LedgerSheet } from '@/features/fees/ui';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency, formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { RefundStatus } from '@/types/database';

export interface RegisterRefund {
  id: string;
  refundNo: string | null;
  amount: number;
  reason: string;
  mode: PaymentMode;
  status: RefundStatus;
  requestedAt: string;
  decidedAt: string | null;
  requestedByName: string | null;
  decidedByName: string | null;
  decisionNote: string | null;
  studentId: string;
  studentName: string;
  admissionNo: string | null;
  className: string | null;
  receiptNo: string | null;
  /** When the money came in. A refund of an old receipt reads differently. */
  receiptPaidOn: string | null;
  /** What it reopens, so an approver is not deciding blind. */
  lines: { label: string; amount: number }[];
  /** True when the signed-in user raised it and so cannot decide it. */
  ownRequest: boolean;
  /** Where the signatures have got to (0280), or null when it is not banded. */
  chain: ChainView | null;
}

const STATUS: Record<RefundStatus, { label: string; tone: string }> = {
  pending: { label: 'Waiting', tone: 'bg-warning/15 text-warning-strong' },
  approved: { label: 'Approved', tone: 'bg-success-subtle text-success-strong' },
  rejected: { label: 'Refused', tone: 'bg-destructive-subtle text-destructive' },
};

const FILTERS: { value: string; label: string }[] = [
  { value: 'pending', label: 'Waiting' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Refused' },
  { value: '__all__', label: 'All' },
];

/**
 * The refund register, and the approval queue.
 *
 * One screen rather than two: an approver wants to see what has already been
 * agreed this month while deciding the next one, and a school with approval
 * switched off still needs somewhere to read what went out.
 *
 * ── Why the rows are ruled rather than boxed ───────────────────────────────
 * They used to be a stack of bordered cards, one per refund, and fifteen of
 * those read as fifteen separate documents to be considered individually. They
 * are a register: one document, many lines, and the eye should be able to run
 * down the money column without a frame interrupting it every eighty pixels.
 * The one thing that IS individual — a row somebody has to decide — keeps a
 * tinted edge, which is a distinction the old design could not draw because
 * every row already had a border.
 */
export function RefundRegister({
  refunds,
  canApprove,
  canPrint,
  fourEyes,
  footer,
}: {
  refunds: RegisterRefund[];
  canApprove: boolean;
  /**
   * Whether the school forbids deciding your own request.
   *
   * The buttons used to be hidden on your own refund unconditionally, from when
   * `decideFeeRefund` refused it unconditionally. It no longer does — the
   * Approvals tab lets a school say one person may be both the clerk and the
   * authority — so hiding them regardless made the screen stricter than the
   * rule and left such a school unable to decide anything it raised.
   */
  fourEyes: boolean;
  /** The `print` grant. Reading the register and producing the voucher that
   *  pays out against it are deliberately different permissions. */
  canPrint: boolean;
  /** The pager, as the sheet's own foot rather than a box beneath it. */
  footer?: React.ReactNode;
}) {
  const [target, setTarget] = useState<{ refund: RegisterRefund; approve: boolean } | null>(null);

  const waiting = refunds.filter((refund) => refund.status === 'pending');
  const yours = waiting.filter((refund) => refund.chain?.yours);

  return (
    <>
      <LedgerSheet
        caption="Refunds"
        note="A refund means the payment did happen and some of it has been returned. The receipt stays valid. Cancelling is the other action, and it means the money was never received."
        tone={waiting.length > 0 ? 'warning' : 'default'}
        aside={<Filters />}
        footer={footer}
      >
        {yours.length > 0 && (
          <LedgerNote tone="warning" icon={<Clock className="size-4" aria-hidden />}>
            <strong>
              {yours.length} refund{yours.length === 1 ? ' is' : 's are'} waiting on your signature
            </strong>{' '}
            — {formatCurrency(yours.reduce((sum, refund) => sum + refund.amount, 0))}. The chain on
            each row says who signed before you and who comes after.
          </LedgerNote>
        )}

        {refunds.length === 0 ? (
          <LedgerRow full>
            <p className="py-6 text-center text-sm text-muted-foreground">
              No refund matches these filters. A refund is raised from the receipt it gives back,
              under{' '}
              <Link href="/fees/cancel" className="font-medium underline underline-offset-2">
                Cancel / Refund
              </Link>
              .
            </p>
          </LedgerRow>
        ) : (
          refunds.map((refund) => (
            <RefundRow
              key={refund.id}
              refund={refund}
              canApprove={canApprove}
              canPrint={canPrint}
              fourEyes={fourEyes}
              onDecide={(approve) => setTarget({ refund, approve })}
            />
          ))
        )}
      </LedgerSheet>

      <DecisionDialog target={target} onDone={() => setTarget(null)} />
    </>
  );
}

function RefundRow({
  refund,
  canApprove,
  canPrint,
  fourEyes,
  onDecide,
}: {
  refund: RegisterRefund;
  canApprove: boolean;
  canPrint: boolean;
  fourEyes: boolean;
  onDecide: (approve: boolean) => void;
}) {
  const waiting = refund.status === 'pending';
  /* Their own, at a school that forbids deciding it — see the note on the prop. */
  const barred = refund.ownRequest && fourEyes;

  return (
    <LedgerRow
      full
      className={cn(
        waiting && 'border-l-2 border-l-warning bg-warning-subtle/20',
        refund.status === 'rejected' && 'bg-muted/25',
      )}
    >
      <div className="grid gap-x-6 gap-y-3 lg:grid-cols-[minmax(0,1fr)_auto]">
        {/* ---- Who, which receipt, and why ------------------------------- */}
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-mono text-sm font-medium">{refund.refundNo ?? 'no number'}</span>
            <span
              className={cn(
                'inline-block rounded-full px-2 py-0.5 text-xs font-medium',
                STATUS[refund.status].tone,
              )}
            >
              {STATUS[refund.status].label}
            </span>
            <span className="text-xs text-muted-foreground">
              against receipt {refund.receiptNo ?? '—'}
              {refund.receiptPaidOn && ` of ${formatDate(refund.receiptPaidOn.slice(0, 10))}`}
            </span>
          </div>

          <p className="text-sm">
            <Link href={`/students/${refund.studentId}/fees`} className="font-medium hover:underline">
              {refund.studentName}
            </Link>
            {refund.admissionNo && (
              <span className="text-muted-foreground"> · {refund.admissionNo}</span>
            )}
            {refund.className && (
              <span className="text-muted-foreground"> · {refund.className}</span>
            )}
          </p>

          <p className="max-w-prose text-sm text-muted-foreground">“{refund.reason}”</p>

          {refund.lines.length > 0 && (
            /* What it reopens. Shown as chips rather than a sentence: approving
               a figure without seeing which instalments come back is approving
               a number, and a comma-separated list of five is not read. */
            <ul className="flex flex-wrap gap-1.5 pt-0.5">
              {refund.lines.map((line) => (
                <li
                  key={line.label}
                  className="rounded-full border border-border bg-surface/60 px-2 py-0.5 text-xs text-muted-foreground"
                >
                  {line.label}
                  <span className="ml-1 font-medium tabular-nums text-foreground">
                    {formatCurrency(line.amount)}
                  </span>
                </li>
              ))}
            </ul>
          )}

          <p className="pt-0.5 text-xs text-muted-foreground">
            Raised by {refund.requestedByName ?? 'somebody since removed'} on{' '}
            {formatDate(refund.requestedAt.slice(0, 10))}
            {refund.decidedByName && (
              <>
                {' · '}
                {refund.status === 'approved' ? 'approved' : 'refused'} by {refund.decidedByName}
                {refund.decidedAt && ` on ${formatDate(refund.decidedAt.slice(0, 10))}`}
              </>
            )}
            {refund.decisionNote && ` — “${refund.decisionNote}”`}
          </p>
        </div>

        {/* ---- How much, who signs, and what can be done about it --------- */}
        <div className="flex shrink-0 flex-col items-start gap-2 lg:items-end">
          <div className="lg:text-right">
            <p className="text-xl font-semibold leading-none tabular-nums">
              {formatCurrency(refund.amount)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              back by {MODE_LABELS[refund.mode] ?? refund.mode}
            </p>
          </div>

          {waiting && <ApprovalChainCell chain={refund.chain} />}

          <div className="flex flex-wrap items-center gap-2 lg:justify-end">
            {/* Only once it is approved, which is also what the action
                enforces. A voucher is an instruction to hand money over, so
                printing one for a request nobody has signed is how a counter
                pays out on a refund that is later refused. */}
            {refund.status === 'approved' && canPrint && (
              <PrintReversalButton
                kind="fee_refund_voucher"
                id={refund.id}
                variant="outline"
                label="Print voucher"
              />
            )}

            {waiting && canApprove && !barred && (
              <>
                <Button size="sm" variant="outline" onClick={() => onDecide(false)}>
                  <X className="size-4" aria-hidden />
                  Refuse
                </Button>
                <Button size="sm" onClick={() => onDecide(true)}>
                  <Check className="size-4" aria-hidden />
                  {refund.chain && refund.chain.total > 0 && !isLastSignature(refund.chain)
                    ? 'Sign'
                    : 'Approve'}
                </Button>
              </>
            )}

            {waiting && barred && (
              /* Said rather than hidden. The person who raised it is the one
                 who needs to know why they cannot also wave it through — and
                 when the band names THEM, "somebody else has to decide it"
                 would send them to wait for a colleague who cannot exist. */
              <p
                className={cn(
                  'max-w-xs text-xs lg:text-right',
                  refund.chain?.yours ? 'text-warning-strong' : 'text-muted-foreground',
                )}
              >
                {refund.chain?.yours
                  ? OWN_REQUEST_DEADLOCK
                  : 'You raised this — somebody else has to decide it.'}
              </p>
            )}
          </div>
        </div>
      </div>
    </LedgerRow>
  );
}

/** Whether signing now finishes the chain, or only passes it upward. */
function isLastSignature(chain: ChainView): boolean {
  return chain.total === 0 || chain.signed + 1 >= chain.total;
}

function DecisionDialog({
  target,
  onDone,
}: {
  target: { refund: RegisterRefund; approve: boolean } | null;
  onDone: () => void;
}) {
  const router = useRouter();
  const [note, setNote] = useState('');
  const [pending, startTransition] = useTransition();

  const approve = target?.approve ?? false;
  /* A chain of three is two signatures that change nothing and one that does.
     Which of the two this is decides what the dialog may promise. */
  const last = !target?.refund.chain || isLastSignature(target.refund.chain);

  function submit() {
    if (!target) return;
    startTransition(async () => {
      const done = toastResult(
        await decideFeeRefund({
          id: target.refund.id,
          decision: approve ? 'approved' : 'rejected',
          note: note.trim(),
        }),
        approve
          ? last
            ? `Refund ${target.refund.refundNo ?? ''} approved — the dues have reopened.`
            : 'Signed. It now goes to the next approver.'
          : `Refund ${target.refund.refundNo ?? ''} refused.`,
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
        <DialogHeader icon={Undo2}>
          <DialogTitle>
            {approve ? (last ? 'Approve' : 'Sign') : 'Refuse'} refund{' '}
            {target?.refund.refundNo}
          </DialogTitle>
          <DialogDescription>
            {approve ? (
              last ? (
                <>
                  {target ? formatCurrency(target.refund.amount) : ''} stops counting as received
                  and the instalments it names reopen. The receipt stays live — the payment did
                  happen — and a voucher can be printed against this once it is approved.
                </>
              ) : (
                <>
                  Your signature is recorded and the refund moves to the next approver. Nothing
                  reopens yet, and no voucher can be printed until the chain is complete.
                </>
              )
            ) : (
              <>
                The refund is refused, and its claim on the receipt is released. A different
                one can then be raised against the same payment.
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        {target && (
          <div className="space-y-2 rounded-md border border-border bg-surface/60 px-3 py-2 text-sm">
            <p>
              <span className="text-muted-foreground">Raised because: </span>
              {target.refund.reason}
            </p>
            {target.refund.lines.length > 0 && (
              <p className="text-xs text-muted-foreground">
                Reopens {target.refund.lines.map((line) => line.label).join(', ')}.
              </p>
            )}
          </div>
        )}

        <div className="grid gap-2">
          <Label htmlFor="decision-note">Note (optional)</Label>
          <Textarea
            id="decision-note"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            rows={2}
            maxLength={300}
          />
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onDone} disabled={pending}>
            Back
          </Button>
          <Button
            variant={approve ? 'default' : 'destructive'}
            onClick={submit}
            disabled={pending}
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {approve ? (last ? 'Approve' : 'Sign it') : 'Refuse'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The status filter, as segments rather than a dropdown.
 *
 * Four options, one of which is where the reader almost always wants to be.
 * A select hides three of the four behind a click and hides WHICH one is
 * active behind a glance at a closed control — on a queue whose whole purpose
 * is "is anything waiting", that is the one fact the chrome should never make
 * anybody hunt for.
 */
function Filters() {
  const router = useRouter();
  const params = useSearchParams();
  const active = params.get('status') ?? 'pending';

  return (
    <div
      role="group"
      aria-label="Filter refunds by status"
      className="flex flex-wrap gap-1 rounded-lg border border-border bg-surface/60 p-1"
    >
      {FILTERS.map((filter) => (
        <button
          key={filter.value}
          type="button"
          aria-pressed={active === filter.value}
          onClick={() => {
            const next = new URLSearchParams(params.toString());
            next.set('status', filter.value);
            next.delete('page');
            router.push(`?${next.toString()}`);
          }}
          className={cn(
            'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
            active === filter.value
              ? 'bg-primary text-primary-foreground'
              : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
          )}
        >
          {filter.label}
        </button>
      ))}
    </div>
  );
}
