import { CARD_PAGE_SIZES, pageSheet, renderTemplate } from '@/features/templates/merge';
import { escapeHtml } from '@/features/templates/print-sheet';
import { sanitizeTemplateHtml } from '@/lib/html/sanitize-template';

/**
 * A sheet of identity cards, cut guides included.
 *
 * Lifted out of the students' card module the day staff needed the same sheet.
 * The layout is the argument: a school with one laser printer prints a page of
 * cards and cuts them apart, so the template is ONE card and this lays as many
 * as fit onto A4. Two copies of that would be two answers to how wide the cut
 * guide is, and the office would find the second one with a guillotine.
 *
 * ── One sheet, or a bundle of them ──────────────────────────────────────────
 * {@link cardSheetHtml} lays one flat run of cards — a class, a department, a
 * single card being reprinted. {@link cardBundleHtml} lays several such runs in
 * one document, each starting on a fresh page under its own caption, because a
 * whole-school run is not one pile of cards: it is one bundle per class, handed
 * to one class teacher each. Interleaving 5-A and 5-B on the same sheet would
 * mean sorting eight hundred cut cards by hand afterwards.
 */

export interface CardValues {
  id: string;
  name: string;
  values: Record<string, string>;
}

/** One bundle within a run — a class, a section, a department. */
export interface CardGroup {
  /** Printed above the group's cards: "Class 5 — A". */
  label: string;
  cards: CardValues[];
  /**
   * The design THIS bundle prints on, where a run spans more than one.
   *
   * A staff identity card is mapped by department (0533), so a run covering
   * the whole staffroom can legitimately be two designs — the teaching card
   * and the support-staff card — in one document. Omitted, the group prints on
   * the bundle's own template, which is every other run in the app.
   *
   * The PAPER cannot vary the same way: `@page` is a property of the document,
   * not of a section, so a run whose designs disagree on page size has to be
   * refused by the caller rather than silently laid on one of them.
   */
  html?: string;
}

export interface PrintableCardSheet {
  html: string;
  title: string;
  /** How many cards were laid out, for the toast that follows. */
  count: number;
  /**
   * The paper this sheet was laid on — the design's own `page_size`.
   *
   * Carried out with the markup because the PREVIEW needs it too. Print and
   * Download both hand this exact string to a browser, which reads the `@page`
   * rule inside it; the preview draws a desk in CSS pixels and had no way to
   * ask, so it drew A4 whatever the design said. A card-size run then previewed
   * as a card in the corner of an A4 page and downloaded as a card-size PDF —
   * the two disagreeing about the same document, which is the one thing a
   * preview exists to rule out.
   */
  pageSize: string;
}

/**
 * A 1×1 transparent GIF behind a grey frame.
 *
 * Inline rather than a file so the sheet stays self-contained — a print window
 * that has to fetch an asset can race the print dialog and produce a page of
 * gaps. Exported because every card path needs the same fallback: an `<img>`
 * with an empty `src` renders as a browser's broken-image glyph, and that
 * prints.
 */
export const BLANK_PHOTO =
  'data:image/gif;base64,R0lGODlhAQABAIAAAMzMzP///yH5BAEAAAEALAAAAAABAAEAAAICTAEAOw==';

/**
 * The paper, and how the cards sit on it.
 *
 * ── Why this is a function now ─────────────────────────────────────────────
 * It was a constant that said `@page { size: 210mm 297mm }`, so every card run
 * came out A4 whatever the design said — a school that set its identity card
 * to A5 got an A5-sized design laid on A4 paper, and the PDF it downloaded was
 * an A4 page with a card in the corner. `preferCSSPageSize` reproduces the
 * `@page` rule faithfully, which means a hardcoded one is reproduced faithfully
 * too. The design's own `page_size` decides, exactly as it does for every
 * letter and certificate.
 *
 * ── The two shapes of card run ─────────────────────────────────────────────
 * A SHEET (A4, A5, anything a stationer sells) is many cards laid in a grid
 * with a dashed guide the office cuts along and an 8mm margin the printer can
 * hold. A CARD PAGE (CR80) is one card per page filling the paper: a card
 * printer feeds blanks, there is nothing to cut, and an 8mm margin would take a
 * sixth of a 54mm card. Same designs, same tokens — only the paper differs.
 */
function sheetCss(pageSize: string | null | undefined): string {
  const { width, minHeight } = pageSheet(pageSize);
  const oneCard = CARD_PAGE_SIZES.has(pageSize ?? '');

  return `
    @page { size: ${width} ${minHeight}; margin: ${oneCard ? '0' : '8mm'}; }
    * { box-sizing: border-box; }
    body { margin: 0; font: 12px system-ui, -apple-system, "Segoe UI", sans-serif; color: #111; }
    .sheet {
      display: flex;
      flex-wrap: wrap;
      gap: 4mm;
      align-content: flex-start;
    }
    /* A dashed guide the office cuts along. Outside the card's own border so it
       never prints on the card itself. */
    .cell {
      outline: 0.2mm dashed #bbb;
      outline-offset: 1.5mm;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    /* The caption on a bundle's page. Small and grey: it is a label for the
       person holding the paper, not part of any card, and it is cut away with
       the margin. A group never starts mid-page, so the caption is always at
       the top of the sheet its cards are on. */
    .group + .group { break-before: page; page-break-before: always; }
    .group-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 4mm;
      margin: 0 0 3mm;
      padding-bottom: 1.5mm;
      border-bottom: 0.3mm solid #ddd;
      font-size: 9pt;
      color: #444;
    }
    .group-head strong { font-size: 10pt; color: #111; }
    ${
      oneCard
        ? `/* One card per page: no gap to distribute, no guide to cut along, and
             a page break after every cell so a card printer gets one blank per
             card. The caption a bundle prints is dropped for the same reason —
             there is no margin to cut it away with, so it would print ON the
             card. */
           .sheet { display: block; }
           .cell { outline: none; outline-offset: 0; break-after: page; page-break-after: always; }
           .cell:last-child { break-after: auto; page-break-after: auto; }
           .group-head { display: none; }`
        : ''
    }
`;
}

/**
 * Whether the sheet prints itself the moment it loads.
 *
 * The same distinction the letters draw in `documentSheet`, arrived at for the
 * same reason. A sheet written into a NEW WINDOW has to carry the script: the
 * page that opened it cannot drive a window it has handed over, so without it
 * the clerk gets a tab of cards and no print dialog. A sheet shown in the
 * preview must NOT: it is already on screen in a frame the page owns, and a
 * document that opens a print sheet on load would raise one behind the preview
 * the moment it appeared — and again every time a school double-clicked the
 * file it saved.
 */
export interface CardSheetOptions {
  autoPrint?: boolean;
  /**
   * The paper this design is printed on — the design's own `page_size`.
   *
   * Optional only so the two dozen call sites that pass nothing keep working;
   * every real caller has the template in hand and should pass it. Omitted, it
   * falls back to A4, which is what the sheet always did.
   */
  pageSize?: string | null;
}

function sheetDocument(
  bodyHtml: string,
  title: string,
  { autoPrint = true, pageSize }: CardSheetOptions = {},
): string {
  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    `<title>${escapeHtml(title)}</title>`,
    `<style>${sheetCss(pageSize)}</style>`,
    '</head><body>',
    bodyHtml,
    // Waits for the photographs. `window.print()` on load fires before remote
    // images have decoded, and a card printed mid-fetch comes out with a hole
    // where the face should be.
    autoPrint
      ? '<script>window.addEventListener("load",function(){setTimeout(function(){window.print();},350);});</script>'
      : '',
    '</body></html>',
  ].join('\n');
}

function grid(cards: CardValues[], clean: string): string {
  const body = cards
    .map((card) => `<div class="cell">${renderTemplate(clean, card.values)}</div>`)
    .join('\n');
  return `<div class="sheet">${body}</div>`;
}

export function cardSheetHtml(
  cards: CardValues[],
  templateHtml: string,
  title: string,
  options: CardSheetOptions = {},
): PrintableCardSheet {
  const clean = sanitizeTemplateHtml(templateHtml);

  return {
    title,
    count: cards.length,
    pageSize: options.pageSize ?? 'A4',
    html: sheetDocument(grid(cards, clean), title, options),
  };
}

/**
 * Several groups of cards in one document, each on its own sheet.
 *
 * The template is sanitised once per DISTINCT design rather than per group: a
 * whole-school run is eight hundred renders of the same card, and re-parsing
 * the design for each of them is the difference between a run that takes a
 * moment and one an office assumes has hung. Most runs have exactly one
 * design; a staff run may have one per department (0533).
 *
 * A group with no cards is dropped rather than printed as an empty page — a
 * class where every child is missing a photograph, with "skip those" ticked,
 * should not cost a blank sheet in the middle of the bundle.
 */
export function cardBundleHtml(
  groups: CardGroup[],
  templateHtml: string,
  title: string,
  options: CardSheetOptions = {},
): PrintableCardSheet {
  /*
    Sanitised once per DISTINCT design rather than once per group: a staff run
    may carry a design per department (0533), and a bundle of nine departments
    on two designs should parse two, not nine. The bundle's own template is in
    the cache from the start, so a run where no group names its own — every run
    but the staff card's — parses exactly one, as it always did.
  */
  const cleaned = new Map<string, string>([[templateHtml, sanitizeTemplateHtml(templateHtml)]]);
  const cleanFor = (html: string | undefined): string => {
    const source = html ?? templateHtml;
    const already = cleaned.get(source);
    if (already !== undefined) return already;
    const clean = sanitizeTemplateHtml(source);
    cleaned.set(source, clean);
    return clean;
  };

  const filled = groups.filter((group) => group.cards.length > 0);

  const body = filled
    .map(
      (group) =>
        `<section class="group">` +
        `<div class="group-head"><strong>${escapeHtml(group.label)}</strong>` +
        `<span>${group.cards.length} card${group.cards.length === 1 ? '' : 's'}</span></div>` +
        grid(group.cards, cleanFor(group.html)) +
        `</section>`,
    )
    .join('\n');

  return {
    title,
    count: filled.reduce((total, group) => total + group.cards.length, 0),
    pageSize: options.pageSize ?? 'A4',
    html: sheetDocument(body, title, options),
  };
}
