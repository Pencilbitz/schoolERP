/**
 * Dashboard grid widths, and the row-closing rule both dashboard grids share.
 *
 * Shapes only, and no `next/headers`: the grid that renders a dashboard is a
 * client component and imports from here.
 */

/** Columns out of twelve. The five widths the grid actually offers. */
export type WidgetSpan = 3 | 4 | 6 | 8 | 12;

const WIDGET_SPANS: readonly WidgetSpan[] = [3, 4, 6, 8, 12];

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
 * is how a figure tile avoids being stretched to half a screen.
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
