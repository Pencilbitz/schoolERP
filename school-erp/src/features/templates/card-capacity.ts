import { CARD_PAGE_SIZES, pageSheet } from '@/features/templates/merge';

/**
 * How many cards land on one sheet.
 *
 * The sheet builder never counts: it lays a flex grid and lets the cards wrap,
 * which is what makes it indifferent to a school that redesigns its card a
 * millimetre wider. But every screen that offers to print one has to answer
 * "how much paper is this" BEFORE the layout exists, and a clerk loading a tray
 * needs that number to be the same on all of them.
 *
 * ── Why it takes a page size now ───────────────────────────────────────────
 * It used to answer ten, always, because the sheet was always A4. It is not:
 * a design names its own paper, and 0506 added a page that IS one card. Ten was
 * then not an approximation but a different document — a school printing three
 * cards at card size was told four sheets, having asked for three.
 *
 * ── Still a plan for the tray, not a promise ───────────────────────────────
 * The card's own size is inside the design's markup, which this module
 * deliberately cannot read — it is client-safe, with no sanitiser and no merge,
 * so a number on a screen never drags the print layer into a bundle. So it
 * assumes the 54×86mm the shipped designs are drawn at. A school that draws a
 * wider card prints fewer per sheet than this says, which is why every screen
 * that uses it says "about" nowhere and simply never contradicts another.
 */

/** What the sheet builder lays: an 8mm margin and a 4mm gutter. See `sheetCss`. */
const MARGIN_MM = 8;
const GAP_MM = 4;

/** The size the shipped card designs are drawn at. */
const CARD_W_MM = 54;
const CARD_H_MM = 86;

function mm(value: string): number {
  return parseFloat(value);
}

/** How many of a thing `span` wide fit across `available`, with `gap` between. */
function across(available: number, span: number, gap: number): number {
  return Math.max(1, Math.floor((available + gap) / (span + gap)));
}

export function cardsPerSheet(pageSize?: string | null): number {
  // A card-size page holds exactly one card, by definition — that is what makes
  // it a card-size page rather than a small sheet.
  if (CARD_PAGE_SIZES.has(pageSize ?? '')) return 1;

  const page = pageSheet(pageSize ?? 'A4');
  const usableW = mm(page.width) - MARGIN_MM * 2;
  const usableH = mm(page.minHeight) - MARGIN_MM * 2;

  return across(usableW, CARD_W_MM, GAP_MM) * across(usableH, CARD_H_MM, GAP_MM);
}

/**
 * Kept for the screens that have no design in hand, and meaning what it always
 * meant: A4.
 */
export const CARDS_PER_SHEET = cardsPerSheet('A4');

export function sheetsFor(cards: number, pageSize?: string | null): number {
  return Math.ceil(cards / cardsPerSheet(pageSize));
}

/** "3 sheets" / "1 sheet" — the phrase, so no screen writes its own plural. */
export function sheetPhrase(cards: number, pageSize?: string | null): string {
  const sheets = sheetsFor(cards, pageSize);
  return `${sheets} sheet${sheets === 1 ? '' : 's'}`;
}

/** "12 cards" / "1 card", the same way. */
export function cardPhrase(cards: number): string {
  return `${cards} card${cards === 1 ? '' : 's'}`;
}

/**
 * How a run's paper is described where the design's own name for it matters —
 * "9 sheets", or "3 cards" when the page IS the card and "sheet" would be a
 * word for something nobody is holding.
 */
export function paperPhrase(cards: number, pageSize?: string | null): string {
  return CARD_PAGE_SIZES.has(pageSize ?? '')
    ? `${cards} page${cards === 1 ? '' : 's'}`
    : sheetPhrase(cards, pageSize);
}
