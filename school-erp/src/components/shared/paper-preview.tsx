'use client';

import { Loader2, Maximize2, Minus, Plus } from '@/components/icons';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import { Button } from '@/components/ui/button';

/**
 * A document drawn as the paper it is about to become.
 *
 * ── What this is ───────────────────────────────────────────────────────────
 * The toolbar and the desk that every "look at it before you commit it" dialog
 * needs: a zoom that defaults to whatever shows the whole width, and an inert
 * frame holding the EXACT markup Print and Download will use, so the three can
 * never disagree about so much as a cut guide.
 *
 * It was written twice before it was extracted — once for a sheet of identity
 * cards, once for a challan — and the second copy is what made it a component.
 * Both callers keep their own copy of the sentence above the paper (how many
 * cards on how many sheets; which certificate and its number), which is why the
 * toolbar takes a `leading` slot rather than a set of labelled props.
 *
 * ── Why the frame measures itself ──────────────────────────────────────────
 * How tall a document is cannot be worked out from what went into it. A run of
 * ten cards claims one A4 sheet and lays out over two; a certificate whose
 * design has a long body runs onto a second page. So `minHeight` is only the
 * estimate that sizes the box on first paint — close enough that nothing
 * visibly jumps — and the document's real height replaces it the moment the
 * frame can report one.
 *
 * ── Why an iframe, and why it is inert ─────────────────────────────────────
 * The markup is a whole document with its own `@page` rule and its own styles;
 * rendering it inside the app's stylesheet would show something the printer
 * will not produce. `sandbox="allow-same-origin"` — and deliberately NOT
 * `allow-scripts` — buys the one thing the sandbox has to give up for the
 * height to be readable, and nothing else: an unscripted document cannot act on
 * being same-origin.
 */

/** An A4 page at 96dpi — the size the print builders' `@page` rules declare. */
export const A4_WIDTH = 794;
export const A4_HEIGHT = 1123;

export function PaperPreview({
  html,
  title,
  pageWidth = A4_WIDTH,
  minHeight = A4_HEIGHT,
  minScale = 0.3,
  maxScale = 1,
  leading,
  waitingLabel = 'Laying out the page…',
}: {
  /** Null while the server is still producing it — the desk shows a wait. */
  html: string | null;
  title: string;
  /** The paper's width in CSS pixels. A4 unless the design says otherwise. */
  pageWidth?: number;
  /** What to reserve before the document reports its own height. */
  minHeight?: number;
  minScale?: number;
  /** Card sheets are never enlarged past true size; a certificate may be. */
  maxScale?: number;
  /** The sentence about this document, at the left of the toolbar. */
  leading?: ReactNode;
  waitingLabel?: string;
}) {
  /**
   * The document's true height, once it has one.
   *
   * Reset whenever new markup arrives, so a second document is never drawn in
   * the first one's box.
   */
  const [measured, setMeasured] = useState<number | null>(null);
  const [shown, setShown] = useState(html);
  if (html !== shown) {
    setShown(html);
    setMeasured(null);
  }

  const measure = useCallback((frame: HTMLIFrameElement | null) => {
    // `documentElement` rather than `body`: the body has no height of its own
    // here, and `scrollHeight` on it stops at the last line rather than at the
    // last page break.
    const height = frame?.contentDocument?.documentElement?.scrollHeight;
    if (height && height > 0) setMeasured(height);
  }, []);

  /*
   * How big to draw it. `null` is "whatever fits", which is what somebody
   * opening a preview wants first; a number is a size they chose, and it is
   * kept while they scroll down ten pages of it.
   */
  const [zoom, setZoom] = useState<number | null>(null);
  const desk = useRef<HTMLDivElement>(null);
  const [deskWidth, setDeskWidth] = useState(0);

  useEffect(() => {
    const node = desk.current;
    if (!node) return;
    // Observed rather than measured once: a dialog is sized from the viewport,
    // and a laptop that gets a second monitor should not keep the first fit.
    const observer = new ResizeObserver(([entry]) => setDeskWidth(entry.contentRect.width));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const fit =
    deskWidth > 0
      ? Math.min(maxScale, Math.max(minScale, (deskWidth - 32) / pageWidth))
      : maxScale;
  const scale = zoom ?? fit;
  // The estimate until the document says otherwise. Never shorter than the
  // estimate, so a frame that fails to report keeps a page's worth of room.
  const height = Math.max(measured ?? 0, minHeight);

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-5 py-2">
        {leading}

        <div className="ml-auto flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={scale <= minScale + 0.01}
            title="Smaller"
            onClick={() => setZoom(Math.max(minScale, Math.round((scale - 0.1) * 100) / 100))}
          >
            <Minus className="size-4" aria-hidden />
            <span className="sr-only">Show the page smaller</span>
          </Button>
          <span className="w-12 text-center text-xs text-muted-foreground tabular-nums">
            {Math.round(scale * 100)}%
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={scale >= maxScale}
            title="Larger"
            onClick={() => setZoom(Math.min(maxScale, Math.round((scale + 0.1) * 100) / 100))}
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
        {!html ? (
          <p className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden /> {waitingLabel}
          </p>
        ) : (
          /*
           * Two boxes, not one. The outer is the room the SCALED page takes, so
           * the scroll area reserves exactly that and nothing jumps when the
           * zoom changes; the inner is the page at true size with a transform
           * on it, because scaling the iframe itself would re-lay the document
           * at the smaller width and print a different page from the one on
           * screen.
           */
          <div className="mx-auto" style={{ width: pageWidth * scale, height: height * scale }}>
            <iframe
              title={title}
              srcDoc={html}
              sandbox="allow-same-origin"
              onLoad={(event) => measure(event.currentTarget)}
              className="border-0 bg-white shadow-sm"
              style={{
                width: pageWidth,
                height,
                transform: `scale(${scale})`,
                transformOrigin: 'top left',
              }}
            />
          </div>
        )}
      </div>
    </>
  );
}
