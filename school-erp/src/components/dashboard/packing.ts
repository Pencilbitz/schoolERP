'use client';

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';

/**
 * The answer to the second kind of white space on a dashboard.
 *
 * ── What was left over ─────────────────────────────────────────────────────
 * `grid.ts` names two kinds. HORIZONTAL — a row that does not add up to twelve
 * — is settled before this file runs: `tileSpans` widens the panels in a short
 * row until it reaches twelve, so adding a widget, resizing one or switching
 * one off re-tiles its neighbours into the space.
 *
 * VERTICAL was not settled, only stopped getting worse. Cards used to stretch
 * to the tallest in their row, which padded a short panel out with blank; they
 * do not any more (`items-start`), so a short card is now exactly as tall as
 * its content — and the hole moved rather than closed. The next row still
 * starts below the TALLEST card above it, so a four-line list beside a chart
 * leaves a rectangle of bare page under the list.
 *
 * ── Why this is not the masonry that was removed ───────────────────────────
 * The note in `grid.ts` rejected two CSS answers, and both objections were
 * about ORDER. Plain grid placement never looks backwards, so a card that
 * cannot fit beside a tall neighbour starts a new shelf and strands the columns
 * beside it; `dense` fills the holes with whatever happens to fit, which on the
 * fee counter drew the eighth figure tile in the sixth tile's place. A dashboard
 * whose tiles shuffle is one nobody can arrange.
 *
 * This measures the cards instead of guessing, and it is bound by one rule
 * neither CSS answer can express: NO CARD MAY RISE ABOVE THE CARD BEFORE IT. A
 * card may come to rest level with its predecessor's top edge or below it, never
 * above — so the reader's order still reads down the page and nothing is ever
 * placed where something earlier belongs. What that buys is the case CSS could
 * not do at all: a short card lets the next one come up beside it instead of
 * starting a new shelf.
 *
 * ── And then every card is grown into the hole under it ────────────────────
 * Rising closes the holes a LATER card can fill. It cannot close the ones no
 * card fits — the bare page under a figure tile beside a list, under a gauge
 * beside a chart, and under whichever card ends highest along the bottom of
 * the board. Those were the white space left on screen after packing.
 *
 * So once every card has its seat, each one is stretched DOWN to the first card
 * below it in any of its columns, or to the bottom of the board when nothing is
 * below. That can never overlap anything: a card above in a shared column ends
 * before this one starts, and one below is exactly where this one stops. The
 * panels are flex columns with their footer pushed to the end, so the extra
 * height opens up inside the card's body rather than as a strip of bare page.
 *
 * Packing is still done on each card's NATURAL height. A stretched card
 * measured as it is drawn would report the hole it was stretched into as its
 * own content, and keep it after the hole had gone — so each measurement takes
 * the stretch off, reads the cards, and puts it back before anything is painted.
 *
 * ── How it is expressed ────────────────────────────────────────────────────
 * Every card is given an explicit `grid-column` and `grid-row`, on a grid whose
 * implicit rows are `PACK_UNIT` tall. The row gap is folded into each card's row
 * count rather than left to `row-gap`, because a gap applies between every one
 * of the implicit rows a card spans and there are hundreds of them — so the
 * container's row gap goes to zero while packed, each card carries the gap as a
 * bottom margin inside its own rows, and the column gap is left alone.
 *
 * The rows are `minmax(PACK_UNIT, auto)` rather than a fixed four pixels. A
 * card that grows after it was measured — a chart sizing itself to its data —
 * then pushes the rows it spans taller instead of spilling over the card
 * below, until the observer re-packs it on the next frame.
 *
 * ── When it switches itself off ────────────────────────────────────────────
 *   · arrange mode — the drag library works out where a drop lands by measuring
 *     a uniform grid, and in arrange mode the cards are furniture rather than
 *     reading matter. Arranging shows the true rows; reading shows them packed.
 *   · one column — a phone, where every card is full width and the packing is
 *     the stack the grid already draws.
 *   · a container of zero width — a folded band, an inactive tab. Measuring one
 *     would put every card in column 1, so the last good answer is kept.
 */

/**
 * The height of one implicit grid row.
 *
 * Four pixels, which is the precision a card's top edge is rounded to. One
 * would be exact and would ask the browser to resolve a few thousand grid lines
 * on a long dashboard; eight starts to read as a misalignment between two cards
 * that should be level.
 */
export const PACK_UNIT = 4;

export interface Placement {
  /** 1-based column line the card starts on. */
  column: number;
  /** Columns covered — the width `tileSpans` settled, measured back off the DOM. */
  span: number;
  /** 1-based implicit row line the card starts on. */
  row: number;
  /** Implicit rows covered, gap included, after the card is grown into the hole below it. */
  rows: number;
  /** The row gap in pixels, carried as the card's bottom margin. */
  gap: number;
}

export type Placements = Record<string, Placement>;

/** No `useLayoutEffect` warning on the server, where no effect runs either way. */
const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

function samePlacements(a: Placements | null, b: Placements | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;

  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;

  for (const key of keys) {
    const left = a[key];
    const right = b[key];
    if (!right) return false;
    if (
      left.column !== right.column ||
      left.span !== right.span ||
      left.row !== right.row ||
      left.rows !== right.rows ||
      left.gap !== right.gap
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Are these grid tracks all the same width?
 *
 * Both grids are `repeat(N, minmax(0, 1fr))` at every breakpoint, so a clean
 * read is always uniform. An uneven one means the browser is reporting tracks
 * this hook put there — see the note at the top of `measure`.
 */
function uniformTracks(tracks: number[]): boolean {
  if (tracks.length === 0 || !tracks.every(Number.isFinite)) return false;
  return Math.max(...tracks) - Math.min(...tracks) <= 1;
}

/**
 * How far apart, in rows, two seats may be and still count as level.
 *
 * Forty pixels: past a line or two of text, so a tile that wraps its title
 * does not reshuffle the board, and well short of a real hole — the short card
 * beside a tall chart that rising exists for is hundreds of pixels, not tens.
 */
const SNAP = 40 / PACK_UNIT;

/** One card as the packer sees it: its width in columns and its height in rows. */
interface PackItem {
  id: string;
  span: number;
  /** Implicit rows at the card's natural height, gap included. */
  rows: number;
}

/**
 * The three ways `settle` tries to seat a board.
 *
 *   · `rows`    — the grid's own flow: cards in rows of twelve, every card in a
 *                 row stretched to the tallest. Never a hole, but a short card
 *                 beside a tall one carries the difference as blank.
 *   · `columns` — each card keeps the columns its row gave it and rises into
 *                 whatever is free above it. Rows still add up to twelve, so a
 *                 card can never be stranded beside a column nothing reaches.
 *   · `free`    — each card takes the lowest seat anywhere across the grid. It
 *                 closes the most, and on a board mixing halves and thirds it
 *                 can also misalign the columns badly enough to open holes a
 *                 thousand pixels tall: a half-width card took the lowest seat
 *                 two columns from the edge and nothing after it ever fitted
 *                 into those two.
 *
 * None of them wins everywhere, which is why all three are scored.
 */
type Strategy = 'rows' | 'columns' | 'free';
const STRATEGIES: readonly Strategy[] = ['rows', 'columns', 'free'];

/**
 * The column each card starts on when the grid flows them in rows.
 *
 * What CSS auto-placement does with no `dense`: a cursor moving left to right,
 * and a card that does not fit in what is left of the row starting the next.
 */
function rowColumns(items: readonly PackItem[], columns: number): number[] {
  let cursor = 0;
  return items.map((item) => {
    const span = Math.min(columns, item.span);
    if (cursor + span > columns) cursor = 0;
    const at = cursor;
    cursor = (cursor + span) % columns;
    return at;
  });
}

/**
 * Seats every card, in the reader's order, by one strategy.
 *
 * `heights` overrides an item's row count — `settle` uses it to make a card
 * taller than its content when that closes a hole nothing else can.
 */
function place(
  items: readonly PackItem[],
  heights: ReadonlyMap<string, number>,
  columns: number,
  gap: number,
  strategy: Strategy,
): Placements {
  const fixed = strategy === 'free' ? null : rowColumns(items, columns);
  /** The bottom edge each column has reached, in units. */
  const tops = new Array<number>(columns).fill(0);
  /**
   * The top edge of the card before this one.
   *
   * This is the whole difference between this packer and `grid-auto-flow:
   * dense`. A card may come to rest level with its predecessor or below it,
   * never above — so a reader's seventh panel can fill the hole beside
   * their sixth, and can never turn up where their third belongs.
   */
  let floor = 0;
  const next: Placements = {};

  for (const [index, item] of items.entries()) {
    const span = Math.min(columns, item.span);
    const rows = heights.get(item.id) ?? item.rows;

    if (fixed) {
      const at = fixed[index];
      // A new row in `rows` starts below everything placed so far.
      if (strategy === 'rows' && at === 0) floor = Math.max(floor, ...tops);
      let top = floor;
      if (strategy === 'columns') {
        for (let i = at; i < at + span; i++) top = Math.max(top, tops[i]);
      }
      next[item.id] = { column: at + 1, span, row: top + 1, rows, gap };
      for (let i = at; i < at + span; i++) tops[i] = top + rows;
      floor = top;
      continue;
    }

    const seats: number[] = [];
    for (let x = 0; x + span <= columns; x++) {
      let candidate = floor;
      for (let i = x; i < x + span; i++) candidate = Math.max(candidate, tops[i]);
      seats.push(candidate);
    }
    /*
     * The leftmost seat that is level with the lowest, give or take `SNAP`.
     *
     * Left first so a row still fills left to right the way it would have
     * without any of this. And "level" within a few rows, not to the pixel: a
     * figure tile 14px taller than its neighbours made the seat under them
     * 12px higher than the one under it, which sent an eight-column chart three
     * columns right and knocked every card after it out of line. Taking the
     * seat a few pixels lower costs nothing — the cards above it are grown
     * down to meet it.
     */
    const lowest = seats.length ? Math.min(...seats) : floor;
    let at = seats.findIndex((candidate) => candidate <= lowest + SNAP);
    if (at < 0) at = 0;
    const top = seats[at] ?? floor;

    next[item.id] = { column: at + 1, span, row: top + 1, rows, gap };
    for (let i = at; i < at + span; i++) tops[i] = top + rows;
    floor = top;
  }

  return next;
}

interface Seat {
  id: string;
  placement: Placement;
  top: number;
  bottom: number;
  from: number;
  to: number;
}

function seatsOf(placements: Placements): Seat[] {
  return Object.entries(placements).map(([id, placement]) => ({
    id,
    placement,
    top: placement.row - 1,
    bottom: placement.row - 1 + placement.rows,
    from: placement.column - 1,
    to: placement.column - 1 + placement.span,
  }));
}

/**
 * Grows every placed card down into the empty rows beneath it.
 *
 * A card stops at the first card below it in ANY of the columns it covers, or
 * at the bottom of the board when nothing is below, so the board's columns all
 * end level. Every card's limit is worked out against the seats as packed, not
 * as grown, and that is enough to rule out an overlap: for two cards sharing a
 * column, one is above the other, and the upper one's limit is at or above the
 * lower one's top.
 *
 * Mutates `placements` in place.
 */
function grow(placements: Placements) {
  const seats = seatsOf(placements);
  if (seats.length === 0) return;

  const floor = Math.max(...seats.map((seat) => seat.bottom));

  for (const seat of seats) {
    let limit = floor;
    for (const other of seats) {
      if (other === seat || other.top < seat.bottom) continue;
      if (other.from >= seat.to || other.to <= seat.from) continue;
      limit = Math.min(limit, other.top);
    }
    seat.placement.rows = limit - seat.top;
  }
}

/**
 * The bare page left on a grown board, and which cards could close it.
 *
 * Growing leaves one kind of hole: the step under a WIDE card when something
 * sits directly beneath part of it. "What the figures say" across eight
 * columns, "Needs attention" under its first six, and the calendar starting
 * lower in the last six — the two columns between are bare, and the wide card
 * cannot grow into them without growing into "Needs attention" as well.
 *
 * `area` is every empty cell, column by column, between the top of the board
 * and its floor. `raise` names, for each hole, the card directly above it and
 * the height that would carry it down to the hole's lower edge.
 */
function holes(placements: Placements, columns: number) {
  const seats = seatsOf(placements);
  const floor = seats.length ? Math.max(...seats.map((seat) => seat.bottom)) : 0;
  const raise = new Map<string, number>();
  let area = 0;

  const close = (above: Seat | null, to: number) => {
    if (!above) return;
    raise.set(above.id, Math.max(raise.get(above.id) ?? 0, to - above.top));
  };

  for (let x = 0; x < columns; x++) {
    const stack = seats
      .filter((seat) => seat.from <= x && x < seat.to)
      .sort((a, b) => a.top - b.top);

    let reached = 0;
    let above: Seat | null = null;
    for (const seat of stack) {
      if (seat.top > reached) {
        area += seat.top - reached;
        close(above, seat.top);
      }
      reached = Math.max(reached, seat.bottom);
      above = seat;
    }
    if (floor > reached) {
      area += floor - reached;
      close(above, floor);
    }
  }

  return { area, raise };
}

/**
 * How many times `settle` may re-pack. Each round only ever makes a card
 * taller, and a dashboard's holes close in one or two; the cap is for the
 * board that never quite settles, which then gets its best attempt.
 */
const SETTLE_ROUNDS = 8;

/**
 * What one empty cell OUTSIDE a card costs, against one inside a stretched card.
 *
 * Every attempt has the same content, so the board's height is its total blank
 * — and minimising height alone would happily leave a hole to save a few rows.
 * A hole is bare page that reads as a panel that failed to load; blank inside a
 * card reads as a roomy card. So a hole is charged extra: closing one is worth
 * making the board a little taller, and never worth making it a lot taller.
 *
 * Without the charge being bounded like this the students dashboard re-packed
 * itself into an 11,000px page: each round's taller card shoved the next ones
 * down, opened a new hole, and the "fewest holes" round won at any height. At
 * four, the same board kept three 8–24px slivers to save 40px of height; at
 * eight it closes them for nothing, and still refuses the runaway rounds.
 */
const HOLE_WEIGHT = 8;

/**
 * Packs the board, grows the cards, and closes what growing could not.
 *
 * A hole that survives growing sits under a card blocked by a neighbour in its
 * other columns. That card is made taller — down to the hole's lower edge —
 * and the board is packed again, so whatever was blocking it is seated under
 * its new bottom instead. Repeat until nothing is bare, keeping whichever
 * attempt scores best — the board's height, with holes charged extra (see
 * `HOLE_WEIGHT`) — so a round that closes a hole by making the whole board
 * much taller loses to the one before it.
 *
 * Only cards are ever lengthened. Nothing moves above the card before it and
 * no width changes, so the reader's order and widths are what they were.
 */
function settle(items: readonly PackItem[], columns: number, gap: number): Placements {
  let best: Placements | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  // In order of preference: on a tie the plainer layout is kept.
  for (const strategy of STRATEGIES) {
    const attempt = settleBy(items, columns, gap, strategy);
    if (attempt.score < bestScore) {
      best = attempt.placements;
      bestScore = attempt.score;
    }
  }

  return best ?? {};
}

function settleBy(
  items: readonly PackItem[],
  columns: number,
  gap: number,
  strategy: Strategy,
): { placements: Placements; score: number } {
  const heights = new Map(items.map((item) => [item.id, item.rows]));

  let best: Placements | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (let round = 0; round < SETTLE_ROUNDS; round++) {
    const attempt = place(items, heights, columns, gap, strategy);
    grow(attempt);

    const { area, raise } = holes(attempt, columns);
    const floor = Math.max(...seatsOf(attempt).map((seat) => seat.bottom));
    // Ties keep the EARLIER round: it lengthened fewer cards for the same result.
    const score = floor * columns + (HOLE_WEIGHT - 1) * area;
    if (score < bestScore) {
      best = attempt;
      bestScore = score;
    }
    if (area === 0) break;

    let changed = false;
    for (const [id, rows] of raise) {
      if (rows > (heights.get(id) ?? 0)) {
        heights.set(id, rows);
        changed = true;
      }
    }
    if (!changed) break;
  }

  return { placements: best ?? {}, score: bestScore };
}

/**
 * Packs the cards of one dashboard grid, and keeps packing them.
 *
 * `host` is the grid element, and the caller owns the ref: a hook that handed
 * one back would have it read during render, at the `ref={}` that uses it.
 *
 * `ids` is the reader's order, and the only thing this hook is told. Every
 * measurement comes off the DOM through the `data-pack-id` on each grid item,
 * so a panel that rendered nothing takes no part and the hook never has to know
 * what is inside one. Pass a memoised array — it is an effect dependency.
 */
export function usePackedGrid(
  host: RefObject<HTMLDivElement | null>,
  ids: readonly string[],
  enabled: boolean,
) {
  const [placements, setPlacements] = useState<Placements | null>(null);
  /** Whether this hook's placements are currently on the cards. */
  const placed = useRef(false);

  /*
   * One effect, and a layout effect.
   *
   * The first measurement has to happen before the paint, or every navigation
   * draws the dashboard in rows and then re-draws it packed — a few hundred
   * pixels of movement on a page the reader is already looking at. Everything
   * after that is driven by the observers set up here.
   */
  useIsomorphicLayoutEffect(() => {
    const element = host.current;
    if (!element) return;

    if (!enabled) {
      placed.current = false;
      setPlacements((previous) => (previous === null ? previous : null));
      return;
    }

    let frame: number | null = null;
    const schedule = () => {
      if (frame !== null) return;
      frame = window.requestAnimationFrame(() => {
        frame = null;
        measure();
      });
    };

    const unpack = () => {
      placed.current = false;
      setPlacements((previous) => (previous === null ? previous : null));
    };

    const measure = () => {
      // A folded band or an inactive tab. Measuring would pack everything into
      // one column, so the last good answer is kept until it is on screen.
      const width = element.clientWidth;
      if (width === 0) return;

      const style = getComputedStyle(element);
      const gap = Number.parseFloat(style.columnGap) || 0;
      const tracks = style.gridTemplateColumns.split(' ').filter(Boolean).map(Number.parseFloat);

      /*
       * The one read this hook cannot trust while its own answer is applied.
       *
       * A card placed in column 9 of a grid that has dropped to `grid-cols-1`
       * — which is what crossing `sm` downwards does — makes the browser
       * create the columns it was promised, and it then reports those IMPLICIT
       * tracks in `grid-template-columns` alongside the one real one. Measured
       * against that, a phone was told it had twelve columns and the cards were
       * dealt across a grid that does not exist.
       *
       * Both grids are `repeat(N, minmax(0, 1fr))` at every breakpoint, so a
       * clean read is uniform and a polluted one is not. The placements come
       * off, and the measurement that follows is taken on the real grid.
       */
      if (placed.current && !uniformTracks(tracks)) {
        unpack();
        schedule();
        return;
      }

      const columns = tracks.length;

      // A phone: one column, so the packing IS the stack already on screen.
      if (columns < 2) {
        unpack();
        return;
      }

      const columnWidth = (width - gap * (columns - 1)) / columns;
      if (columnWidth <= 0) return;

      /*
       * Taken in the READER's order rather than the DOM's.
       *
       * They are the same order today. The rule below is stated in terms of the
       * reader's — no card may rise above the card BEFORE IT — so it is read
       * off the list the reader arranged rather than off whatever order the
       * elements happen to be in.
       */
      const elements = new Map<string, HTMLElement>();
      for (const card of element.querySelectorAll<HTMLElement>(':scope > [data-pack-id]')) {
        const id = card.dataset.packId;
        if (id) elements.set(id, card);
      }

      const cards: { id: string; element: HTMLElement }[] = [];
      for (const id of ids) {
        const card = elements.get(id);
        if (card) cards.push({ id, element: card });
      }

      if (cards.length === 0) {
        unpack();
        return;
      }

      /*
       * Every card at its NATURAL height, read in one pass.
       *
       * A packed card is stretched to fill its rows, and read like that it
       * would report the hole it was grown into as content of its own — and
       * hold on to it after the hole had gone. So the stretch comes off for the
       * reads and goes straight back. All of it happens inside this one task,
       * so nothing is painted in between and nobody sees it happen.
       *
       * Every read is taken before any write, so the browser lays the grid out
       * twice for the whole measurement rather than once per card.
       */
      const stretch = element.style.alignItems;
      element.style.alignItems = 'start';
      const boxes = cards.map((card) => card.element.getBoundingClientRect());
      element.style.alignItems = stretch;

      const items: PackItem[] = cards.map((card, index) => {
        const box = boxes[index];
        return {
          id: card.id,
          /*
           * The width the card is ALREADY drawn at, read back as a column count.
           *
           * Derived rather than passed in because the width in force is whatever
           * the current breakpoint made of `SPAN_CLASS` — and this file has no
           * business holding a second copy of that table. It also means the
           * placement can only ever move a card, never resize one.
           */
          span: Math.min(columns, Math.max(1, Math.round((box.width + gap) / (columnWidth + gap)))),
          rows: Math.max(1, Math.ceil((box.height + gap) / PACK_UNIT)),
        };
      });

      const next = settle(items, columns, gap);

      placed.current = true;
      setPlacements((previous) => (samePlacements(previous, next) ? previous : next));
    };

    measure();

    if (typeof ResizeObserver === 'undefined') return;

    /*
     * The container and every card.
     *
     * The container catches a window resize and a breakpoint crossing. The
     * cards catch everything that changes a height after the first paint, and
     * on these pages that is most of them: the KPI row animates in, a chart
     * sizes itself to its data, a web font lands and a two-line title becomes
     * three. A packing measured once would be wrong by the time it was read.
     *
     * This settles rather than loops. Applying a placement changes a card's
     * POSITION and not its height, so the container's own height change is
     * re-measured to the identical answer — which `samePlacements` drops
     * without a render.
     */
    const observer = new ResizeObserver(schedule);
    observer.observe(element);
    for (const card of element.querySelectorAll(':scope > [data-pack-id]')) {
      observer.observe(card);
    }

    return () => {
      observer.disconnect();
      if (frame !== null) window.cancelAnimationFrame(frame);
    };
  }, [enabled, host, ids]);

  /**
   * The row gap is folded into each card's row count, so the grid's own row gap
   * has to go — it would otherwise be added between every one of the implicit
   * rows a card spans.
   *
   * `stretch` is what fills each card's grown rows; `measure` takes it off for
   * the moment it reads the cards' natural heights. It is set here rather than
   * as a class because `measure` swaps it on the element's own style.
   */
  const containerStyle: CSSProperties | undefined = placements
    ? { rowGap: 0, gridAutoRows: `minmax(${PACK_UNIT}px, auto)`, alignItems: 'stretch' }
    : undefined;

  return { placements, containerStyle };
}

/**
 * The explicit placement of one card, as a style.
 *
 * The bottom margin is the row gap, inside the card's own rows: the card is
 * stretched to fill them, and without it two cards stacked in a column would
 * meet with no gap between them.
 */
export function placementStyle(placement: Placement | undefined): CSSProperties | undefined {
  if (!placement) return undefined;
  return {
    gridColumn: `${placement.column} / span ${placement.span}`,
    gridRow: `${placement.row} / span ${placement.rows}`,
    marginBottom: placement.gap,
  };
}

/**
 * The classes that let a card's panel fill the card.
 *
 * The card is a grid item, stretched to its grown rows. Its inner wrapper is
 * the full height of it, and is a column whose child takes all of it — so a
 * `GlassPanel` grows its body and keeps its footer link on the bottom edge, and
 * a `MetricTile` (`h-full` all the way down) keeps its figure on top and its
 * hint on the floor. Unpacked, the card is as tall as its content and this
 * changes nothing.
 */
export const FILL_CLASS = 'flex h-full flex-col *:flex-1';
