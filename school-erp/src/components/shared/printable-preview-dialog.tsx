'use client';

import { Download, Loader2, Printer } from '@/components/icons';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { PaperPreview } from '@/components/shared/paper-preview';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { documentFileName, downloadPdf, printHtml, warmPdfRenderer } from '@/lib/print-frame';

/**
 * One issued document, on screen, with the two things anybody wants to do next.
 *
 * ── Why a preview at all ───────────────────────────────────────────────────
 * A challan and a fee certificate both used to go straight from the click to a
 * second browser window with the browser's own print sheet over it. Everything
 * that goes wrong with those documents goes wrong BEFORE the paper — a design
 * that still carries last session's academic year, a school crest that did not
 * load, a challan whose amount is not the amount the parent was quoted — and a
 * clerk found all of them holding the printout.
 *
 * They are also both NUMBERED as they are produced. So the paper is drawn
 * first, at the size it prints, and Print and Download are on the far side of
 * looking at it.
 *
 * ── Why the document arrives from outside ──────────────────────────────────
 * The caller issues it. This never mints anything and never calls a server
 * action: it is handed `{ html, title }` — or null, while the caller is still
 * waiting — and everything it does afterwards works on that one string. That is
 * what makes "print it, then save a copy to email" one document rather than two
 * numbers in the register.
 *
 * ── Why neither button opens a window ──────────────────────────────────────
 * `printHtml` prints from a hidden frame on the page that is already open, so a
 * pop-up blocker cannot swallow a document that has already been numbered —
 * which was the failure the old pop-up path could never rule out, and which
 * showed up as "the button does nothing" on roughly one machine in three.
 * `downloadPdf` sends the identical markup to the renderer. Same document,
 * three endings that cannot disagree.
 */

export interface Printable {
  html: string;
  title: string;
}

export function PrintablePreviewDialog({
  open,
  onOpenChange,
  printable,
  /** The document's kind, as the school says it: "Fee challan". */
  heading,
  /** Who it is for and what number it took — shown beside the heading. */
  subject,
  /** The estimate that sizes the frame before the document reports its height. */
  minHeight,
  pageWidth,
  waitingLabel,
  note,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Null while the caller is still producing it — the desk shows a wait. */
  printable: Printable | null;
  heading: string;
  subject?: string;
  minHeight?: number;
  pageWidth?: number;
  waitingLabel?: string;
  note?: string;
}) {
  const [acting, setActing] = useState<'print' | 'download' | null>(null);

  /*
   * On open, not on the Download button.
   *
   * Every register in the app warms the renderer from `pointerenter`, because
   * there the hover IS the first sign anybody wants a file. Here the dialog
   * itself is that sign: it only appears because a document was just issued,
   * and the clerk then spends seconds reading the paper before deciding. That
   * reading time is longer and more reliable than a pointer's travel, so the
   * second and a half Chromium takes to launch is spent entirely inside it.
   */
  useEffect(() => {
    if (open) warmPdfRenderer();
  }, [open]);

  function finish(action: 'print' | 'download') {
    if (!printable) return;
    setActing(action);

    if (action === 'print') {
      printHtml(printable.html);
      // Nothing is awaited: the document already exists — it was produced to be
      // previewed. The flag is only so the button cannot be double-pressed into
      // two print frames while the browser raises the first one.
      window.setTimeout(() => setActing(null), 600);
      return;
    }

    // A download IS awaited: the page is laid out into a PDF on the server, and
    // a button that went idle early would be pressed again against a document
    // that already exists.
    void downloadPdf(printable.html, documentFileName(printable.title)).then((saved) => {
      setActing(null);
      if (saved) toast.success('Saved to your downloads as a PDF.');
    });
  }

  const busy = acting !== null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[92vh] max-h-[92vh] flex-col gap-0 p-0 sm:max-w-[min(96vw,58rem)]">
        <DialogHeader className="shrink-0 px-5 py-3">
          <DialogTitle className="flex flex-wrap items-baseline gap-x-2 pr-8 text-base">
            <span>{heading}</span>
            {subject && (
              <span className="text-sm font-normal text-muted-foreground">{subject}</span>
            )}
          </DialogTitle>
          <DialogDescription className="sr-only">
            A preview of the document, with buttons to print it or save it as a PDF.
          </DialogDescription>
        </DialogHeader>

        <PaperPreview
          html={printable?.html ?? null}
          title={printable?.title ?? heading}
          minHeight={minHeight}
          pageWidth={pageWidth}
          waitingLabel={waitingLabel}
          leading={
            printable ? (
              <p className="text-sm text-muted-foreground">{printable.title}</p>
            ) : undefined
          }
        />

        <div className="flex shrink-0 flex-wrap items-center gap-3 border-t border-border px-5 py-3">
          {note && <p className="max-w-lg text-xs text-muted-foreground">{note}</p>}

          <div className="ml-auto flex items-center gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
              Close
            </Button>
            <Button
              variant="outline"
              disabled={!printable || busy}
              onClick={() => finish('download')}
            >
              {acting === 'download' ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Download className="size-4" aria-hidden />
              )}
              Download PDF
            </Button>
            <Button disabled={!printable || busy} onClick={() => finish('print')}>
              {acting === 'print' ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Printer className="size-4" aria-hidden />
              )}
              Print
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
