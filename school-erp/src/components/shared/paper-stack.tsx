'use client';

import { useEffect, useMemo, useRef, type Ref } from 'react';

import { pageWidthPx } from '@/features/templates/fill-preview';
import { pageSheet } from '@/features/templates/merge';
import { splitPages } from '@/features/templates/paginate';
import { cn } from '@/lib/utils';

/**
 * A document drawn as the SHEETS it will come out on, each one named.
 *
 * ── What every preview in this product used to show ────────────────────────
 * One white rectangle with `min-height: 297mm`, growing downwards without end.
 * A design that declares a page break was drawn as a single impossible sheet;
 * a design whose table simply runs long was drawn the same way. So the two
 * questions a person opens a preview to answer — "which page is the signature
 * block on" and "how many sheets is this" — had no answer anywhere on the
 * screen, and were answered at the printer, after the paper was used.
 *
 * ── The two ways a page ends, and why both are drawn ───────────────────────
 * A design ENDS a page deliberately (`page-break-after: always`, the Assets
 * panel's Page break) or it ends one by RUNNING OUT OF PAPER. Both produce a
 * new sheet at the printer and only the first is visible in the markup, so a
 * preview that showed only declared breaks would be confidently wrong about
 * every form that grew one line too long — which is the common case, and the
 * one a designer is actually hunting.
 *
 * So: declared breaks become separate sheets, because the split point is known
 * exactly and `splitPages` can cut there. Overflow is MEASURED after layout
 * and drawn as a rule across the paper where the sheet ends, labelled. It is
 * not re-flowed into a second sheet — that would mean reimplementing the
 * browser's own fragmentation, differently from the headless Chrome that makes
 * the actual PDF, and a preview that guesses where a table breaks and guesses
 * wrong sends somebody to move a signature block that was never in the wrong
 * place.
 *
 * ── Why the captions and rules are written imperatively ────────────────────
 * They are measurements. Nothing can know how many sheets a page runs to until
 * the browser has laid it out, and the answer changes with the zoom, the page
 * size and every keystroke into a text box that wraps a line. Holding it in
 * React state would mean setting state from an effect on every one of those —
 * the cascade this codebase lints against — to produce a caption. So the
 * effect measures and writes the text, and React owns the structure.
 */

/** How the caption reads for one drawn sheet. */
function caption(index: number, total: number, runsTo: number): string {
  const name = runsTo > 1 ? `Pages ${index + 1}–${index + runsTo}` : `Page ${index + 1}`;
  return total > 1 || runsTo > 1 ? `${name} of ${total}` : '';
}

export function PaperStack({
  html,
  pageSize,
  scale = 1,
  /** Applied to the element the caller wants to read the injected nodes from. */
  innerRef,
  /** Scope class for the document's own CSS — `doc-canvas`, `template-body`. */
  contentClassName,
  className,
}: {
  html: string;
  pageSize: string;
  scale?: number;
  innerRef?: Ref<HTMLDivElement>;
  contentClassName?: string;
  className?: string;
}) {
  const stack = useRef<HTMLDivElement>(null);
  const box = pageSheet(pageSize);

  /*
    Split once per document. The identity of each `{ __html }` matters as much
    as the string inside it: React compares the prop by reference before it
    looks at the markup, so rebuilding these objects every render would
    re-inject every sheet — destroying, on each keystroke, the very input the
    caret is sitting in.
  */
  const pages = useMemo(() => splitPages(html).map((page) => ({ __html: page })), [html]);

  /*
    Where the paper ends, in the same CSS pixels `offsetHeight` reports.
    `zoom` scales what is painted and leaves those numbers alone, which is why
    the rules stay on the fold as somebody zooms in to read a signature line.
  */
  const pageHeight = pageWidthPx(box.minHeight);

  useEffect(() => {
    const node = stack.current;
    if (!node || pageHeight <= 0) return;

    const sheets = [...node.querySelectorAll<HTMLElement>('[data-sheet]')];

    /*
      Two passes, deliberately. Every sheet has to be measured before any
      caption can be written, because a caption says "of 7" — and the seventh
      sheet is only known once the sheet that runs to three of them has been
      measured. Writing as we went would caption page one against a total that
      was still being counted.
    */
    const runs = sheets.map((sheet) => {
      const content = sheet.querySelector<HTMLElement>('[data-content]');
      const tall = content?.scrollHeight ?? 0;
      // A hair over the page is the paper's own rounding, not a second sheet.
      return Math.max(1, Math.ceil((tall - 2) / pageHeight));
    });

    const total = runs.reduce((sum, run) => sum + run, 0);
    let printed = 0;

    sheets.forEach((sheet, index) => {
      const runsTo = runs[index];

      const label = sheet.parentElement?.querySelector<HTMLElement>('[data-caption]');
      if (label) {
        label.textContent = caption(printed, total, runsTo);
        label.hidden = label.textContent === '';
      }

      const guides = sheet.querySelector<HTMLElement>('[data-guides]');
      if (guides) {
        guides.replaceChildren();
        /*
          A rule on every fold inside this sheet — never after the last one,
          which is where the sheet already ends and where a line would read as
          a page that is not there.
        */
        for (let fold = 1; fold < runsTo; fold += 1) {
          const rule = document.createElement('div');
          rule.className = 'doc-fold';
          rule.style.top = `${fold * pageHeight}px`;
          rule.dataset.foldLabel = `end of page ${printed + fold}`;
          guides.append(rule);
        }
      }

      printed += runsTo;
    });
  });

  return (
    <div ref={stack} className={cn('flex flex-col items-center gap-6', className)}>
      <style>{`
        .doc-fold {
          position: absolute;
          left: 0;
          right: 0;
          border-top: 1px dashed var(--color-primary, #2563eb);
          opacity: 0.55;
        }
        .doc-fold::after {
          content: attr(data-fold-label);
          position: absolute;
          right: 0;
          top: 2px;
          font: 500 10px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif;
          letter-spacing: 0.02em;
          color: var(--color-primary, #2563eb);
          background: var(--color-background, #fff);
          padding: 0 4px;
          border-radius: 3px;
        }
      `}</style>

      <div ref={innerRef} className="contents">
        {pages.map((page, index) => (
          // Keyed by position: a sheet has no identity beyond where it falls,
          // and keying on its content would re-inject every page whenever any
          // of them changed — under the caret, mid-keystroke.
          <figure key={index} className="m-0 flex flex-col items-center gap-1.5">
            <figcaption
              data-caption
              hidden
              className="self-start text-[11px] font-medium tracking-wide text-muted-foreground uppercase"
            />
            <div
              data-sheet
              className="relative bg-white shadow-sm"
              style={{ width: box.width, minHeight: box.minHeight, zoom: scale }}
            >
              <div
                data-content
                className={cn('p-[12mm] text-[#111]', contentClassName)}
                // Sanitised on the server by the same function every print path
                // runs a template through; every substituted value is escaped.
                dangerouslySetInnerHTML={page}
              />
              {/* Drawn over the paper, never in it — a fold marker that a
                  pointer could land on would sit between a clerk and the box
                  underneath it. */}
              <div data-guides aria-hidden className="pointer-events-none absolute inset-0" />
            </div>
          </figure>
        ))}
      </div>
    </div>
  );
}
