/**
 * A dashboard the person reading it can rearrange.
 *
 * Shapes and encoding only, and no `next/headers` — the grid that renders the
 * arrangement is a client component and imports the widths and labels from
 * here, so one server-only import in this file breaks the whole page. Reading
 * the cookie lives in `features/dashboard/layout.ts` for that reason.
 *
 * Held in a cookie rather than local storage for the same reason the sidebar's
 * width is (see `getSidebarCollapsed`): these pages are server-rendered, so a
 * preference the server cannot read renders the default order first and then
 * jumps once the browser catches up — on every navigation, not just the first.
 * A cookie is on the request, so the first paint is already right.
 *
 * Not a table, either. This is a view preference, not a record: it is worth
 * nothing to anyone but the person who set it, it costs a round trip to read on
 * a page that already makes several, and a school switching browsers losing its
 * widget order is a shrug rather than a support ticket.
 */

export const DASHBOARD_LAYOUT_COOKIE_PREFIX = 'erp_dash_';

/** Columns out of twelve. The five widths the grid actually offers. */
export type WidgetSpan = 3 | 4 | 6 | 8 | 12;

export const WIDGET_SPANS: readonly WidgetSpan[] = [3, 4, 6, 8, 12];

export const SPAN_LABELS: Record<WidgetSpan, string> = {
  3: 'Quarter',
  4: 'Third',
  6: 'Half',
  8: 'Two thirds',
  12: 'Full width',
};

export interface SavedLayout {
  /** Widget ids, in the order the reader put them. May be partial. */
  order: string[];
  /** Widget ids the reader has switched off. */
  hidden: string[];
  /** Width overrides, keyed by widget id. Absent means "as designed". */
  spans: Record<string, WidgetSpan>;
}

export const EMPTY_LAYOUT: SavedLayout = { order: [], hidden: [], spans: {} };

/**
 * The wire form: `id`, `!id` for hidden, `id.6` for a resized one, tilde
 * separated. Compact because a cookie rides on every request to every route —
 * JSON of the same layout is roughly four times the bytes for no gain, since
 * nothing but this module ever reads it.
 */
export function serialiseLayout(layout: SavedLayout): string {
  const hidden = new Set(layout.hidden);
  return layout.order
    .map((id) => {
      const span = layout.spans[id];
      return `${hidden.has(id) ? '!' : ''}${id}${span ? `.${span}` : ''}`;
    })
    .join('~');
}

export function parseLayout(raw: string | undefined | null): SavedLayout {
  if (!raw) return EMPTY_LAYOUT;

  const order: string[] = [];
  const hidden: string[] = [];
  const spans: Record<string, WidgetSpan> = {};

  for (const token of raw.split('~')) {
    if (!token) continue;
    const isHidden = token.startsWith('!');
    const body = isHidden ? token.slice(1) : token;
    const [id, rawSpan] = body.split('.');

    // A malformed or duplicated token is dropped rather than repaired: the
    // cookie is user-editable, and a widget rendered twice is worse than one
    // rendered in the wrong place.
    if (!id || order.includes(id)) continue;

    order.push(id);
    if (isHidden) hidden.push(id);

    const span = Number(rawSpan);
    if (WIDGET_SPANS.includes(span as WidgetSpan)) spans[id] = span as WidgetSpan;
  }

  return { order, hidden, spans };
}

/**
 * Widen panels so every row of the twelve-column grid reaches twelve.
 *
 * ── Why this exists at all ────────────────────────────────────────────────
 * Every module dashboard writes its spans to tile by hand, and says so in a
 * comment above its widget list: a row that does not add up to twelve leaves
 * the remainder as bare page, and a half-empty row reads as a panel that
 * failed to load rather than as a design.
 *
 * Two dashboards cannot be written that way. The home dashboard's panels are
 * behind a permission (`showFees`) or a has-any-data-at-all check
 * (`fleet !== null`), and the personal board's are whatever one reader's
 * grants allow, minus the ones that drew nothing today. Which row a panel
 * lands in is not knowable where the spans are written, so for those two the
 * rows are computed here instead of chosen.
 *
 * ── How a short row is filled ─────────────────────────────────────────────
 * Every combination of the widths the grid offers is tried against the row,
 * and the one that adds to twelve with the NARROWEST widest panel wins — so
 * two thirds left over from a row of three come out as halves rather than as
 * a third beside a two-thirds. Ties go to the arrangement that moves fewest
 * panels. No panel is ever narrowed, and none grows past its `maxSpan`, which
 * is how a figure tile avoids being stretched to half a screen and how a width
 * the reader chose by hand is left exactly as they set it.
 *
 * A row no combination can settle is left short: a span with no class behind
 * it renders full width, which is worse than the gap it was closing.
 */
export function tileSpans<T extends { span: WidgetSpan; maxSpan?: WidgetSpan }>(
  widgets: readonly T[],
): T[] {
  const out = widgets.map((widget) => ({ ...widget }));

  const fill = (from: number, to: number) => {
    const row = out.slice(from, to + 1);
    const choices = row.map((widget) =>
      WIDGET_SPANS.filter((span) => span >= widget.span && span <= (widget.maxSpan ?? 12)),
    );

    let best: WidgetSpan[] | null = null;
    let bestKey = [Infinity, Infinity];
    const walk = (at: number, sum: number, taken: WidgetSpan[]) => {
      if (sum > 12) return;
      if (at === row.length) {
        if (sum !== 12) return;
        const key = [Math.max(...taken), taken.filter((span, i) => span !== row[i].span).length];
        if (key[0] < bestKey[0] || (key[0] === bestKey[0] && key[1] < bestKey[1])) {
          best = [...taken];
          bestKey = key;
        }
        return;
      }
      for (const span of choices[at]) walk(at + 1, sum + span, [...taken, span]);
    };
    walk(0, 0, []);

    if (best) for (let i = from; i <= to; i++) out[i].span = best[i - from];
  };

  let start = 0;
  let used = 0;
  for (let i = 0; i < out.length; i++) {
    if (used + out[i].span > 12) {
      fill(start, i - 1);
      start = i;
      used = 0;
    }
    used += out[i].span;
    if (used === 12) {
      start = i + 1;
      used = 0;
    }
  }
  if (used > 0) fill(start, out.length - 1);

  return out;
}
