'use client';

import {
  Ban,
  Download,
  FileWarning,
  Loader2,
  Printer,
  ReceiptText,
  Search,
  Undo2,
} from '@/components/icons';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { notifyActionFailure } from '@/components/feedback/notice';
import { renderFeeReceipt, renderReversalDocument } from '@/features/fees/actions';
import { MODE_LABELS } from '@/features/fees/collection-rules';
import type { PastReceipt, PastRefund, ReceiptHistory } from '@/features/fees/receipt-history';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency, formatDate } from '@/lib/format';
import {
  documentFileName,
  downloadPdf,
  printHtml,
  warmPdfRenderer,
} from '@/lib/print-frame';
import { cn } from '@/lib/utils';

/**
 * Every receipt this family has been handed, at the top of the counter.
 *
 * ── Why it is a button and not a panel ─────────────────────────────────────
 * The counter's job is taking a payment, and a list of eleven old receipts
 * printed above the bill would push the thing the clerk came to do below the
 * fold on every single visit for the sake of a request that comes up once a
 * week. So the top of the screen carries the FACT — "9 receipts · ₹1,24,000" —
 * which is worth reading every time, and the list itself is one press away.
 *
 * ── Why print and download are both offered ────────────────────────────────
 * They are two different requests. "Give me a copy" is paper and is printed at
 * the window; "email it to me" is a file, and a clerk who only had Print had to
 * print to PDF, find the file, and attach it. `downloadPdf` hands over the
 * finished PDF, laid out from the same markup the print sheet gets — the same
 * thing every other reprint in this module produces.
 *
 * ── Why nothing here is rendered until it is asked for ─────────────────────
 * The HTML of a receipt is a template merge on the server. Rendering eleven of
 * them to populate a list nobody may open would put that work on every counter
 * load; each row fetches its own document on the click that needs it, and says
 * so with a spinner on that row rather than on the whole dialog.
 */
export function ReceiptHistoryPanel({
  history,
  studentName,
  canPrint,
}: {
  history: ReceiptHistory;
  studentName: string;
  /** Without the print grant nothing here can produce paper — see below. */
  canPrint: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState('');

  const { receipts, total, liveCount, voidCount, refundedTotal, refundsWaiting } = history;

  /**
   * Search over what is actually printed on the paper.
   *
   * A parent asking for an old receipt quotes one of four things: the number on
   * it, the year, roughly what it was for, or the amount. All four are matched
   * as plain text against the row, because a clerk with somebody at the window
   * does not want to choose a field first.
   */
  const shown = useMemo(() => {
    const needle = term.trim().toLowerCase();
    if (!needle) return receipts;
    return receipts.filter((receipt) =>
      [
        receipt.receiptNo,
        receipt.feeFor,
        receipt.sessionName,
        receipt.referenceNo,
        MODE_LABELS[receipt.mode],
        String(receipt.amount),
        formatDate(receipt.paidOn),
        // The voucher number too: a family asking about money they were given
        // back quotes the paper they were handed, which is the refund's number
        // and not the receipt's.
        ...receipt.refunds.map((refund) => refund.refundNo ?? ''),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(needle),
    );
  }, [receipts, term]);

  /** Grouped by the year the money was collected for — how it is asked for. */
  const groups = useMemo(() => {
    const byYear = new Map<string, PastReceipt[]>();
    for (const receipt of shown) {
      const key = receipt.sessionName ?? 'No academic year on the receipt';
      const bucket = byYear.get(key);
      if (bucket) bucket.push(receipt);
      else byYear.set(key, [receipt]);
    }
    return [...byYear.entries()];
  }, [shown]);

  /* Nothing collected yet — a new admission, a child whose family has never
     paid at this counter. A button that opens an empty dialog is furniture. */
  if (receipts.length === 0) {
    return (
      <span className="flex items-center gap-1.5 rounded-md border border-dashed border-border px-2.5 py-1.5 text-xs text-muted-foreground">
        <ReceiptText className="size-3.5" aria-hidden />
        No receipts yet
      </span>
    );
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <ReceiptText className="size-4" aria-hidden />
          Past receipts
          {/* The count and the money, on the button. It is the answer to
              "has this family paid before" without opening anything. */}
          <span className="ml-1 rounded-full bg-muted px-1.5 py-0.5 text-[0.7rem] font-semibold tabular-nums">
            {liveCount}
          </span>
        </Button>
      </DialogTrigger>

      {/* `flex`, not the base `grid`, and `sm:max-w-3xl` rather than
          `max-w-3xl`: the dialog's own `sm:max-w-lg` wins over an unprefixed
          width at every size that matters, and a grid gives the scroller no
          row to shrink into — so the list ran past the bottom of the sheet
          instead of scrolling inside it. */}
      <DialogContent className="flex max-h-[86vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
        <DialogHeader className="shrink-0 px-5 py-4 pr-12">
          <DialogTitle>Past receipts — {studentName}</DialogTitle>
          <DialogDescription>
            {liveCount} {liveCount === 1 ? 'receipt' : 'receipts'} totalling{' '}
            <strong className="font-semibold text-foreground tabular-nums">
              {formatCurrency(total)}
            </strong>
            , across every year this child has been enrolled.
            {voidCount > 0 &&
              ` ${voidCount} cancelled or bounced ${voidCount === 1 ? 'receipt is' : 'receipts are'} listed too, and counted in neither figure.`}
            {refundedTotal > 0 && (
              <>
                {' '}
                <strong className="font-semibold text-foreground tabular-nums">
                  {formatCurrency(refundedTotal)}
                </strong>{' '}
                of it has been refunded — the voucher for each is on its receipt.
              </>
            )}
            {refundsWaiting > 0 &&
              ` A further ${formatCurrency(refundsWaiting)} has been asked for and not yet decided, so it has not left the school.`}
          </DialogDescription>
        </DialogHeader>

        {/* Search sits above the scroller, not inside it, so it cannot scroll
            away from a clerk who is looking for something. */}
        <div className="shrink-0 border-b border-border bg-surface/50 px-5 py-3">
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <input
              value={term}
              onChange={(event) => setTerm(event.target.value)}
              placeholder="Receipt number, year, amount, or what it was for"
              aria-label="Search this student’s receipts"
              className="h-9 w-full rounded-md border border-input bg-background pl-8 pr-3 text-sm"
            />
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {shown.length === 0 ? (
            <p className="px-5 py-10 text-center text-sm text-muted-foreground">
              No receipt on this student matches “{term.trim()}”.
            </p>
          ) : (
            groups.map(([year, rows]) => (
              <section key={year}>
                <h3 className="sticky top-0 z-10 border-b border-border bg-surface px-5 py-2 text-[0.65rem] font-semibold tracking-[0.1em] text-surface-foreground uppercase">
                  {year}
                  <span className="ml-2 font-normal tracking-normal text-muted-foreground normal-case">
                    {rows.length} {rows.length === 1 ? 'receipt' : 'receipts'}
                  </span>
                </h3>
                <ul className="divide-y divide-border">
                  {rows.map((receipt) => (
                    <ReceiptRow key={receipt.id} receipt={receipt} canPrint={canPrint} />
                  ))}
                </ul>
              </section>
            ))
          )}
        </div>

        {!canPrint && (
          <p className="border-t border-border bg-warning-subtle/40 px-5 py-2.5 text-xs">
            You may read this list but not produce paper from it. Printing a receipt needs the
            print permission on Fees.
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * One refund against one receipt, on the receipt's own row.
 *
 * ── Why the voucher prints from here ───────────────────────────────────────
 * It is the paper the school signed when it handed the money over, and the
 * moment it is asked for is the moment the family is at the window asking about
 * that payment. Sending a clerk to the refund register to find it means leaving
 * a half-built collection, which is the thing this whole panel exists to avoid.
 *
 * A refund nobody has decided has no voucher and must not appear to have one:
 * printing an instruction to pay out against a request the school has not
 * agreed to is how a counter hands over money that is later refused. So the
 * button is absent, and the row says why.
 */
function RefundLine({ refund, canPrint }: { refund: PastRefund; canPrint: boolean }) {
  const [pending, startTransition] = useTransition();

  function printVoucher() {
    startTransition(async () => {
      const result = await renderReversalDocument('fee_refund_voucher', refund.id);
      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }
      printHtml(result.data.html);
    });
  }

  const tone =
    refund.status === 'approved'
      ? 'text-destructive'
      : refund.status === 'pending'
        ? 'text-warning-strong'
        : 'text-muted-foreground';

  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
      <Undo2 className={cn('size-3 shrink-0', tone)} aria-hidden />
      <span className={cn('font-medium tabular-nums', tone)}>
        {refund.status === 'approved'
          ? `${formatCurrency(refund.amount)} refunded`
          : refund.status === 'pending'
            ? `${formatCurrency(refund.amount)} refund waiting on a decision`
            : `${formatCurrency(refund.amount)} refund refused`}
      </span>
      {refund.refundNo && (
        <span className="font-mono text-muted-foreground">{refund.refundNo}</span>
      )}
      {refund.decidedOn && (
        <span className="text-muted-foreground tabular-nums">
          {formatDate(refund.decidedOn.slice(0, 10))}
        </span>
      )}
      <span className="min-w-0 truncate text-muted-foreground">{refund.reason}</span>

      {canPrint && refund.status === 'approved' && (
        <Button
          variant="ghost"
          size="sm"
          className="h-6 px-1.5"
          onClick={printVoucher}
          disabled={pending}
          title="Print the refund voucher"
        >
          {pending ? (
            <Loader2 className="size-3 animate-spin" aria-hidden />
          ) : (
            <Printer className="size-3" aria-hidden />
          )}
          <span className="sr-only">Print refund voucher {refund.refundNo ?? ''}</span>
        </Button>
      )}
    </li>
  );
}

/** The tone a receipt's standing is read in. */
const STATE: Record<
  PastReceipt['state'],
  { label: string; variant: 'success' | 'destructive' | 'warning'; rail: string }
> = {
  live: { label: 'Paid', variant: 'success', rail: 'border-l-success' },
  cancelled: { label: 'Cancelled', variant: 'destructive', rail: 'border-l-destructive' },
  bounced: { label: 'Bounced', variant: 'warning', rail: 'border-l-warning' },
};

function ReceiptRow({ receipt, canPrint }: { receipt: PastReceipt; canPrint: boolean }) {
  const [pending, startTransition] = useTransition();
  /** Which button is working, so only that one shows a spinner. */
  const [busy, setBusy] = useState<'print' | 'download' | 'note' | null>(null);
  const tone = STATE[receipt.state];
  const voided = receipt.state !== 'live';

  /**
   * One fetch for both buttons.
   *
   * Print and download differ in what they do with the document, never in how
   * it is produced — two code paths would be two chances for the paper and the
   * file to stop being the same receipt.
   */
  function fetchAndUse(what: 'print' | 'download') {
    setBusy(what);
    startTransition(async () => {
      const result = await renderFeeReceipt(receipt.id);
      if (!result.ok) {
        setBusy(null);
        notifyActionFailure(result);
        return;
      }
      if (what === 'print') {
        setBusy(null);
        printHtml(result.data.html);
      } else {
        const saved = await downloadPdf(result.data.html, documentFileName(result.data.title));
        setBusy(null);
        if (saved) toast.success(`${result.data.title} saved as a PDF.`);
      }
    });
  }

  /**
   * The cancellation note (0276), for a receipt that no longer stands.
   *
   * Offered only where the trigger actually stamped a number: receipts voided
   * before 0276 have no note behind them, and a button that always failed for
   * the school's older cancellations would be a button nobody trusted.
   */
  function fetchNote() {
    setBusy('note');
    startTransition(async () => {
      const result = await renderReversalDocument('fee_cancellation_note', receipt.id);
      setBusy(null);
      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }
      printHtml(result.data.html);
    });
  }

  return (
    <li
      className={cn(
        'flex flex-wrap items-center gap-x-4 gap-y-2 border-l-4 px-5 py-3 transition-colors hover:bg-accent/30',
        tone.rail,
        voided && 'bg-muted/30',
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={cn(
              'font-semibold tabular-nums',
              voided && 'text-muted-foreground line-through',
            )}
          >
            {receipt.receiptNo ?? 'No receipt number'}
          </span>
          <Badge variant={tone.variant}>{tone.label}</Badge>
          {receipt.otherYear && (
            <Badge variant="secondary" title="Taken at an earlier year’s counter">
              Earlier enrolment
            </Badge>
          )}
        </div>

        <p className="mt-0.5 truncate text-xs text-muted-foreground">{receipt.feeFor}</p>

        <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
          <span className="tabular-nums">{formatDate(receipt.paidOn)}</span>
          <span>{MODE_LABELS[receipt.mode]}</span>
          {receipt.referenceNo && <span className="tabular-nums">Ref {receipt.referenceNo}</span>}
          {receipt.fineAmount > 0 && (
            <span className="tabular-nums">
              incl. {formatCurrency(receipt.fineAmount)} late fee
            </span>
          )}
        </p>

        {/* What went back out against this payment (0067, 0280).
            On the receipt rather than in a list of its own, because "how much
            did we actually keep" is a question about this row — and the voucher
            the school signed prints from here. */}
        {receipt.refunds.length > 0 && (
          <ul className="mt-1.5 space-y-1 border-l-2 border-l-border pl-2.5">
            {receipt.refunds.map((refund) => (
              <RefundLine key={refund.id} refund={refund} canPrint={canPrint} />
            ))}
          </ul>
        )}

        {/* Why it no longer stands, said on the row. A parent holding a piece of
            paper wants the sentence, not a badge. */}
        {voided && (
          <p className="mt-1 flex items-start gap-1.5 text-xs text-muted-foreground">
            {receipt.state === 'bounced' ? (
              <Undo2 className="mt-0.5 size-3 shrink-0 text-warning-strong" aria-hidden />
            ) : (
              <Ban className="mt-0.5 size-3 shrink-0 text-destructive" aria-hidden />
            )}
            <span>
              {receipt.state === 'bounced'
                ? 'The bank returned this instrument, so this money was never collected.'
                : 'This receipt was cancelled and collected nothing.'}
              {receipt.cancellationNo && ` Note ${receipt.cancellationNo}.`}
            </span>
          </p>
        )}
      </div>

      <div className="text-right">
        <p
          className={cn(
            'text-sm font-semibold tabular-nums',
            voided ? 'text-muted-foreground line-through' : 'text-foreground',
          )}
        >
          {formatCurrency(receipt.amount)}
        </p>
        {/* The net, only where something has actually gone back. Shown beneath
            rather than instead of the receipt figure: the paper in the parent's
            hand says the gross, and a counter that quoted only the net could
            not be reconciled against it. */}
        {!voided && receipt.refunded > 0 && (
          <p className="text-xs text-muted-foreground tabular-nums">
            {formatCurrency(receipt.amount - receipt.refunded)} kept
          </p>
        )}
      </div>

      {canPrint && (
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => fetchAndUse('print')}
            disabled={pending}
            title="Print this receipt"
          >
            {busy === 'print' ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Printer className="size-4" aria-hidden />
            )}
            <span className="sr-only sm:not-sr-only">Print</span>
          </Button>
          {/* The engine is started on the way to the button, not on the press.
              Headless Chrome takes about a second and a half to launch and only
              the first download of a server process pays it — see
              `warmPdfRenderer`, which answers once per page however many
              receipts this history lists. */}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => fetchAndUse('download')}
            onPointerEnter={warmPdfRenderer}
            onFocus={warmPdfRenderer}
            disabled={pending}
            title="Save this receipt as a file"
          >
            {busy === 'download' ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Download className="size-4" aria-hidden />
            )}
            <span className="sr-only sm:not-sr-only">Save</span>
          </Button>
          {voided && receipt.cancellationNo && (
            <Button
              variant="ghost"
              size="sm"
              onClick={fetchNote}
              disabled={pending}
              title="Print the cancellation note"
            >
              {busy === 'note' ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <FileWarning className="size-4" aria-hidden />
              )}
              <span className="sr-only">Cancellation note</span>
            </Button>
          )}
        </div>
      )}
    </li>
  );
}
