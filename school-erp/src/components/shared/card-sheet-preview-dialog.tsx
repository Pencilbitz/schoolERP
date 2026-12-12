'use client';

import { Download, Loader2, Printer } from '@/components/icons';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { A4_HEIGHT, A4_WIDTH, PaperPreview } from '@/components/shared/paper-preview';
import { pageBox } from '@/features/templates/template-thumb';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { documentFileName, downloadPdf, printHtml, warmPdfRenderer } from '@/lib/print-frame';

/**
 * A sheet of identity cards, before it is paper.
 *
 * ── Why cards needed a preview at all ───────────────────────────────────────
 * Letters have had one since they were written, and cards had nothing: the
 * button said Print and the next thing anybody saw was a browser print dialog
 * over a page of cards in a window that had been opened for it. Everything that
 * can go wrong with a card run goes wrong BEFORE the paper — a design whose
 * photo frame is a millimetre too tall so nine fit a sheet instead of ten, a
 * department where every face is missing, a card that still says last session's
 * academic year. A school found all of those with a guillotine.
 *
 * So the sheet is drawn first, at the size it prints, and Print and Download
 * are both on the far side of looking at it.
 *
 * ── Why the frame measures itself ───────────────────────────────────────────
 * How tall the document is cannot be worked out from the card count.
 * `CARDS_PER_SHEET` is ten, and a 54×86mm card on A4 with the sheet builder's
 * margins actually lays THREE across and three down — so a run of ten claims one
 * sheet and takes two, and a frame sized off the estimate would cut the second
 * page off with no scrollbar to say it had. `pages` is therefore only the
 * estimate `PaperPreview` starts from; the real height replaces it the moment
 * the frame reports one.
 *
 * That is also the first thing this dialog was built to catch, found by the
 * first run through it — see `card-capacity.ts`, which is a plan for the paper
 * tray rather than a promise about the layout.
 *
 * ── Why an iframe and not the canvas the letters use ────────────────────────
 * `DocumentCanvas` draws ONE page of a merged design and puts input boxes on
 * the lines a person still has to answer. A card has no such lines — every
 * value on it comes off the record — and a run is ten pages, not one. What the
 * desk shows is the finished document itself, the identical string that Print
 * sends to `printHtml` and Download saves. The desk, its zoom and the inert
 * frame are `PaperPreview`, shared with every other document this product asks
 * somebody to look at before committing.
 *
 * ── Why Print does not open a window ────────────────────────────────────────
 * It used to, and a pop-up blocker ate roughly one card run in three — silently,
 * because the toast said the sheet had been laid out and it had. `printHtml`
 * prints from a hidden frame on this page instead: nothing to navigate away
 * from, nothing to block, and the preview stays up behind the print sheet so a
 * clerk who cancels is back where they were rather than on a lost tab.
 */

export interface CardSheet {
  html: string;
  title: string;
  count: number;
  /**
   * The design's own paper. Optional so a caller that predates it still works,
   * falling back to the A4 this desk always assumed.
   */
  pageSize?: string;
}

export function CardSheetPreviewDialog({
  sheet,
  open,
  onOpenChange,
  /** How many A4 pages the run comes to, so the frame is drawn tall enough. */
  pages,
  /** "Class 5 — A", "3 departments" — what this run is, in the school's terms. */
  scope,
  note,
}: {
  /** Null while the server is still laying it out — the dialog shows a wait. */
  sheet: CardSheet | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pages: number;
  scope?: string;
  note?: string;
}) {
  const [acting, setActing] = useState<'print' | 'download' | null>(null);

  /*
   * Open the renderer while the clerk is still reading the sheet.
   *
   * This is the slowest download the app produces and the launch is the least
   * of it: four hundred cards carry four hundred photographs, every one of them
   * a remote URL, so the render also waits for the network to go quiet on top
   * of the layout. None of that has to start at the press. A card run is
   * checked before it is committed — that is the whole reason this dialog
   * exists — so warming on open buys the entire inspection, which is the
   * longest head start any document in this codebase gets.
   */
  useEffect(() => {
    if (open) warmPdfRenderer();
  }, [open]);

  /*
   * The paper the desk draws, in CSS pixels.
   *
   * `A4_WIDTH`/`A4_HEIGHT` were passed as constants, so a card-size design
   * previewed as a card sitting in the corner of an A4 page and then downloaded
   * as a 54×86mm PDF. Same markup, two different shapes — and the preview is
   * the thing a clerk checks BEFORE committing four hundred cards to paper, so
   * it is the copy that has to be right.
   */
  const paper = sheet?.pageSize
    ? pageBox(sheet.pageSize as Parameters<typeof pageBox>[0])
    : { width: A4_WIDTH, height: A4_HEIGHT };

  function finish(action: 'print' | 'download') {
    if (!sheet) return;
    setActing(action);

    if (action === 'print') {
      printHtml(sheet.html);
      // Nothing is awaited: the document already exists — it was built to be
      // previewed. The flag is only so the button cannot be double-pressed into
      // two print frames while the browser raises the first one.
      window.setTimeout(() => setActing(null), 600);
      return;
    }

    // A download IS awaited, because the sheet is laid out into a PDF on the
    // server. A sheet of forty cards carries forty photographs, so this is the
    // slowest document the app produces and the one where a button that went
    // idle early would be pressed again.
    void downloadPdf(sheet.html, documentFileName(sheet.title)).then((saved) => {
      setActing(null);
      if (saved) toast.success('Saved to your downloads as a PDF.');
    });
  }

  const busy = acting !== null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[92vh] max-h-[92vh] flex-col gap-0 p-0 sm:max-w-[min(96vw,64rem)]">
        <DialogHeader className="shrink-0 px-5 py-3">
          <DialogTitle className="flex flex-wrap items-baseline gap-x-2 pr-8 text-base">
            <span>{sheet?.title ?? 'Identity cards'}</span>
            {scope && <span className="text-sm font-normal text-muted-foreground">{scope}</span>}
          </DialogTitle>
        </DialogHeader>

        <PaperPreview
          html={sheet?.html ?? null}
          title={sheet?.title ?? 'Identity cards'}
          // The design's own paper, so the desk and the PDF are the same shape.
          // A4 until the sheet arrives and says otherwise — the dialog opens
          // before the server has laid anything out.
          pageWidth={paper.width}
          // Never enlarged past true size: a card sheet blown up is a picture of
          // paper nobody will hold, and the cut guides stop meaning millimetres.
          maxScale={1}
          minHeight={pages * paper.height}
          waitingLabel="Laying out the sheet…"
          leading={
            sheet ? (
              <p className="text-sm text-muted-foreground">
                <span className="font-medium text-foreground tabular-nums">{sheet.count}</span> card
                {sheet.count === 1 ? '' : 's'} on{' '}
                <span className="font-medium text-foreground tabular-nums">{pages}</span> A4 sheet
                {pages === 1 ? '' : 's'} · cut guides included
              </p>
            ) : undefined
          }
        />

        <div className="flex shrink-0 flex-wrap items-center gap-3 border-t border-border px-5 py-3">
          {note && <p className="max-w-lg text-xs text-muted-foreground">{note}</p>}

          <div className="ml-auto flex items-center gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Close
            </Button>
            <Button
              variant="outline"
              disabled={!sheet || busy}
              onClick={() => finish('download')}
            >
              {acting === 'download' ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Download className="size-4" aria-hidden />
              )}
              Download
            </Button>
            <Button disabled={!sheet || busy} onClick={() => finish('print')}>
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
