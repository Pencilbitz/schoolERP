'use client';

import { useEffect } from 'react';

/**
 * Keeps a wide table's name column on screen (2026-12-15).
 *
 * A list that is wider than the window is read by scrolling it sideways, and
 * the moment the reader does, the name every other column belongs to slides
 * off the left edge. Every table in the workspace — the shared `DataTable`,
 * the `ui/table` parts and the hand-built `<table>`s — gets the same answer:
 * the identity column stays put and the rest scroll under it.
 *
 * ── Why one watcher rather than a prop on every table ───────────────────────
 * About two hundred screens draw tables three different ways. A prop would
 * have to be threaded through each, and the forty nobody remembered would be
 * the ones a teacher opens on a laptop. This watches the workspace instead and
 * marks a table only while it actually overflows its scroll box, so a table
 * that fits is left exactly as its screen drew it.
 *
 * ── What it pins ────────────────────────────────────────────────────────────
 * The first column, plus up to two narrow leading ones before it — a tick box,
 * a "#" or "S.No", a roll number — so "tick, #, name" keeps the name. It never
 * pins more than half the scroll box, and it leaves alone any table that:
 *   - pins its own columns already (the student roll does);
 *   - spans rows, or has a grouped heading, where "the second cell" is not
 *     the second column;
 *   - makes a whole row one link with a stretched pseudo-element, because a
 *     pinned cell would sit above that link and stop the row opening.
 *
 * It only writes `data-pin` and a few custom properties onto the `<table>`;
 * the drawing is in `globals.css` ("Pinned columns").
 *
 * ── Why it waits for React ──────────────────────────────────────────────────
 * A page streams in, and a table inside a Suspense boundary can sit in the DOM
 * as server HTML for a moment before React adopts it. Writing to it then makes
 * React find attributes the server never sent — a hydration error. So a table
 * is touched only once React has claimed it, and a table that is still waiting
 * is looked at again shortly after.
 */

const SKIP = '[role="grid"], .rdp-root, [data-document], [data-no-pin]';

/** "#", "S.No", "Sl. No.", "Roll", "Roll no" — a counter, not an identity. */
const COUNTER = /^(#|no\.?|s\.?\s?no\.?|sl\.?\s?no\.?|sr\.?\s?no\.?|serial|roll(\s?no\.?)?)$/i;

const LEAD_MAX_PX = 72;

interface Plan {
  count: number;
  offsets: number[];
  scroller: HTMLElement;
}

export function TablePins() {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>('.workspace-content');
    if (!root) return;

    let frame = 0;
    let retry = 0;
    let attempts = 0;
    const watched = new WeakSet<Element>();
    const resize = new ResizeObserver(() => schedule());

    function schedule() {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        scan();
      });
    }

    function scan() {
      let waiting = false;
      for (const table of root!.querySelectorAll<HTMLTableElement>('table')) {
        if (!hydrated(table)) {
          waiting = true;
          continue;
        }
        const plan = planFor(table);
        if (!plan) {
          unpin(table);
          continue;
        }
        pin(table, plan);
        if (!watched.has(plan.scroller)) {
          watched.add(plan.scroller);
          resize.observe(plan.scroller);
        }
      }
      window.clearTimeout(retry);
      // A table React never owns (HTML set into a preview) would wait forever;
      // give streaming about ten seconds, then stop asking.
      attempts = waiting ? attempts + 1 : 0;
      if (waiting && attempts <= 25) retry = window.setTimeout(schedule, 400);
    }

    const mutations = new MutationObserver(schedule);
    mutations.observe(root, { childList: true, subtree: true });
    resize.observe(root);
    schedule();

    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(retry);
      mutations.disconnect();
      resize.disconnect();
    };
  }, []);

  return null;
}

/** Whether React has adopted this node yet (it tags the nodes it owns). */
function hydrated(node: Element) {
  return Object.keys(node).some((key) => key.startsWith('__reactFiber$'));
}

function planFor(table: HTMLTableElement): Plan | null {
  if (table.matches(SKIP) || table.closest(SKIP)) return null;

  const scroller = scrollBox(table);
  if (!scroller) return null;
  // Fits, so nothing slides anywhere: leave the table as its screen drew it.
  if (scroller.scrollWidth <= scroller.clientWidth + 1) return null;

  const head = table.tHead;
  if (head && head.rows.length > 1) return null;
  const headRow = head?.rows[0] ?? table.rows[0];
  if (!headRow || headRow.cells.length < 3) return null;
  if ([...headRow.cells].some((cell) => cell.colSpan > 1)) return null;
  if (table.querySelector('td[rowspan]:not([rowspan="1"]), th[rowspan]:not([rowspan="1"])')) return null;

  // A table that pins its own columns knows its layout better than this does.
  if (!table.hasAttribute('data-pin')) {
    const probe = table.tBodies[0]?.rows[0]?.cells[0] ?? headRow.cells[0];
    const style = getComputedStyle(probe);
    if (style.position === 'sticky' && style.left !== 'auto') return null;
  }

  const cells = [...headRow.cells];
  let count = 1;
  while (count < 3 && count < cells.length - 1 && isLead(cells[count - 1])) count += 1;

  const widths = cells.slice(0, count).map((cell) => cell.getBoundingClientRect().width);
  // Never more than half the box: a pinned block that fills the window leaves
  // nothing to scroll into view. Dropping the name to keep only the tick box
  // would pin nothing worth reading, so a table that cannot fit is left alone.
  if (widths.reduce((sum, width) => sum + width, 0) > scroller.clientWidth * 0.5) return null;

  if (stretchedLink(table)) return null;

  const offsets: number[] = [];
  let left = 0;
  for (let index = 0; index < count - 1; index += 1) {
    left += widths[index];
    offsets.push(Math.round(left * 100) / 100);
  }

  return { count, offsets, scroller };
}

/** A tick box, a counter heading, or a column too narrow to be anyone's name. */
function isLead(cell: HTMLTableCellElement) {
  if (cell.querySelector('[role="checkbox"], input[type="checkbox"]')) return true;
  const text = (cell.textContent ?? '').trim();
  if (text === '' || COUNTER.test(text)) return true;
  return cell.getBoundingClientRect().width <= LEAD_MAX_PX;
}

function scrollBox(table: HTMLElement): HTMLElement | null {
  let node = table.parentElement;
  while (node && !node.classList.contains('workspace-content')) {
    const overflow = getComputedStyle(node).overflowX;
    if (overflow === 'auto' || overflow === 'scroll') return node;
    node = node.parentElement;
  }
  return null;
}

/**
 * Whether a row is one big link drawn by a stretched `::before`/`::after`.
 * Pinned cells sit above everything else in the row, so they would cover it.
 */
function stretchedLink(table: HTMLTableElement) {
  const row = table.tBodies[0]?.rows[0];
  if (!row) return false;
  for (const link of row.querySelectorAll('a, button')) {
    if (
      getComputedStyle(link, '::before').position === 'absolute' ||
      getComputedStyle(link, '::after').position === 'absolute'
    ) {
      return true;
    }
  }
  return false;
}

/** The first opaque ground behind the table — what the pinned cells must paint. */
function groundOf(table: HTMLElement) {
  let node: HTMLElement | null = table;
  while (node) {
    const colour = getComputedStyle(node).backgroundColor;
    if (opaque(colour)) return colour;
    node = node.parentElement;
  }
  return '';
}

function opaque(colour: string) {
  if (!colour || colour === 'transparent') return false;
  const rgba = colour.match(/^rgba\((?:[^,]+,){3}\s*([\d.]+)\s*\)$/);
  if (rgba) return Number(rgba[1]) >= 0.999;
  const slash = colour.match(/\/\s*([\d.]+)(%?)\s*\)$/);
  if (slash) return Number(slash[1]) / (slash[2] ? 100 : 1) >= 0.999;
  return true;
}

function sectionColour(section: HTMLElement | null | undefined) {
  if (!section) return '';
  const colour = getComputedStyle(section).backgroundColor;
  return colour === 'rgba(0, 0, 0, 0)' ? '' : colour;
}

function pin(table: HTMLTableElement, plan: Plan) {
  const count = String(plan.count);
  if (table.dataset.pin !== count) table.dataset.pin = count;

  const style = table.style;
  setVar(style, '--pin-1', plan.offsets[0] !== undefined ? `${plan.offsets[0]}px` : '');
  setVar(style, '--pin-2', plan.offsets[1] !== undefined ? `${plan.offsets[1]}px` : '');
  setVar(style, '--pin-ground', groundOf(table));
  setVar(style, '--pin-head', sectionColour(table.tHead));
  setVar(style, '--pin-body', sectionColour(table.tBodies[0]));
  setVar(style, '--pin-foot', sectionColour(table.tFoot));
}

function unpin(table: HTMLTableElement) {
  if (!table.hasAttribute('data-pin')) return;
  delete table.dataset.pin;
  for (const name of ['--pin-1', '--pin-2', '--pin-ground', '--pin-head', '--pin-body', '--pin-foot']) {
    table.style.removeProperty(name);
  }
}

function setVar(style: CSSStyleDeclaration, name: string, value: string) {
  if (!value) {
    style.removeProperty(name);
    return;
  }
  if (style.getPropertyValue(name) !== value) style.setProperty(name, value);
}
