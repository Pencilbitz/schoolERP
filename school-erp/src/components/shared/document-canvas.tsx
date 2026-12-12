'use client';

import { useEffect, useRef, useState } from 'react';

import {
  fillablePreviewHtml,
  type PreviewDocument,
} from '@/features/templates/fill-preview';
import { PaperStack } from '@/components/shared/paper-stack';

/**
 * A document, drawn at the size it will print, with a box on every line it
 * still asks about.
 *
 * ── Why this is a component and not part of the preview dialog ──────────────
 * The dialog owns a *run*: a bundle of children stepped through one at a time,
 * confirmed once at the end. The transfer certificate is the other shape — one
 * document, on its own page, edited and re-edited and printed from where it is
 * being read. Both need the same paper: the same page box, the same merge, the
 * same blue boxes sitting on the lines the record cannot fill.
 *
 * So the paper lives here and the two screens decide what surrounds it.
 *
 * ── Why the rules are scoped to `.doc-canvas` ──────────────────────────────
 * The caller's own CSS is nested inside it — `td,th { padding: 4px 8px }` is
 * the thing that decides whether a certificate still fits on one page, and a
 * print path has to be able to hand it over without knowing what this component
 * calls its container, and without it escaping onto the rest of the screen.
 *
 * ── Why the markup is rebuilt only when the document changes ───────────────
 * It is injected with `dangerouslySetInnerHTML`, which replaces the subtree
 * wholesale. Rebuilding on every keystroke would destroy and re-create the
 * input the caret is sitting in. So the browser owns the boxes once they are
 * drawn and a delegated listener reads what is typed back out; the string is
 * rebuilt only when the document itself changes — which on this screen means
 * the certificate has just been issued and the number and date it was drawn
 * without now exist.
 *
 * ── Where the paper itself is drawn ────────────────────────────────────────
 * `PaperStack`, which cuts the document at its declared page breaks, captions
 * each sheet, and rules a line across the paper wherever a page runs past the
 * bottom. Shared with the template designer's own preview on purpose: two
 * implementations of "how many sheets is this" is two answers, and a school
 * would find the second one at the printer.
 */
/**
 * The three controls a merged design can grow — see `controlFor` in
 * `fill-preview.ts`. They were all `<input>` until a school's dropdown and
 * multi-line fields started being asked in their own shape.
 */
type FillControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

export function DocumentCanvas({
  document: source,
  values,
  onChange,
  pageSize,
  documentCss,
  /** Whether the boxes accept typing. A reader without the grant still sees them. */
  readOnly = false,
  /** 1 is actual size. The paper scales; the page around it does not. */
  scale = 1,
  className,
}: {
  document: PreviewDocument;
  /** What has been typed so far, keyed by token. */
  values: Record<string, string>;
  onChange: (token: string, value: string) => void;
  pageSize: string;
  documentCss?: string;
  readOnly?: boolean;
  scale?: number;
  className?: string;
}) {
  const container = useRef<HTMLDivElement>(null);

  /*
   * The drawn page, and the document it was drawn from.
   *
   * Adjusted during render rather than in an effect, which is the sanctioned
   * way to derive state from a prop: the redraw happens before anything paints,
   * so the page is never briefly the old document. `values` is read at that
   * moment and not depended on — when the certificate is redrawn because it has
   * just been issued, the boxes come back carrying what the person had typed by
   * then rather than what they had typed on arrival, and no keystroke in
   * between rebuilds the markup under the caret.
   */
  const [drawn, setDrawn] = useState(() => ({
    source,
    html: fillablePreviewHtml(source, values),
  }));
  if (drawn.source !== source) {
    setDrawn({ source, html: fillablePreviewHtml(source, values) });
  }
  const html = drawn.html;

  useEffect(() => {
    const node = container.current;
    if (!node) return;

    // Delegated, so the listener does not have to know how many boxes there are
    // or be re-attached each time the markup is redrawn.
    function handle(event: Event) {
      const target = event.target as FillControl | null;
      const token = target?.dataset?.fillToken;
      if (token) onChange(token, target!.value);
    }

    /*
      Both events, because not every control reports the same one. A text box
      fires `input` on each keystroke; a `<select>` fires `change` when a choice
      is committed, and only some browsers fire `input` alongside it. Listening
      for one of the two would have lost a dropdown's answer on the browsers
      that do not — silently, and only for the fields the school bothered to
      define choices for.

      Recording the same value twice is harmless: `record` writes a value into
      state under a token, so a duplicate is the same write again.
    */
    node.addEventListener('input', handle);
    node.addEventListener('change', handle);
    return () => {
      node.removeEventListener('input', handle);
      node.removeEventListener('change', handle);
    };
  }, [onChange]);

  /*
   * What was typed, put back on the paper.
   *
   * The boxes are uncontrolled — the browser owns them, which is what keeps the
   * caret still while somebody types — and that leaves one hole: anything that
   * redraws the markup builds fresh, empty inputs, and the conduct line typed a
   * moment ago is gone from the page while still being held in state. Saving
   * does exactly that, because the row it writes comes back as a new document.
   *
   * So after every redraw, and after every keystroke, each box is reconciled
   * against the answer held for it. The box being typed in is skipped: its DOM
   * value is what produced the state in the first place, and writing to a
   * focused input is how a caret ends up at the end of the word.
   */
  useEffect(() => {
    const node = container.current;
    if (!node) return;

    for (const input of node.querySelectorAll<FillControl>('.doc-fill')) {
      /*
        A `<select>` has no `readOnly` — the property does not exist on it, and
        assigning one would set a stray expando that changes nothing, leaving a
        dropdown on an already-issued document still changeable. `disabled` is
        the only lock it has.
      */
      if (input instanceof HTMLSelectElement) input.disabled = readOnly;
      else input.readOnly = readOnly;

      const want = values[input.dataset.fillToken ?? ''] ?? '';
      // Set on the elements rather than drawn as `pointer-events: none`, so a
      // keyboard reaches the same wall a mouse does.
      if (input !== window.document.activeElement && input.value !== want) input.value = want;
    }
  }, [readOnly, html, values]);

  return (
    <>
      <style>{`
        .doc-canvas {
          font: 12px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif;
          color: #111;
          table { border-collapse: collapse; }
          img { max-width: 100%; }
          ${documentCss ?? ''}
        }
        .doc-canvas .doc-fill {
          font: inherit;
          color: #1d4ed8;
          background: #eff6ff;
          border: 0;
          border-bottom: 1px dashed #60a5fa;
          border-radius: 2px 2px 0 0;
          padding: 0 4px;
          min-width: 9ch;
          max-width: 100%;
        }
        .doc-canvas .doc-fill::placeholder { color: #93a3b8; font-style: italic; }
        .doc-canvas .doc-fill:focus {
          background: #fff;
          outline: 2px solid #2563eb;
          outline-offset: 1px;
        }
        .doc-canvas .doc-fill:read-only,
        .doc-canvas .doc-fill:disabled {
          background: transparent;
          border-bottom-style: solid;
          border-bottom-color: #cbd5e1;
          color: #111;
          opacity: 1;
        }
        /* A dropdown and a multi-line note are the same box as the rest — a
           control that announced itself with the operating system's own chrome
           would look like a web form bolted onto the school's paper. */
        .doc-canvas select.doc-fill {
          appearance: none;
          -webkit-appearance: none;
        }
        .doc-canvas textarea.doc-fill {
          resize: vertical;
          vertical-align: top;
          width: 100%;
        }
      `}</style>

      {/*
        One sheet per page the design declares, each captioned, with a rule
        drawn across the paper wherever a page runs past the bottom. See
        `PaperStack` — the split and the measuring are shared with the
        designer's own preview, so the two screens cannot disagree about how
        many sheets a form is.

        `innerRef` rather than a wrapper of our own: the delegated listener and
        the value reconciliation below both reach the boxes through it, and
        they have to span every sheet — a remark typed on page two is filed the
        same way as a conduct typed on page one.
      */}
      <PaperStack
        html={html}
        pageSize={pageSize}
        scale={scale}
        innerRef={container}
        contentClassName="doc-canvas"
        className={className}
      />
    </>
  );
}
