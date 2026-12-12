'use client';

import { Download, Printer } from '@/components/icons';
import { useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { notifyActionFailure } from '@/components/feedback/notice';
import { downloadDayBookReceipts, printDayBookReceipts } from '@/features/fees/actions';
import type { DayBookRow } from '@/features/fees/daybook-data';
import { MODE_LABEL } from '@/features/fees/daybook-labels';
import { ReceiptDetailDialog } from '@/features/fees/receipt-detail-dialog';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency, formatDate, formatDateTime } from '@/lib/format';
import { downloadPdf, warmPdfRenderer } from '@/lib/print-frame';
import { cn } from '@/lib/utils';

/**
 * The day's receipts — the register, and the paper behind it.
 *
 * ── Why the table moved into a client component ─────────────────────────────
 * Because of the ticks. The day book's own figures are read straight off the
 * server, and nothing above this needs a browser. What a school asked for is
 * the receipts THEMSELVES for a day — the paper a parent was handed, filed at
 * close of day or sent to an auditor — and "which ones" is a question only a
 * person at the screen can answer. That is state, so this half is a client.
 *
 * The markup below is the table that was in the page, unchanged apart from the
 * tick column. The day book is a screen an accountant already knows how to
 * read, and the whole change here is meant to add a column and two buttons to
 * it rather than to redesign it.
 *
 * ── Why nothing is re-queried on the browser's say-so ──────────────────────
 * The ticks post ids, and the server intersects them with its own answer for
 * the range. So a tick is a filter over what the day book already returned,
 * never a way to ask for a receipt that is not in it.
 */
export function DayBookReceipts({
  rows,
  from,
  to,
  canPrint,
  limit,
}: {
  rows: DayBookRow[];
  from: string;
  to: string;
  /** Whether this clerk may print. The server checks too; this hides a dead button. */
  canPrint: boolean;
  /** How many receipts fit in one file. Past it, the server refuses rather than truncates. */
  limit: number;
}) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [pending, startTransition] = useTransition();

  const all = picked.size > 0 ? rows.filter((row) => picked.has(row.id)) : rows;
  const overLimit = all.length > limit;

  function toggle(id: string) {
    setPicked((was) => {
      const next = new Set(was);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /**
   * Hand the stack over, as paper or as a file.
   *
   * The print window is opened SYNCHRONOUSLY in the click handler, before the
   * action is awaited: `window.open` after an `await` has crossed a task
   * boundary and every current browser blocks it as a pop-up. Five buttons in
   * this codebase now know that.
   *
   * Which ending applies is the SERVER's answer, not this function's guess —
   * `delivery: 'print'` is markup that prints itself, `'file'` is markup on its
   * way to the PDF renderer with no self-printing script in it.
   */
  function deliver(mode: 'print' | 'download') {
    const ids = picked.size > 0 ? [...picked] : undefined;

    const win = mode === 'print' ? window.open('', '_blank', 'width=900,height=1000') : null;
    if (mode === 'print') {
      if (!win) {
        toast.error('Your browser blocked the print window. Allow pop-ups for this site.');
        return;
      }
      win.document.write(
        `<p style="font:14px sans-serif;padding:24px">Preparing ${all.length} receipt${
          all.length === 1 ? '' : 's'
        }…</p>`,
      );
    }

    startTransition(async () => {
      const input = { from, to, receiptIds: ids };
      const result =
        mode === 'download'
          ? await downloadDayBookReceipts(input)
          : await printDayBookReceipts(input);

      if (!result.ok) {
        win?.close();
        notifyActionFailure(result);
        return;
      }

      switch (result.data.delivery) {
        case 'print':
          win?.document.open();
          win?.document.write(result.data.html);
          win?.document.close();
          break;
        case 'file': {
          const saved = await downloadPdf(result.data.html, `${result.data.filename}.pdf`);
          if (!saved) return;
          toast.success(`${result.data.count} receipts saved as ${result.data.filename}.pdf.`);
          break;
        }
      }

      if (result.data.missing.length > 0) {
        toast.warning(
          `${result.data.count} in the stack. Left out: ${result.data.missing.join(', ')}.`,
        );
      }

      /*
       * Said once, when it is actually true. A school's own receipt design is
       * confined to `.tpl-scope`, which keeps it clear of the built-in layout
       * but not of a SECOND design — both scopes carry the same name, so in a
       * day spanning two designed receipts each one's styling also reaches the
       * other. Nearly every school maps one design school-wide and will never
       * see this warning.
       */
      if (result.data.designs > 1) {
        toast.warning(
          `This range spans ${result.data.designs} receipt designs. Check the file before filing it — designs in one document can affect each other's layout.`,
        );
      }
    });
  }

  const noun = `receipt${all.length === 1 ? '' : 's'}`;

  return (
    <>
      {/* ── The stack, and what is in it ──────────────────────────────────── */}
      {canPrint && (
        <div className="flex flex-wrap items-center gap-3 rounded-md border border-border bg-surface/60 p-3">
          <p className="text-sm">
            {picked.size > 0 ? (
              <>
                <span className="font-medium tabular-nums">{picked.size}</span> ticked
                <button
                  type="button"
                  onClick={() => setPicked(new Set())}
                  className="ml-2 text-xs text-muted-foreground underline"
                >
                  Clear
                </button>
              </>
            ) : (
              <>
                <span className="font-medium tabular-nums">{rows.length}</span> {noun} in this
                range
              </>
            )}
          </p>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => deliver('print')}
              disabled={pending || all.length === 0}
            >
              <Printer className="size-4" aria-hidden />
              Print {all.length} {noun}
            </Button>
            {/* The renderer is asked to start on the way to the button rather
                than on the press: headless Chrome takes about a second and a
                half to launch, and only the first download of a server process
                pays it. The day book is often that first one — it is what a
                counter opens at close of day. */}
            <Button
              size="sm"
              onClick={() => deliver('download')}
              onPointerEnter={warmPdfRenderer}
              onFocus={warmPdfRenderer}
              disabled={pending || all.length === 0}
            >
              <Download className="size-4" aria-hidden />
              Download {all.length} as PDF
            </Button>
          </div>

          {/* Said before the press rather than after it. The server refuses a
              range this long — a file holding the first 200 of 300 receipts
              would be filed as "the day" and the missing hundred found by an
              auditor — and a clerk should know that from the screen. */}
          {overLimit && (
            <p className="w-full text-xs text-warning-strong">
              At most {limit} receipts fit in one file. Narrow the dates, or tick the ones you
              need.
            </p>
          )}
        </div>
      )}

      <div className="overflow-hidden rounded-md border border-border">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-surface">
            <tr className="text-left [&>th]:px-4 [&>th]:py-2.5 [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:text-surface-foreground [&>th]:uppercase">
              {canPrint && (
                <th className="w-10 pr-0">
                  <Checkbox
                    checked={rows.length > 0 && picked.size === rows.length}
                    onCheckedChange={(next) =>
                      setPicked(next === true ? new Set(rows.map((row) => row.id)) : new Set())
                    }
                    aria-label="Select every receipt in this range"
                    disabled={rows.length === 0}
                  />
                </th>
              )}
              <th>Receipt</th>
              <th>Paid by</th>
              <th>Towards</th>
              <th>Mode</th>
              <th>Collected by</th>
              <th className="text-right">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((row) => (
              <tr
                key={row.id}
                className={cn(row.cancelled && 'opacity-60', picked.has(row.id) && 'bg-primary-subtle/20')}
              >
                {canPrint && (
                  <td className="px-4 py-3 pr-0">
                    <Checkbox
                      checked={picked.has(row.id)}
                      onCheckedChange={() => toggle(row.id)}
                      aria-label={`Select receipt ${row.receiptNo ?? ''}`}
                    />
                  </td>
                )}
                <td className="px-4 py-3">
                  {/* The number opens the receipt. Same control, same trigger
                      as the collection register: a clerk who has learned that
                      the number is the way in on one register should not find
                      it inert on the other. */}
                  <ReceiptDetailDialog
                    receiptId={row.id}
                    receiptNo={row.receiptNo}
                    canPrint={canPrint}
                  >
                    <button
                      type="button"
                      className="font-mono font-medium text-primary-strong underline-offset-4 hover:underline"
                      title="Open this receipt to see what it settled, how it was paid, and what has happened since"
                    >
                      {row.receiptNo ?? 'No number'}
                    </button>
                  </ReceiptDetailDialog>
                  <p className="text-xs text-muted-foreground">
                    {formatDate(row.paidOn)}
                    {/* Named only when it differs, because on the ordinary
                        receipt the two are the same day and saying so twice
                        is noise. */}
                    {row.paidOn !== row.at.slice(0, 10) && (
                      <span className="block">Entered {formatDateTime(row.at)}</span>
                    )}
                  </p>
                </td>
                <td className="px-4 py-3">
                  <p className="font-medium">{row.payerName}</p>
                  <p className="text-xs text-muted-foreground">
                    {row.className ?? '—'}
                    {row.source === 'admission' && ' · applicant'}
                  </p>
                </td>
                <td className="px-4 py-3 text-muted-foreground">{row.feeFor}</td>
                <td className="px-4 py-3">
                  {/* A split says every part, not just the largest (0317).
                      "Online transfer" over a receipt that was ₹2,000 cash
                      and ₹8,000 transfer is exactly the reading that puts
                      the drawer out by ₹2,000, and this column is what an
                      accountant counts the drawer against. */}
                  {row.parts.length > 0 ? (
                    <>
                      <span className="block">{row.parts.length} modes</span>
                      {row.parts.map((part, index) => (
                        <span
                          key={`${part.mode}-${index}`}
                          className="block text-xs text-muted-foreground tabular-nums"
                        >
                          {MODE_LABEL[part.mode] ?? part.mode} {formatCurrency(part.amount)}
                          {part.reference && ` · ${part.reference}`}
                        </span>
                      ))}
                    </>
                  ) : (
                    <>
                      {MODE_LABEL[row.mode] ?? row.mode}
                      {row.reference && (
                        <span className="block text-xs text-muted-foreground">{row.reference}</span>
                      )}
                    </>
                  )}
                </td>
                <td className="px-4 py-3 text-muted-foreground">{row.collectedBy ?? '—'}</td>
                <td className="px-4 py-3 text-right">
                  <span
                    className={cn(
                      'font-medium tabular-nums',
                      row.cancelled && 'text-muted-foreground line-through',
                    )}
                  >
                    {formatCurrency(row.amount)}
                  </span>
                  {row.cancelled && <span className="block text-xs text-destructive">Cancelled</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
