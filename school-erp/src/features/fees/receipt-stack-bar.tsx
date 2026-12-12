'use client';

import { Download, Loader2, Printer } from '@/components/icons';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { notifyActionFailure } from '@/components/feedback/notice';
import { downloadReceiptStack, printReceiptStack } from '@/features/fees/actions';
import { useTransition } from '@/hooks/use-transition';
import { downloadPdf, warmPdfRenderer } from '@/lib/print-frame';

/**
 * The receipts a clerk ticked, as one document.
 *
 * ── What this closes ───────────────────────────────────────────────────────
 * The collection register could already produce a SPREADSHEET of what is on
 * screen, and a PDF of one receipt at a time. Neither is what gets asked for.
 * A CSV is the figures, not the paper — an auditor asking for September's
 * receipts cannot be sent a table of them — and pressing Download on each of
 * eleven rows is eleven waits and eleven files to find and attach.
 *
 * So the ticks that were already possible in this table now lead somewhere:
 * one press, one PDF, in receipt-book order.
 *
 * ── Why this is not the day book's bar ─────────────────────────────────────
 * The day book bundles a RANGE, and posts the range. This posts ids, because
 * the register's filters — mode, class, status, dates, free-text search, all at
 * once — describe a set that no pair of dates can express. `downloadReceiptStack`
 * re-reads those ids under the clerk's own session, so a tick is a request for
 * a receipt this school can already see, never a way to reach one it cannot.
 *
 * ── Why print opens its window before anything is awaited ──────────────────
 * `window.open` after an `await` has crossed a task boundary and every current
 * browser blocks it as a pop-up. Six buttons in this codebase now know that.
 */
export function ReceiptStackBar({
  ids,
  hidden,
  limit,
  onClear,
}: {
  /** The ticked receipts, in the order the register holds them. */
  ids: string[];
  /**
   * How many of them the current filters are hiding.
   *
   * Ticks survive a filter change on purpose — somebody assembling "these four
   * from September and those three from October" would otherwise lose the first
   * four — but that makes it possible to press Download on receipts that are
   * not on screen. Stated rather than left to be discovered in the file.
   */
  hidden: number;
  /** How many receipts fit in one file. Past it the server refuses rather than truncates. */
  limit: number;
  onClear: () => void;
}) {
  const [pending, startTransition] = useTransition();

  const overLimit = ids.length > limit;
  const noun = `receipt${ids.length === 1 ? '' : 's'}`;

  function deliver(mode: 'print' | 'download') {
    const win = mode === 'print' ? window.open('', '_blank', 'width=900,height=1000') : null;
    if (mode === 'print') {
      if (!win) {
        toast.error('Your browser blocked the print window. Allow pop-ups for this site.');
        return;
      }
      win.document.write(
        `<p style="font:14px sans-serif;padding:24px">Preparing ${ids.length} ${noun}…</p>`,
      );
    }

    startTransition(async () => {
      const result =
        mode === 'download'
          ? await downloadReceiptStack({ receiptIds: ids })
          : await printReceiptStack({ receiptIds: ids });

      if (!result.ok) {
        win?.close();
        notifyActionFailure(result);
        return;
      }

      // Which ending applies is the SERVER's answer, not a guess here:
      // `'print'` is markup that prints itself, `'file'` is markup on its way
      // to the PDF renderer with no self-printing script in it.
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
       * but not of a SECOND design — both scopes carry the same name, so a
       * stack spanning two designed receipts has each one's styling reaching
       * the other. Nearly every school maps one design school-wide.
       */
      if (result.data.designs > 1) {
        toast.warning(
          `This selection spans ${result.data.designs} receipt designs. Check the file before filing it — designs in one document can affect each other's layout.`,
        );
      }
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-md border border-border bg-surface/60 p-3">
      <p className="text-sm">
        <span className="font-medium tabular-nums">{ids.length}</span> {noun} ticked
        {hidden > 0 && (
          <span className="text-muted-foreground">
            {' '}
            · <span className="tabular-nums">{hidden}</span> outside the current filters
          </span>
        )}
        <button
          type="button"
          onClick={onClear}
          className="ml-2 text-xs text-muted-foreground underline"
        >
          Clear
        </button>
      </p>

      <div className="ml-auto flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => deliver('print')}
          disabled={pending || overLimit}
        >
          {pending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <Printer className="size-4" aria-hidden />
          )}
          Print {ids.length} {noun}
        </Button>
        {/* The renderer is asked to start on the way to the button rather than
            on the press: headless Chrome takes about a second and a half to
            launch and only the first download of a server process pays it. */}
        <Button
          size="sm"
          onClick={() => deliver('download')}
          onPointerEnter={warmPdfRenderer}
          onFocus={warmPdfRenderer}
          disabled={pending || overLimit}
        >
          {pending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <Download className="size-4" aria-hidden />
          )}
          Download {ids.length} as PDF
        </Button>
      </div>

      {/* Said before the press rather than after it. The server refuses a
          selection this long — a file holding the first 200 of 300 receipts
          would be filed as though it were all of them — and a clerk should
          learn that from the screen, not from a toast. */}
      {overLimit && (
        <p className="w-full text-xs text-warning-strong">
          At most {limit} receipts fit in one file. Untick some, or take them in two files.
        </p>
      )}
    </div>
  );
}
