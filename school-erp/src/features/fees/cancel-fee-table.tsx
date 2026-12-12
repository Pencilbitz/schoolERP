'use client';

import {
  Ban,
  Download,
  FileText,
  Loader2,
  MoreVertical,
  Printer,
  Search,
  SquareArrowOutUpRight,
  TriangleAlert,
  Undo2,
  X,
} from '@/components/icons';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { notifyActionFailure } from '@/components/feedback/notice';
import {
  cancelFeeReceipt,
  renderFeeReceipt,
  renderReversalDocument,
} from '@/features/fees/actions';
import { RefundDialog, type RefundTarget } from '@/features/fees/refund-dialog';
import type { ApprovalBand } from '@/features/fees/approval-band-policy';
import { MODE_LABELS, type PaymentMode } from '@/features/fees/collection-rules';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency, formatDateTime } from '@/lib/format';
import {
  documentFileName,
  downloadPdf,
  printHtml,
  warmPdfRenderer,
} from '@/lib/print-frame';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/** The audit wrapper's own floor, restated so the form can mark the field. */
const MIN_REASON = 10;

/** The schema's ceiling. Restated so the counter can be read while typing. */
const MAX_REASON = 300;

/** The value the URL uses for "not narrowed by this control". */
const ALL = '__all__';

export interface CancellableReceipt {
  id: string;
  receiptNo: string | null;
  amount: number;
  fineAmount: number;
  mode: PaymentMode;
  reference: string | null;
  feeFor: string;
  at: string;
  cancelled: boolean;
  cancelReason: string | null;
  studentId: string | null;
  payerName: string;
  admissionNo: string | null;
  classSection: string | null;
  photoUrl: string | null;
  /** Set when this receipt settled a bank challan, which cancelling reopens. */
  challanNo: string | null;
  /** What it settled, and how much of it has already been claimed back. */
  refund: RefundTarget | null;
  /**
   * Somebody has already asked for this one to be struck (0280).
   *
   * The database refuses a second open request with a unique violation. Saying
   * so on the row stops a clerk typing a reason nobody will ever read.
   */
  cancelPending?: boolean;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('');
}

type Status = 'active' | 'cancelled' | typeof ALL;

/**
 * The filter state, read from the URL rather than held.
 *
 * Shared by the filter bar and the empty state, because "no rows" and "clear
 * the filters" are the same fact seen from two places: an empty table caused by
 * a status left on Cancelled is the commonest confusion on this screen, and the
 * fix has to be reachable from where the confusion is read.
 */
function useReceiptFilters() {
  const router = useRouter();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();

  const raw = params.get('status');
  const status: Status = raw === 'cancelled' ? 'cancelled' : raw === ALL ? ALL : 'active';
  const sessionId = params.get('session') ?? ALL;
  const query = params.get('q') ?? '';

  // Status is left out of nothing-set: the screen opens on Active, so Active is
  // not a narrowing the clerk has to be told about.
  const narrowed = Boolean(query) || sessionId !== ALL || status !== 'active';

  function push(mutate: (next: URLSearchParams) => void) {
    const next = new URLSearchParams(params.toString());
    mutate(next);
    // Any change to what is being listed invalidates which page of it we were on.
    next.delete('page');
    startTransition(() => router.push(`?${next.toString()}`));
  }

  function setParam(key: string, value: string | null) {
    push((next) => {
      if (value) next.set(key, value);
      else next.delete(key);
    });
  }

  function clearAll() {
    push((next) => {
      for (const key of ['q', 'session', 'status']) next.delete(key);
    });
  }

  return { params, pending, status, sessionId, query, narrowed, setParam, clearAll };
}

export function CancelFeeTable({
  receipts,
  canCancel,
  canPrint,
  sessions,
  modes,
  refundNeedsApproval,
  refundBands,
  approverNames,
  cancelQueued,
  footer,
}: {
  receipts: CancellableReceipt[];
  canCancel: boolean;
  canPrint: boolean;
  sessions: { id: string; name: string }[];
  modes: PaymentMode[];
  refundNeedsApproval: boolean;
  /** The school's refund bands, so the dialog can name who signs (0280). */
  refundBands: ApprovalBand[];
  /** Approver id → name, for the same sentence. */
  approverNames: Record<string, string>;
  /**
   * The school has put cancelling behind a queue (0280).
   *
   * Changes what the button does and, more importantly, what the dialog SAYS:
   * "confirm cancellation" on a screen that only files a request is the one
   * sentence that would send a clerk back to a parent with the wrong answer.
   */
  cancelQueued: boolean;
  /**
   * The pager, as this table's own foot.
   *
   * Passed in rather than rendered here because the page owns the counts, but
   * it belongs INSIDE this card: it was a second bordered box floating under
   * the table with a gap between them, which is the shared `DataTable`'s own
   * rule broken — "the count and the page controls belong to the rows above
   * them, and a hairline foot says so more plainly than a gap does". `/fees/collect`
   * already does it this way.
   */
  footer?: React.ReactNode;
}) {
  const [target, setTarget] = useState<CancellableReceipt | null>(null);
  const [refunding, setRefunding] = useState<RefundTarget | null>(null);
  const filters = useReceiptFilters();

  return (
    <>
      <Filters sessions={sessions} filters={filters} />

      {receipts.length === 0 ? (
        <EmptyState filters={filters} />
      ) : (
        <div className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
          {/* Phones: six columns of receipt at 390px is a horizontal scrollbar
              nobody finds. The same rows are set as cards under `md`. */}
          <MobileRows
            receipts={receipts}
            canCancel={canCancel}
            onCancel={setTarget}
            onRefund={setRefunding}
          />

          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[56rem] text-sm">
              <thead className="border-b border-border bg-surface">
                <tr className="text-left [&>th]:px-4 [&>th]:py-2.5 [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:text-surface-foreground [&>th]:uppercase">
                  <th>Student</th>
                  <th>Receipt</th>
                  <th>Paid</th>
                  <th className="text-right">Amount</th>
                  <th>Status</th>
                  <th className="w-12">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {receipts.map((receipt) => (
                  <tr
                    key={receipt.id}
                    className={cn(
                      'transition-colors hover:bg-accent/40',
                      receipt.cancelled && 'bg-destructive-subtle/25',
                    )}
                  >
                    <td className="relative px-4 py-3">
                      {/* A rail rather than `opacity-60` on the row: a faded row
                          fades its cancellation reason too, which is the one
                          thing on it worth reading. */}
                      {receipt.cancelled && (
                        <span
                          className="absolute inset-y-0 left-0 w-[3px] bg-destructive"
                          aria-hidden
                        />
                      )}
                      <div className="flex items-center gap-3">
                        <Avatar className="size-9">
                          {receipt.photoUrl && <AvatarImage src={receipt.photoUrl} alt="" />}
                          <AvatarFallback className="text-xs">
                            {initials(receipt.payerName)}
                          </AvatarFallback>
                        </Avatar>
                        <div className="min-w-0">
                          <p className="truncate font-medium">{receipt.payerName}</p>
                          <p className="truncate text-xs text-muted-foreground">
                            {receipt.admissionNo ?? '—'}
                            {receipt.classSection && ` · ${receipt.classSection}`}
                          </p>
                        </div>
                      </div>
                    </td>

                    <td className="px-4 py-3">
                      <p className="font-mono font-medium">{receipt.receiptNo ?? '—'}</p>
                      <p className="text-xs text-muted-foreground">{formatDateTime(receipt.at)}</p>
                      {receipt.challanNo && (
                        <p className="mt-1 inline-flex items-center gap-1 rounded-sm bg-muted px-1.5 py-0.5 text-[0.65rem] font-medium text-muted-foreground">
                          <FileText className="size-3" aria-hidden />
                          {receipt.challanNo}
                        </p>
                      )}
                    </td>

                    <td className="px-4 py-3">
                      <p>{MODE_LABELS[receipt.mode] ?? receipt.mode}</p>
                      {receipt.reference && (
                        <p className="truncate text-xs text-muted-foreground">
                          {receipt.reference}
                        </p>
                      )}
                      {receipt.feeFor && (
                        <p className="truncate text-xs text-muted-foreground">{receipt.feeFor}</p>
                      )}
                    </td>

                    <td className="px-4 py-3 text-right">
                      <span
                        className={cn(
                          'font-medium tabular-nums',
                          receipt.cancelled && 'text-muted-foreground line-through',
                        )}
                      >
                        {formatCurrency(receipt.amount)}
                      </span>
                      {receipt.fineAmount > 0 && (
                        <span className="block text-xs text-muted-foreground">
                          incl. {formatCurrency(receipt.fineAmount)} fine
                        </span>
                      )}
                    </td>

                    <td className="max-w-[16rem] px-4 py-3">
                      <StatusPill cancelled={receipt.cancelled} />
                      {receipt.cancelled && receipt.cancelReason && (
                        <p
                          className="mt-1 line-clamp-2 text-xs text-muted-foreground"
                          title={receipt.cancelReason}
                        >
                          {receipt.cancelReason}
                        </p>
                      )}
                    </td>

                    <td className="px-4 py-3 text-right">
                      <RowActions
                        receipt={receipt}
                        canCancel={canCancel}
                        canPrint={canPrint}
                        onCancel={setTarget}
                        onRefund={setRefunding}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {footer && <div className="border-t border-border bg-muted/30">{footer}</div>}
        </div>
      )}

      <CancelDialog receipt={target} queued={cancelQueued} onDone={() => setTarget(null)} />
      <RefundDialog
        target={refunding}
        modes={modes}
        needsApproval={refundNeedsApproval}
        bands={refundBands}
        approverNames={approverNames}
        onDone={() => setRefunding(null)}
      />
    </>
  );
}

function StatusPill({ cancelled }: { cancelled: boolean }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium',
        cancelled ? 'bg-destructive-subtle text-destructive' : 'bg-success-subtle text-success-strong',
      )}
    >
      <span
        className={cn('size-1.5 rounded-full', cancelled ? 'bg-destructive' : 'bg-success-strong')}
        aria-hidden
      />
      {cancelled ? 'Cancelled' : 'Active'}
    </span>
  );
}

/** Phones: the table is six columns wide and unreadable at 390px. */
function MobileRows({
  receipts,
  canCancel,
  onCancel,
  onRefund,
}: {
  receipts: CancellableReceipt[];
  canCancel: boolean;
  onCancel: (receipt: CancellableReceipt) => void;
  onRefund: (target: RefundTarget) => void;
}) {
  return (
    <ul className="divide-y divide-border md:hidden">
      {receipts.map((receipt) => (
        <li
          key={receipt.id}
          className={cn('relative px-4 py-3.5', receipt.cancelled && 'bg-destructive-subtle/25')}
        >
          {receipt.cancelled && (
            <span className="absolute inset-y-0 left-0 w-[3px] bg-destructive" aria-hidden />
          )}
          <div className="flex items-start gap-3">
            <Avatar className="size-10 shrink-0">
              {receipt.photoUrl && <AvatarImage src={receipt.photoUrl} alt="" />}
              <AvatarFallback className="text-xs">{initials(receipt.payerName)}</AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-start justify-between gap-2">
                <p className="truncate font-medium">{receipt.payerName}</p>
                <span
                  className={cn(
                    'shrink-0 font-medium tabular-nums',
                    receipt.cancelled && 'text-muted-foreground line-through',
                  )}
                >
                  {formatCurrency(receipt.amount)}
                </span>
              </div>
              <p className="truncate text-xs text-muted-foreground">
                {receipt.admissionNo ?? '—'}
                {receipt.classSection && ` · ${receipt.classSection}`}
              </p>
              <p className="truncate font-mono text-xs">
                {receipt.receiptNo ?? '—'}
                <span className="font-sans text-muted-foreground">
                  {' · '}
                  {MODE_LABELS[receipt.mode] ?? receipt.mode}
                  {' · '}
                  {formatDateTime(receipt.at)}
                </span>
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <StatusPill cancelled={receipt.cancelled} />
                {receipt.challanNo && (
                  <span className="inline-flex items-center gap-1 rounded-sm bg-muted px-1.5 py-0.5 text-[0.65rem] font-medium text-muted-foreground">
                    <FileText className="size-3" aria-hidden />
                    {receipt.challanNo}
                  </span>
                )}
              </div>
              {receipt.cancelled && receipt.cancelReason && (
                <p className="text-xs text-muted-foreground">{receipt.cancelReason}</p>
              )}

              {canCancel && !receipt.cancelled && (
                <div className="flex flex-wrap gap-2 pt-1.5">
                  {receipt.refund && (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => onRefund(receipt.refund!)}
                    >
                      <Undo2 aria-hidden />
                      Refund
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    className="text-destructive"
                    onClick={() => onCancel(receipt)}
                  >
                    <Ban aria-hidden />
                    Cancel
                  </Button>
                  {receipt.studentId && (
                    <Button type="button" size="xs" variant="ghost" asChild>
                      <Link href={`/students/${receipt.studentId}/fees`}>
                        <SquareArrowOutUpRight aria-hidden />
                        Fee card
                      </Link>
                    </Button>
                  )}
                </div>
              )}
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

function RowActions({
  receipt,
  canCancel,
  canPrint,
  onCancel,
  onRefund,
}: {
  receipt: CancellableReceipt;
  canCancel: boolean;
  canPrint: boolean;
  onCancel: (receipt: CancellableReceipt) => void;
  onRefund: (target: RefundTarget) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon" variant="ghost" className="size-8">
          <MoreVertical className="size-4" aria-hidden />
          <span className="sr-only">Actions for receipt {receipt.receiptNo ?? ''}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {canPrint && !receipt.cancelled && (
          <ReceiptItems receiptId={receipt.id} receiptNo={receipt.receiptNo} />
        )}
        {/* And its opposite. A cancelled receipt must NOT be reprintable — that
            is a document asserting a payment the school has voided — but the
            family standing at the counter still needs something in their hand,
            and until 0276 there was nothing to give them. */}
        {canPrint && receipt.cancelled && <CancellationNoteItem receiptId={receipt.id} />}
        {receipt.studentId && (
          <DropdownMenuItem asChild>
            <Link href={`/students/${receipt.studentId}/fees`}>
              <SquareArrowOutUpRight className="size-3.5" aria-hidden />
              Open fee card
            </Link>
          </DropdownMenuItem>
        )}
        {canCancel && !receipt.cancelled && receipt.refund && (
          <DropdownMenuItem onSelect={() => onRefund(receipt.refund!)}>
            <Undo2 className="size-3.5" aria-hidden />
            Refund…
          </DropdownMenuItem>
        )}
        {canCancel && !receipt.cancelled && (
          <>
            <DropdownMenuSeparator />
            {/* Already asked for and not yet decided (0280). Disabled with the
                reason on it rather than removed: an item that vanishes reads as
                a permissions problem, and the clerk goes looking for an
                administrator instead of the queue at the top of this screen. */}
            <DropdownMenuItem
              variant="destructive"
              disabled={receipt.cancelPending}
              onSelect={() => onCancel(receipt)}
            >
              <Ban className="size-3.5" aria-hidden />
              {receipt.cancelPending ? 'Already waiting on a decision' : 'Cancel receipt'}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Nothing to show — and why.
 *
 * A bare "no receipt matches these filters" is the same sentence whether the
 * school has never taken a payment or the status is still on Cancelled from ten
 * minutes ago. The two need different answers, and the second one needs a
 * button.
 */
function EmptyState({ filters }: { filters: ReturnType<typeof useReceiptFilters> }) {
  const { narrowed, status, clearAll } = filters;

  return (
    <div className="rounded-lg border border-dashed border-border px-6 py-14 text-center">
      <Search className="mx-auto size-6 text-muted-foreground" aria-hidden />
      <p className="mt-3 font-medium">
        {narrowed ? 'No receipt matches these filters' : 'No receipts to show'}
      </p>
      <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
        {narrowed
          ? status === 'cancelled'
            ? 'The list is showing cancelled receipts only. Nothing here has been cancelled under the filters as set.'
            : 'Widen the search, or clear the filters to see every receipt taken.'
          : 'Receipts appear here as soon as money is taken at the counter.'}
      </p>
      {narrowed && (
        <Button type="button" variant="outline" size="sm" className="mt-4" onClick={clearAll}>
          <X aria-hidden />
          Clear filters
        </Button>
      )}
    </div>
  );
}

/**
 * The cancellation dialog.
 *
 * ── Why it explains rather than asks "are you sure" ─────────────────────────
 * A school hesitating over this button is trying to work out what happens to
 * the dues, to the fine, to the number and to the paper. "This cannot be
 * undone" answers none of those, so the note answers all of them — and every
 * line of it is a fact about this system, not boilerplate copied from a
 * different product.
 *
 * ── Why the reason is validated here as well as on the server ──────────────
 * `cancelReceiptSchema` rejects anything under ten characters, so a short
 * reason was never accepted — it was simply refused after the round trip, with
 * the submit button greyed out in the meantime and nothing saying why. A clerk
 * reading a dead button assumes the screen is broken, not that they have typed
 * four characters. The button now stays live, the field says what is wrong the
 * moment it is left, and the count is on screen while they type.
 */
function CancelDialog({
  receipt,
  queued,
  onDone,
}: {
  receipt: CancellableReceipt | null;
  /** The school decides cancellations in a queue, so this only asks. */
  queued: boolean;
  onDone: () => void;
}) {
  const router = useRouter();
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  const [tried, setTried] = useState(false);
  const [pending, startTransition] = useTransition();
  const field = useRef<HTMLTextAreaElement>(null);

  const trimmed = reason.trim();
  const error =
    trimmed.length === 0
      ? 'A reason is required — a cancelled receipt is money the school has stopped claiming it received.'
      : trimmed.length < MIN_REASON
        ? `Say a little more — ${MIN_REASON} characters minimum, ${trimmed.length} so far.`
        : null;

  /**
   * When the complaint is allowed to appear.
   *
   * Not on the empty field the dialog opens with. Radix moves focus into the
   * textarea and straight back out again while the dropdown that opened this
   * unmounts, so a plain blur check painted "a reason is required" in red
   * before the clerk had touched the keyboard — the screen telling somebody off
   * for something they have not had a chance to do yet.
   *
   * So: after they have typed and left, or after they have tried to submit.
   */
  const showError = Boolean(error) && (tried || (touched && reason.length > 0));

  /** A refund already claimed against a receipt about to be struck entirely. */
  const claimed = receipt?.refund?.alreadyRefunded ?? 0;

  function reset() {
    setReason('');
    setTouched(false);
    setTried(false);
  }

  function submit() {
    if (!receipt || pending) return;
    if (error) {
      // Shown rather than swallowed: the button was live, so the click has to
      // land somewhere the clerk can see.
      setTried(true);
      field.current?.focus();
      return;
    }

    startTransition(async () => {
      /*
       * No success message passed in: the server decides whether this struck
       * the receipt or filed a request, and only it knows. Telling a clerk
       * "cancelled" for something that is sitting in a queue is how a parent
       * gets told their payment has been reversed when it has not.
       */
      const done = toastResult(await cancelFeeReceipt({ id: receipt.id, reason: trimmed }));
      if (done) {
        toast.success(
          done.queued
            ? done.signatures > 0
              ? `Asked for receipt ${done.receiptNo ?? ''} to be struck — ${done.signatures} signature${
                  done.signatures === 1 ? '' : 's'
                } to collect. It is still standing until then.`
              : `Asked for receipt ${done.receiptNo ?? ''} to be struck. It is still standing until somebody decides.`
            : `Receipt ${done.receiptNo ?? ''} cancelled.`,
        );
        reset();
        onDone();
        router.refresh();
      }
    });
  }

  return (
    <Dialog
      open={Boolean(receipt)}
      onOpenChange={(next) => {
        // Half a cancellation is in flight. Closing the window here would leave
        // the clerk with no idea whether it went through.
        if (pending) return;
        if (!next) {
          reset();
          onDone();
        }
      }}
    >
      <DialogContent className="max-h-[92vh] gap-0 overflow-hidden p-0 sm:max-w-3xl">
        <DialogHeader className="px-6 py-4 pr-12" icon={Ban} tone="destructive">
          <DialogTitle>
            {queued ? 'Ask to cancel receipt' : 'Cancel receipt'} {receipt?.receiptNo ?? ''}
          </DialogTitle>
          <DialogDescription>
            Cancelling says the money was never properly received: the dues it settled reopen and
            the collection stops counting it.{' '}
            {queued
              ? 'At this school, that is a request. Nothing below happens until somebody approves it, and the receipt stays valid in the meantime.'
              : 'It takes effect as soon as you confirm.'}
          </DialogDescription>
        </DialogHeader>

        {receipt && (
          <div className="max-h-[62vh] space-y-4 overflow-y-auto px-6 py-4">
            {/* Who and what, ruled as a strip: the clerk has arrived from a row
                and has to be certain it is the right one before reading on. */}
            <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-3">
              <div className="col-span-2 flex items-center gap-3 bg-card px-4 py-3 sm:col-span-3">
                <Avatar className="size-11">
                  {receipt.photoUrl && <AvatarImage src={receipt.photoUrl} alt="" />}
                  <AvatarFallback>{initials(receipt.payerName)}</AvatarFallback>
                </Avatar>
                <div className="min-w-0">
                  <p className="truncate font-semibold">{receipt.payerName}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {receipt.admissionNo ?? '—'}
                    {receipt.classSection && ` · ${receipt.classSection}`}
                  </p>
                </div>
              </div>
              <Fact label="Receipt no." value={receipt.receiptNo ?? '—'} mono />
              <Fact label="Taken on" value={formatDateTime(receipt.at)} />
              <Fact label="Mode" value={MODE_LABELS[receipt.mode] ?? receipt.mode} />
              <Fact
                label="Amount"
                value={formatCurrency(receipt.amount)}
                hint={
                  receipt.fineAmount > 0
                    ? `incl. ${formatCurrency(receipt.fineAmount)} fine`
                    : undefined
                }
              />
              <Fact label="Paid for" value={receipt.feeFor || '—'} />
              <Fact label="Challan" value={receipt.challanNo ?? 'None'} mono={Boolean(receipt.challanNo)} />
            </div>

            <p className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive-subtle/40 p-3 text-sm">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
              <span>
                <strong>If the money was really received and is being given back</strong>, this is
                the wrong button — close this and use Refund. Cancelling erases a collection from a
                day book that has already been reconciled.
              </span>
            </p>

            {claimed > 0 && (
              <p className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/5 p-3 text-sm">
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-strong" aria-hidden />
                <span>
                  {formatCurrency(claimed)} has already been claimed back on this receipt as a
                  refund. Cancelling it as well says the money was never received AND that some of
                  it was given back — check the refund register before you go on.
                </span>
              </p>
            )}

            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <div className="flex items-baseline justify-between gap-2">
                  <Label htmlFor="cancel-reason">
                    Reason for cancellation
                    <span className="text-destructive" aria-hidden>
                      *
                    </span>
                  </Label>
                  <span
                    className={cn(
                      'text-xs tabular-nums',
                      showError ? 'text-destructive' : 'text-muted-foreground',
                    )}
                  >
                    {trimmed.length}/{MAX_REASON}
                  </span>
                </div>
                <Textarea
                  id="cancel-reason"
                  ref={field}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  onBlur={() => setTouched(true)}
                  rows={4}
                  maxLength={MAX_REASON}
                  required
                  aria-invalid={showError}
                  aria-describedby="cancel-reason-help"
                  className={cn(showError && 'border-destructive focus-visible:ring-destructive/40')}
                  placeholder="Entered twice — the family paid once, on the 4th."
                />
                <p
                  id="cancel-reason-help"
                  aria-live="polite"
                  className={cn(
                    'text-xs',
                    showError ? 'font-medium text-destructive' : 'text-muted-foreground',
                  )}
                >
                  {showError
                    ? error
                    : `Recorded permanently against this receipt and in the audit trail. ${MIN_REASON} characters minimum.`}
                </p>

                {/* The four reasons a receipt is actually struck. Typed out they
                    are the same sentence every time, and a clerk in a hurry
                    types "wrong" — which passes ten characters only by luck. */}
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {COMMON_REASONS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setReason(preset);
                        field.current?.focus();
                      }}
                      className="rounded-full border border-input px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-primary/45 hover:bg-accent hover:text-accent-foreground"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-md border border-border bg-muted/25 p-3 text-sm">
                <p className="mb-2 font-medium">
                  {queued ? 'What approving it will do' : 'What cancelling does'}
                </p>
                <ul className="list-disc space-y-1.5 pl-5 text-xs leading-relaxed text-muted-foreground">
                  <li>
                    Every due this receipt settled comes back. Its allocation lines are kept, and
                    every figure in the product reads them through live receipts only — so nothing
                    has to be unpicked by hand.
                  </li>
                  <li>
                    {formatCurrency(receipt.amount)} stops counting as received, on the fee card,
                    the day book and the dues list.
                  </li>
                  <li>
                    Late fees are <strong>recalculated as at today</strong>, not restored to what
                    they were. A fine is computed from the due date every night and never stored,
                    so a due that reopens is fined for the time it has actually been open.
                  </li>
                  {receipt.challanNo && (
                    <li>
                      Bank challan <strong>{receipt.challanNo}</strong> reopens as unpaid — the
                      money has gone back out, so the demand is live again.
                    </li>
                  )}
                  <li>
                    The receipt number stays used, and the paper can still be printed, stamped
                    CANCELLED. So the office can show a parent what was
                    reversed.
                  </li>
                  <li>
                    This cannot be undone. A payment cancelled in error is re-entered as a new
                    receipt with a new number.
                  </li>
                  {queued && (
                    <li>
                      None of it yet. Until somebody with the authority to decide agrees, this
                      receipt still counts as received and the family still owes what they owed.
                    </li>
                  )}
                </ul>
              </div>
            </div>

          </div>
        )}

        <DialogFooter className="border-t border-border px-6 py-4">
          <Button variant="ghost" onClick={onDone} disabled={pending}>
            Keep it
          </Button>
          <Button variant="destructive" onClick={submit} disabled={pending}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {queued ? 'Send for approval' : 'Confirm cancellation'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Long enough to clear the ten-character floor on their own. */
const COMMON_REASONS = [
  'Entered twice — the family paid once.',
  'Raised against the wrong student.',
  'Wrong amount keyed — being re-entered.',
  'Payment was never actually received.',
];

function Fact({
  label,
  value,
  hint,
  mono,
}: {
  label: string;
  value: string;
  hint?: string;
  mono?: boolean;
}) {
  return (
    <div className="bg-card px-4 py-2.5">
      <p className="text-[0.65rem] font-medium tracking-[0.08em] text-muted-foreground uppercase">
        {label}
      </p>
      <p className={cn('truncate font-semibold', mono && 'font-mono')} title={value}>
        {value}
      </p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/**
 * The note that explains a cancelled receipt.
 *
 * Its own item rather than a mode on `PrintItem`, because the two are never
 * both offered: a live receipt prints a receipt and a cancelled one prints a
 * note, and a single control that changed meaning depending on a row's state is
 * how somebody hands a parent the wrong piece of paper.
 *
 * The failure is shown here, unlike `PrintItem` below, which closes the window
 * silently. This one has a refusal worth reading — a school that has not yet
 * designed a note gets told where to design one, and a silent close would look
 * like a broken button.
 */
function CancellationNoteItem({ receiptId }: { receiptId: string }) {
  const [pending, startTransition] = useTransition();

  return (
    <DropdownMenuItem
      disabled={pending}
      onSelect={(event) => {
        event.preventDefault();
        // Synchronously, for the reason `PrintItem` gives below.
        const win = window.open('', '_blank', 'width=900,height=1000');
        if (!win) {
          toast.error('Your browser blocked the print window. Allow pop-ups for this site.');
          return;
        }
        win.document.write(
          '<p style="font:14px sans-serif;padding:24px">Preparing the cancellation note…</p>',
        );

        startTransition(async () => {
          const result = await renderReversalDocument('fee_cancellation_note', receiptId);
          if (!result.ok) {
            win.close();
            toast.error(result.error, { duration: 10000 });
            return;
          }
          win.document.open();
          win.document.write(result.data.html);
          win.document.close();
        });
      }}
    >
      <Printer className="size-3.5" aria-hidden />
      Print cancellation note
    </DropdownMenuItem>
  );
}

/**
 * The receipt itself — as paper, or as a file.
 *
 * ── Why there are two items where there was one ────────────────────────────
 * This screen is where a receipt is looked up because somebody is disputing
 * it, and "send me a copy of what I signed" is at least as common a request
 * here as "print it again". Download was unreachable: the single item opened a
 * pop-up window holding a self-printing document, so the only route to a file
 * was Save-as-PDF from inside the browser's print sheet.
 *
 * Both items remake the document through the same call, so the paper and the
 * file cannot disagree, and both deliver it without a pop-up — see
 * `ReceiptActions`, which is the same pair in the shape a table row wants.
 * A failure is reported now, rather than silently closing a blank window.
 */
function ReceiptItems({ receiptId, receiptNo }: { receiptId: string; receiptNo: string | null }) {
  const [pending, startTransition] = useTransition();

  /*
   * Mounting IS the signal here, so the warm-up needs no handler.
   *
   * A register warms the PDF engine from `pointerenter` on its Download button.
   * Inside a dropdown that would be close to useless — the pointer is already
   * on the item a fraction of a second before the click, which buys none of
   * the second and a half Chromium takes to launch. But this component only
   * exists while the menu is open, because Radix mounts the content on open,
   * so the mount is the moment the clerk went looking for the receipt. That is
   * the earliest honest signal available and it is a whole menu's worth of
   * reading ahead of the press.
   */
  useEffect(() => warmPdfRenderer(), []);

  function deliver(what: 'print' | 'download') {
    startTransition(async () => {
      const result = await renderFeeReceipt(receiptId);
      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }
      if (what === 'print') {
        printHtml(result.data.html);
        return;
      }
      const saved = await downloadPdf(result.data.html, documentFileName(result.data.title));
      if (saved) toast.success(`${result.data.title} saved as a PDF.`);
    });
  }

  return (
    <>
      <DropdownMenuItem
        disabled={pending}
        onSelect={(event) => {
          event.preventDefault();
          deliver('print');
        }}
      >
        <Printer className="size-3.5" aria-hidden />
        Print receipt
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={pending}
        onSelect={(event) => {
          event.preventDefault();
          deliver('download');
        }}
      >
        <Download className="size-3.5" aria-hidden />
        Download receipt{receiptNo ? ` ${receiptNo}` : ''} as PDF
      </DropdownMenuItem>
    </>
  );
}

/**
 * Filters in the URL, so a cancellation can be found again after the refresh.
 *
 * ── Why the search owns its own row ────────────────────────────────────────
 * This screen is reached with a receipt number in hand — a parent has produced
 * a slip, or the day book has thrown up a figure. Everything else on the bar
 * narrows a list nobody wants to read; the search is what actually gets used,
 * so it gets the width and the submit button.
 *
 * ── Why status is a segmented control and not a dropdown ───────────────────
 * It has three options and it is the one filter that silently empties the
 * table. A word inside a closed select is exactly how a clerk ends up staring
 * at "No receipt matches" with Cancelled still set from last week.
 */
function Filters({
  sessions,
  filters,
}: {
  sessions: { id: string; name: string }[];
  filters: ReturnType<typeof useReceiptFilters>;
}) {
  const { pending, status, sessionId, query, narrowed, setParam, clearAll } = filters;
  const [term, setTerm] = useState(query);

  // The URL is the source of truth for what is being searched, and it can move
  // without this box — "Clear filters" in the empty state below writes it. Sync
  // during render rather than in an effect, which would paint the stale word.
  const [lastQuery, setLastQuery] = useState(query);
  if (query !== lastQuery) {
    setLastQuery(query);
    setTerm(query);
  }

  return (
    <form
      className="rounded-lg border border-border bg-surface/60"
      onSubmit={(event) => {
        event.preventDefault();
        setParam('q', term.trim() || null);
      }}
    >
      <div className="p-3">
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <input
            type="search"
            value={term}
            onChange={(event) => setTerm(event.target.value)}
            aria-label="Search receipts"
            placeholder="Receipt number or reference — then press Enter"
            className="h-10 w-full rounded-md border border-input bg-background pr-24 pl-9 text-sm shadow-xs focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden"
          />
          <div className="absolute top-1/2 right-1.5 flex -translate-y-1/2 items-center gap-1">
            {term && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => {
                  setTerm('');
                  if (query) setParam('q', null);
                }}
              >
                <X className="size-4" aria-hidden />
                <span className="sr-only">Clear the search</span>
              </Button>
            )}
            <Button type="submit" size="sm">
              Search
            </Button>
          </div>
        </div>
        {/* The `or=` filter behind this box is parsed, so the page strips
            punctuation and takes the first forty characters. Two is where it
            starts looking rather than listing everything. */}
        <p className="mt-1.5 text-xs text-muted-foreground">
          Two characters or more. Receipt numbers and bank references only — search a family by
          name on the counter.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-border/70 px-3 py-2.5">
        <Select value={sessionId} onValueChange={(value) => setParam('session', value === ALL ? null : value)}>
          <SelectTrigger size="sm" className="w-48" aria-label="Academic session">
            {/* The label is passed in rather than read back off the selected
                item: Radix fills `SelectValue` when a `SelectItem` mounts, and
                the items live inside `SelectContent`, which stays unmounted
                until the select is opened — so a trigger left to fill itself
                renders blank on first paint. */}
            <SelectValue>
              {sessions.find((row) => row.id === sessionId)?.name ?? 'All sessions'}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All sessions</SelectItem>
            {sessions.map((session) => (
              <SelectItem key={session.id} value={session.id}>
                {session.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div
          role="group"
          aria-label="Receipt status"
          className="inline-flex h-8 items-center rounded-md border border-input bg-background p-0.5"
        >
          {(
            [
              { value: 'active', label: 'Active' },
              { value: 'cancelled', label: 'Cancelled' },
              { value: ALL, label: 'All' },
            ] as const
          ).map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={status === option.value}
              onClick={() =>
                setParam('status', option.value === 'active' ? null : option.value)
              }
              className={cn(
                'h-7 rounded-[5px] px-3 text-xs font-medium transition-colors',
                status === option.value
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {option.label}
            </button>
          ))}
        </div>

        <div className="ml-auto flex items-center gap-2">
          <span
            aria-live="polite"
            className={cn(
              'text-xs whitespace-nowrap text-muted-foreground',
              !pending && 'invisible',
            )}
          >
            Loading…
          </span>
          {narrowed && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => {
                setTerm('');
                clearAll();
              }}
            >
              <X className="size-3.5" aria-hidden />
              Clear all
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}
