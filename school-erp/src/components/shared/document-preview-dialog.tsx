'use client';

import {
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  Maximize2,
  Minus,
  Plus,
  Printer,
} from '@/components/icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { DocumentCanvas } from '@/components/shared/document-canvas';
import { TypedFields } from '@/components/shared/typed-fields';
import {
  offPageQuestions,
  pageWidthPx,
  type PreviewBundle,
} from '@/features/templates/fill-preview';
import { pageSheet } from '@/features/templates/merge';
import { documentFileName, downloadPdf, printHtml, warmPdfRenderer } from '@/lib/print-frame';

/**
 * The page, before it is a page.
 *
 * ── Why the boxes are on the document and not beside it ────────────────────
 * They were beside it. A dialog listed "Conduct", "Purpose", "Promoted to" as
 * labelled inputs, and the clerk typed into them without ever seeing the
 * certificate those words were going to land on. Two things went wrong with
 * that regularly enough to be the reason this exists: a school whose design
 * uses `{{remarks}}` twice — once in the body, once above the signature — had
 * no way to know both would say the same thing, and a school that had renamed
 * a token got a box labelled with the school's own words for a line the clerk
 * could not find on the paper.
 *
 * On the document, the question answers itself. The box IS the line.
 *
 * ── Why a bulk run is stepped through one at a time ────────────────────────
 * Because the questions are per child. "Conduct" typed once for forty is the
 * same sentence about forty different children, which is what the school was
 * doing before and what it asked to stop doing. Stepping through means the
 * answers for Aarav are Aarav's; the bundle is still handed over as one
 * document at the end, because forty print dialogs is not an improvement.
 *
 * What is typed carries forward as the DEFAULT for the next child, though —
 * forty certificates with the same purpose is the common case, and re-typing
 * "Character certificate for higher studies" forty times is the other way to
 * make this unusable.
 *
 * ── What this owns, and what it does not ───────────────────────────────────
 * The paper is `DocumentCanvas` — the page box, the merge, the boxes on the
 * lines. This owns the RUN around it: which page of it is showing, what has
 * been typed on all of them, and the two buttons at the end that turn the lot
 * into documents. A transfer certificate uses the same canvas without any of
 * that, because it is one document on its own page rather than a run.
 *
 * ── Why the paper is the biggest thing on the screen ───────────────────────
 * Because the paper is the work. Everything else here is a margin note: which
 * of twelve children is showing, how big to draw it, what the two buttons do.
 * Those used to share one footer row with the actions, so a bulk run's Previous
 * and Next sat inches from Issue and print — two navigation buttons and two
 * irreversible ones, side by side, told apart by their labels. They are in a
 * toolbar above the document now, where stepping through a run is not a
 * neighbour of committing it.
 *
 * The zoom is here for the same reason. An A4 page is 794 CSS pixels wide and a
 * laptop dialog is not always that; without a fit, a school on a 13-inch screen
 * read every certificate through a horizontal scrollbar. It defaults to
 * whatever shows the whole width, and 100% is one click away for anyone
 * checking how large the signature line really is.
 *
 * ── Why Print and Download are both here ───────────────────────────────────
 * They are the same document and two different needs. A school printing a
 * class's bonafides wants paper; a school asked for a certificate by email
 * wants a PDF, and telling them to reach it through the print sheet's "Save as
 * PDF" is telling them to learn their browser. Both hand the identical markup
 * to `print-frame` — one to the print frame, one to the renderer — so the file
 * that is emailed and the sheet that is signed cannot differ.
 *
 * Neither opens a window. The document is issued, then printed from a hidden
 * frame on this page — so a pop-up blocker cannot swallow a certificate that
 * has already been numbered, which is the failure the pop-up path could never
 * rule out.
 */

export function DocumentPreviewDialog({
  bundle,
  open,
  onOpenChange,
  onConfirm,
  busy = false,
  confirmLabel = 'Download',
  primaryAction = 'print',
  note,
}: {
  /** Null while the server is still assembling it — the dialog shows a wait. */
  bundle: PreviewBundle | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * Issue the documents and hand back what to print.
   *
   * The caller owns the consequences — minting a number, writing the register
   * row, keeping what was typed — and returns the merged markup. Null when it
   * failed, having already said why; there is nothing useful this can add to a
   * message about a design that has been switched off.
   */
  onConfirm: (
    fields: Record<string, Record<string, string>>,
    /**
     * Which button was pressed.
     *
     * The caller rarely cares — the same document is issued either way. It
     * matters when issuing can be REFUSED: a record missing a field the design
     * cannot go out without opens a "not ready" dialog, and that dialog has to
     * offer the thing the clerk was reaching for. Offering "Print anyway" to
     * somebody who pressed Download sends them to the print sheet to do by
     * hand the job this button claimed to do.
     */
    action: 'print' | 'download',
  ) => Promise<{ html: string; title: string } | null>;
  /** The caller is busy for a reason of its own — a save it started elsewhere. */
  busy?: boolean;
  /** What pressing Print does, in the school's terms: "Print", "Issue and print". */
  confirmLabel?: string;
  /**
   * Which of the two endings this screen was reached for.
   *
   * Both buttons are always here — the same document, two needs — but only one
   * of them is what the caller's own button promised. A menu labelled Download
   * that opens a preview whose filled-in button says Print has changed its mind
   * between the click and the screen, and the person reads the green button as
   * the only one that works.
   *
   * Print stays the default: it is what most registers here are reached for.
   */
  primaryAction?: 'print' | 'download';
  note?: string;
}) {
  const [acting, setActing] = useState<'print' | 'download' | null>(null);

  /*
   * Open the renderer on open, not on the Download button.
   *
   * Download here is not one call. It issues the run through `onConfirm` — a
   * server action that mints numbers and writes register rows — and only then
   * sends the markup to be laid out, so the Chromium launch would otherwise sit
   * at the END of a chain a clerk is already waiting on. Starting it when the
   * dialog opens runs it beside the answering and the issuing instead, and by
   * the time there is markup the browser is open.
   */
  useEffect(() => {
    if (open) warmPdfRenderer();
  }, [open]);

  /**
   * The document once it exists, so it is only ever brought into being once.
   *
   * Print and Download are two things to do with ONE document, not two
   * documents. Without this, a clerk who prints a bonafide and then saves a
   * copy to email has issued two of them under two numbers — the second call
   * would mint its own, and the register would show a certificate nobody ever
   * handed over. So the first press does the issuing and every press after it
   * works on what came back.
   */
  const [issued, setIssued] = useState<{ html: string; title: string } | null>(null);
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, Record<string, string>>>({});
  // Which bundle the two above belong to. A new bundle is a new run: the step
  // returns to the first page and the answers start from whatever each document
  // arrived carrying — what was saved against it last time on a reprint, and
  // nothing on a fresh one.
  //
  // Adjusted during render rather than in an effect. An effect would let one
  // frame paint with the PREVIOUS run's answers filed under the new run's
  // documents, which on a bulk preview is somebody else's conduct in the box.
  const [shown, setShown] = useState(bundle);
  if (bundle !== shown) {
    setShown(bundle);
    setIndex(0);
    setIssued(null);
    setAnswers(
      Object.fromEntries(
        (bundle?.documents ?? []).map((document) => [
          document.key,
          Object.fromEntries(document.questions.map((q) => [q.token, q.value])),
        ]),
      ),
    );
  }

  const documents = bundle?.documents ?? [];
  const current = documents[index] ?? null;
  const last = index >= documents.length - 1;

  const record = useCallback(
    (key: string, token: string, value: string) =>
      setAnswers((held) => ({ ...held, [key]: { ...held[key], [token]: value } })),
    [],
  );

  const change = useCallback(
    (token: string, value: string) => {
      if (current) record(current.key, token, value);
    },
    [current, record],
  );

  /**
   * Move to the next child, carrying anything typed here that they have not
   * been given an answer for.
   *
   * Only into EMPTY boxes: a run stepped backwards and forwards must not
   * overwrite what was typed about somebody two pages ago.
   */
  function step(by: number) {
    const next = documents[index + by];
    if (next) {
      const here = answers[current?.key ?? ''] ?? {};
      setAnswers((held) => {
        const there = { ...held[next.key] };
        for (const question of next.questions) {
          if (!there[question.token] && here[question.token]) {
            there[question.token] = here[question.token];
          }
        }
        return { ...held, [next.key]: there };
      });
    }
    setIndex((at) => Math.min(Math.max(at + by, 0), documents.length - 1));
  }

  const offPage = current ? offPageQuestions(current) : [];
  const working = busy || acting !== null;

  /*
   * How big to draw the page.
   *
   * `null` means "whatever fits", which is the default because the first thing
   * a person wants from a preview is to see the whole width of it. A number is
   * a size they chose, and it survives stepping to the next child — somebody
   * who zoomed in to read a signature line is still reading signature lines on
   * page four.
   */
  const [zoom, setZoom] = useState<number | null>(null);
  const desk = useRef<HTMLDivElement>(null);
  const [deskWidth, setDeskWidth] = useState(0);

  useEffect(() => {
    const node = desk.current;
    if (!node) return;

    // Observed rather than measured once: the dialog is sized from the viewport
    // and a laptop that gets a second monitor should not keep the first one's
    // fit. Setting state from an observer callback is the sanctioned shape —
    // this is a subscription to something outside React, not a render effect.
    const observer = new ResizeObserver(([entry]) => setDeskWidth(entry.contentRect.width));
    observer.observe(node);
    return () => observer.disconnect();
  }, [open]);

  const pageWidth = pageWidthPx((pageSheet(bundle?.pageSize ?? 'A4')).width);
  // Never enlarged to fit: a certificate blown up to 140% on a wide screen looks
  // like a rendering fault rather than a page. Only shrunk, and not below a
  // third, past which nothing on it can be read anyway.
  const fit = deskWidth > 0 ? Math.min(1, Math.max(0.34, (deskWidth - 32) / pageWidth)) : 1;
  const scale = zoom ?? fit;

  /**
   * Issue the run, then print it or save it.
   *
   * One call either way, and the same markup either way: a school that prints a
   * bundle and a school that emails it are holding the same document, and the
   * only difference is where it went.
   */
  async function finish(action: 'print' | 'download') {
    setActing(action);
    const printable = issued ?? (await onConfirm(answers, action));
    if (!printable) {
      setActing(null);
      return;
    }
    setIssued(printable);

    if (action === 'print') {
      setActing(null);
      printHtml(printable.html);
      return;
    }

    // Still `acting` while the PDF is laid out on the server — the run has been
    // issued by this point, and a button that goes idle before the file lands
    // invites a second press against a document that already exists.
    const saved = await downloadPdf(printable.html, documentFileName(printable.title));
    setActing(null);
    if (saved) toast.success('Saved to your downloads as a PDF.');
  }

  const blanks = current
    ? current.questions.filter((q) => !(answers[current.key]?.[q.token] ?? '').trim()).length
    : 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex h-[92vh] max-h-[92vh] flex-col gap-0 p-0 sm:max-w-[min(96vw,64rem)]"
      >
        <DialogHeader className="shrink-0 px-5 py-3">
          <DialogTitle className="flex flex-wrap items-baseline gap-x-2 pr-8 text-base">
            <span>{bundle?.templateName ?? 'Preview'}</span>
            {current && (
              <span className="text-sm font-normal text-muted-foreground">
                {current.subject}
                {current.documentNo ? ` · ${current.documentNo}` : ''}
              </span>
            )}
          </DialogTitle>
        </DialogHeader>

        {/*
          Stepping and sizing, above the paper and away from the two buttons
          that commit the run. Previous/Next used to sit in the footer beside
          Issue and print, which put a navigation click and an irreversible one
          within a thumb's width of each other.
        */}
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-5 py-2">
          {documents.length > 1 && (
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="sm"
                disabled={index === 0 || working}
                onClick={() => step(-1)}
              >
                <ChevronLeft className="size-4" aria-hidden />
                Previous
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={last || working}
                onClick={() => step(1)}
              >
                Next
                <ChevronRight className="size-4" aria-hidden />
              </Button>
              <span className="ml-1 text-sm tabular-nums text-muted-foreground">
                {index + 1} of {documents.length}
              </span>
            </div>
          )}

          {/* What is still blank on THIS page, so a run of forty does not have
              to be re-read to find the one certificate that was skipped. */}
          {current && !issued && (
            <span className="text-sm text-muted-foreground">
              {blanks === 0
                ? current.questions.length === 0
                  ? 'Nothing to fill in — the record answers this design.'
                  : 'Every line filled in.'
                : `${blanks} line${blanks === 1 ? '' : 's'} still blank`}
            </span>
          )}

          <div className="ml-auto flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon-sm"
              disabled={scale <= 0.35}
              title="Smaller"
              onClick={() => setZoom(Math.max(0.34, Math.round((scale - 0.1) * 100) / 100))}
            >
              <Minus className="size-4" aria-hidden />
              <span className="sr-only">Show the page smaller</span>
            </Button>
            <span className="w-12 text-center text-xs tabular-nums text-muted-foreground">
              {Math.round(scale * 100)}%
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              disabled={scale >= 2}
              title="Larger"
              onClick={() => setZoom(Math.min(2, Math.round((scale + 0.1) * 100) / 100))}
            >
              <Plus className="size-4" aria-hidden />
              <span className="sr-only">Show the page larger</span>
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              disabled={zoom === null}
              title="Fit the whole width"
              onClick={() => setZoom(null)}
            >
              <Maximize2 className="size-4" aria-hidden />
              <span className="sr-only">Fit the page to the window</span>
            </Button>
          </div>
        </div>

        <div ref={desk} className="min-h-0 flex-1 overflow-auto bg-muted/50 p-4">
          {!bundle ? (
            <p className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden /> Merging the design…
            </p>
          ) : !current ? (
            <p className="py-16 text-center text-sm text-muted-foreground">
              There is nothing to preview, because no one in this run could be merged.
            </p>
          ) : (
            <DocumentCanvas
              document={current}
              values={answers[current.key] ?? {}}
              onChange={change}
              pageSize={bundle.pageSize}
              documentCss={bundle.documentCss}
              readOnly={working || issued !== null}
              scale={scale}
            />
          )}
        </div>

        {offPage.length > 0 && current && (
          <div className="max-h-40 shrink-0 overflow-y-auto border-t border-border px-5 py-3">
            <p className="mb-2 text-xs text-muted-foreground">
              {offPage.length === 1
                ? 'One line the design uses'
                : `${offPage.length} lines the design uses`}{' '}
              somewhere a box cannot be drawn — inside an image or a link, or nowhere on the page
              any more. Fill them here.
            </p>
            <TypedFields
              key={current.key}
              questions={offPage.map((question) => ({
                ...question,
                value: answers[current.key]?.[question.token] ?? question.value,
              }))}
              disabled={working || issued !== null}
              onChange={change}
            />
          </div>
        )}

        <DialogFooter className="shrink-0 items-center gap-3 border-t border-border px-5 py-3 sm:justify-between">
          {issued ? (
            /*
             * Said plainly, because the boxes have just stopped accepting
             * typing and a screen that goes quiet without saying why reads as
             * broken. The way to change what a document says after it exists is
             * to correct it from the register, which keeps its number.
             */
            <p className="max-w-xl text-xs text-success-strong">
              Produced and recorded. Print or download it as often as you like — it is the same
              document each time. To change what it says, close this and correct it from the
              register, which keeps its number.
            </p>
          ) : (
            <p className="max-w-xl text-xs text-muted-foreground">{note}</p>
          )}

          {/*
            Both endings, with the one this screen was reached for filled in.

            Ordered so the emphasised button is last, which is where the eye and
            the thumb both end up. Every answer goes at once either way,
            including the pages not stepped to: a run confirmed from page one is
            a run whose later pages were left as the record filled them, which
            is a decision the clerk is allowed to make.
          */}
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={working}>
              {issued ? 'Done' : 'Cancel'}
            </Button>

            <Button
              variant={primaryAction === 'print' ? 'outline' : 'default'}
              className={primaryAction === 'download' ? 'order-last' : undefined}
              disabled={working || !current}
              onClick={() => void finish('download')}
            >
              {acting === 'download' ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Download className="size-4" aria-hidden />
              )}
              {issued ? 'Download again' : 'Download'}
              {!issued && primaryAction === 'download' && documents.length > 1
                ? ` all ${documents.length}`
                : ''}
            </Button>

            <Button
              variant={primaryAction === 'print' ? 'default' : 'outline'}
              disabled={working || !current}
              onClick={() => void finish('print')}
            >
              {acting === 'print' ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Printer className="size-4" aria-hidden />
              )}
              {issued ? 'Print again' : primaryAction === 'print' ? confirmLabel : 'Print'}
              {!issued && primaryAction === 'print' && documents.length > 1
                ? ` all ${documents.length}`
                : ''}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
