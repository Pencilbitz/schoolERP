"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { pageSheet, renderTemplate } from "@/features/templates/merge";
import { sampleGroupsFor, sampleMergeValues, sampleRowsFor } from "@/features/templates/sample";
import { cn } from "@/lib/utils";
import type { PageSize, TemplateKind } from "@/types/database";

/** CSS reference pixels per millimetre, at the 96dpi the browser lays print units out on. */
const PX_PER_MM = 96 / 25.4;

/** A page's width and height in px, from the millimetre sheet it prints on. */
export function pageBox(pageSize: PageSize | undefined) {
  const page = pageSheet(pageSize ?? "A4");
  return {
    width: parseFloat(page.width) * PX_PER_MM,
    height: parseFloat(page.minHeight) * PX_PER_MM,
  };
}

/**
 * The design as a standalone document, ready for a sandboxed frame.
 *
 * Shared with the full-size preview so the small picture and the big one are
 * the same render — a thumbnail that disagrees with the preview it opens is
 * worse than no thumbnail.
 */
export function previewDocument(html: string, schoolName: string, kind?: TemplateKind) {
  /*
    The repeating row gets sample lines too, when the caller says which document
    this is. Without them a receipt's particulars table renders as a literal row
    of `{{line_particular}}` — and that table is the part a school is actually
    comparing when it puts two designs side by side.
  */
  const filled = renderTemplate(
    html || "",
    sampleMergeValues(schoolName),
    kind ? sampleRowsFor(kind) : undefined,
    // And the groups a report card's charts repeat over — without them the
    // picture shows `{{bar_subject}}` where the canvas shows bars.
    kind ? sampleGroupsFor(kind) : undefined,
  );
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;padding:0;background:#fff;
      font-family:Inter,system-ui,sans-serif;font-size:12px;color:#111}
    *{box-sizing:border-box}
    table{border-collapse:collapse;width:100%}
    img{max-width:100%}
  </style></head><body>${filled}</body></html>`;
}

/**
 * A design, shown small enough to choose from.
 *
 * ── Why this renders the real HTML instead of showing a stored picture ─────
 * A picture has to be captured, stored, and re-captured every time the design
 * changes — and the one time it is not re-captured is the time a school picks
 * a design by a thumbnail that no longer matches what prints. Rendering the
 * design itself cannot go stale: the card is the document, at a fifth of the
 * size.
 *
 * It also costs nothing to keep. There is no image pipeline, no storage bucket
 * and no upload step in the console, which is most of what a preview feature
 * usually is.
 *
 * ── Why an iframe, and why sandboxed to nothing ───────────────────────────
 * The HTML is arbitrary and carries its own `<style>`; dropping it into the
 * page would let a design's CSS reach the application's own chrome — one
 * `* { display:none }` in a template and the settings screen goes blank. An
 * iframe gives it a document of its own to style.
 *
 * `sandbox=""` — with no allow-tokens at all — is the strictest setting there
 * is: no scripts, no forms, no popups, no same-origin access. A design is
 * printed matter, so it needs none of them, and the console is not the place to
 * discover that somebody pasted a `<script>` into a receipt.
 *
 * ── Why the sample values are merged in ───────────────────────────────────
 * A thumbnail full of `{{student_name}}` shows the reader the plumbing rather
 * than the document. The same placeholder set the designer's own preview uses
 * is substituted here, so the card looks like the paper it will produce.
 */
export function TemplateThumb({
  html,
  kind,
  pageSize = "A4",
  schoolName,
  className,
  emptyLabel = "Nothing designed yet",
}: {
  html: string;
  /** Which document this is, so the repeating row gets sample lines too. */
  kind?: TemplateKind;
  pageSize?: PageSize;
  /** Used by the sample values, so the preview carries the reader's own name. */
  schoolName: string;
  className?: string;
  /** What stands in for a design nobody has drawn yet. */
  emptyLabel?: string;
}) {
  const page = pageBox(pageSize);
  const frame = useRef<HTMLDivElement | null>(null);

  /**
   * The scale is measured, not assumed.
   *
   * This used to be a hardcoded `scale(0.21)`, which is a fifth of A4 and
   * nothing like a fifth of anything else: an A6 slip rendered at that scale
   * left half the card white, and a card in a wider column left the page
   * marooned in one corner. Now every gallery — twelve of them, at three
   * breakpoints, over four page sizes — fills its card edge to edge.
   */
  const [scale, setScale] = useState(0);
  /**
   * Whether the frame has come into view.
   *
   * A gallery can hold thirty designs, and thirty sandboxed documents parsed on
   * load is a settings screen that hangs before it paints. The ones below the
   * fold are drawn when they are scrolled to, which is also when anybody could
   * have seen them.
   */
  const [seen, setSeen] = useState(false);

  useEffect(() => {
    const element = frame.current;
    if (!element) return;

    // Measured now as well as on resize: an observer's first report never
    // arrives for an element that was laid out before it was watched.
    /*
     * Never magnified, only reduced.
     *
     * The scale fits the page's width to the frame, which is right for every
     * sheet a stationer sells — and wrong the moment a design's page is smaller
     * than the thumbnail. 0506 made that possible: a card at 54mm is about
     * 204px, in a frame around 400px, so the card was blown up to twice its
     * size and the thumbnail showed the top third of a header band. A small
     * page is drawn at its own size with room around it, which is what a
     * 54×86mm card looks like beside an A4 sheet in real life.
     */
    const fit = () => {
      const width = element.clientWidth;
      if (width > 0) setScale(Math.min(1, width / page.width));
    };

    fit();
    const measure = new ResizeObserver(fit);
    measure.observe(element);

    const watch = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setSeen(true);
          watch.disconnect();
        }
      },
      /*
        A short scroll's lead, not a screen's. At 600px every card of a
        twelve-card gallery was already "visible" at mount, so all twelve A4
        documents parsed in the same frame burst and the observer gated
        nothing. 200px still has a row drawn before it scrolls on screen.
      */
      { rootMargin: "200px" },
    );
    watch.observe(element);

    return () => {
      measure.disconnect();
      watch.disconnect();
    };
  }, [page.width]);

  const document = useMemo(
    () => (seen ? previewDocument(html, schoolName, kind) : null),
    [seen, html, schoolName, kind],
  );

  if (!html?.trim()) {
    return (
      <div
        className={cn(
          "flex items-center justify-center rounded-md border border-dashed bg-muted/30",
          className,
        )}
      >
        <p className="text-xs text-muted-foreground">{emptyLabel}</p>
      </div>
    );
  }

  return (
    <div
      ref={frame}
      className={cn(
        "relative overflow-hidden rounded-md border bg-white",
        className,
      )}
    >
      {/*
        The page is rendered at its true width and then scaled, rather than
        rendered narrow. A receipt laid out for 210mm reflows into nonsense at
        200px — column widths collapse, a two-column header stacks — and the
        thumbnail would be a picture of a document the school will never print.
      */}
      {document && scale > 0 && (
        <iframe
          title="Design preview"
          sandbox=""
          srcDoc={document}
          aria-hidden
          tabIndex={-1}
          className="pointer-events-none absolute top-0 left-0 origin-top-left border-0"
          style={{
            width: page.width,
            height: page.height,
            transform: `scale(${scale})`,
          }}
        />
      )}
      {/* Over the top, so a click anywhere on the card reaches the card. */}
      <span className="absolute inset-0" aria-hidden />
    </div>
  );
}
