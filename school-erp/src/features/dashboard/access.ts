import { can, type AccessContext } from '@/lib/auth/permissions';
import type { SavedLayout } from '@/lib/dashboard-layout';

import {
  WIDGET_CATALOGUE,
  WIDGET_BY_ID,
  WIDGET_FAMILIES,
  type WidgetDef,
  type WidgetFamily,
  type WidgetSource,
} from './catalogue';

/**
 * Which widgets a reader may have, and what their board costs to draw.
 *
 * ── One gate, asked twice ──────────────────────────────────────────────────
 * `permitted()` is the only place the catalogue meets `can()`, and everything
 * downstream is derived from its answer: the gallery offers what it returns,
 * the loader fires queries for what it returns, and the renderer draws what it
 * returns. A widget cannot be offered without being loadable, and cannot be
 * loaded without being permitted, because all three read the same list.
 *
 * It is still asked a second time at render, in `render.tsx`, against the same
 * context. That is not redundancy for its own sake — the layout cookie is
 * user-editable, so a reader can name any widget id they like in it. The
 * filter here decides what the UI offers; the check there decides what the
 * server will actually draw. Only the second one is a security boundary.
 *
 * ── Why `edit` gates some panels ───────────────────────────────────────────
 * A worklist is an offer to clear it. "Follow-ups waiting" put in front of
 * somebody who may only read Admission is a queue they cannot touch, which
 * reads as a broken link rather than as a restriction — so those widgets
 * declare `action: 'edit'` and simply do not exist for a reader without it.
 * Same reasoning the quick actions have always used.
 */

/* -------------------------------------------------------------------------- */
/* Who may see what                                                            */
/* -------------------------------------------------------------------------- */

/** Every catalogue widget this reader's grants allow, in catalogue order. */
export function permittedWidgets(ctx: AccessContext): WidgetDef[] {
  return WIDGET_CATALOGUE.filter((widget) => can(ctx, widget.page, widget.action ?? 'view'));
}

/** True when this reader may be shown this widget at all. */
export function maySee(ctx: AccessContext, id: string): boolean {
  const widget = WIDGET_BY_ID[id];
  if (!widget) return false;
  return can(ctx, widget.page, widget.action ?? 'view');
}

/**
 * The modules this reader has at least one widget in.
 *
 * The gallery is grouped by these, and a family nobody can draw a single panel
 * from is not rendered as an empty heading — an accordion of twelve module
 * names, nine of them with nothing under them, is a picker that looks broken
 * to exactly the people whose access is narrowest.
 */
export function permittedFamilies(
  ctx: AccessContext,
): { family: WidgetFamily; widgets: WidgetDef[] }[] {
  const allowed = permittedWidgets(ctx);
  return WIDGET_FAMILIES.map((family) => ({
    family,
    widgets: allowed.filter((widget) => widget.family === family.id),
  })).filter((group) => group.widgets.length > 0);
}

/* -------------------------------------------------------------------------- */
/* What the board actually costs                                               */
/* -------------------------------------------------------------------------- */

/**
 * The widgets that will be DRAWN, in the order the reader put them.
 *
 * This is the list the loader is sized against, and it is deliberately the
 * visible set rather than the permitted set. A reader who has switched off
 * every fee panel should not be paying for `fees_dashboard` on every page load,
 * and one who has never opened the gallery should not be paying for all
 * fourteen loaders because the catalogue happens to mention them.
 *
 * ── Ids the cookie names that the code does not have ───────────────────────
 * Dropped, silently and on purpose. The cookie outlives releases: a widget
 * retired two versions ago is still named in the layout of everybody who ever
 * placed it, and the alternative to dropping it is a board that throws.
 */
export interface BoardScope {
  /**
   * The widget ids this view offers at all.
   *
   * Applied BEFORE the grant filter and before the saved order, so a board
   * cannot carry a widget from another tab — which matters because the layout
   * cookies are per-view but the catalogue is shared, and a reader who dragged
   * a fee panel onto Operations would otherwise be charged for the fee RPC on
   * every Operations load for ever.
   */
  inView?: Set<string>;
  /**
   * What a fresh board in this view opens with, by id.
   *
   * Absent means "use the catalogue's own `starter` flag", which is what the
   * General view wants — it is the tab people land on, and its default has to
   * work before anybody has chosen anything.
   */
  starters?: readonly string[];
}

export function boardWidgets(
  ctx: AccessContext,
  saved: SavedLayout,
  scope: BoardScope = {},
): WidgetDef[] {
  const allowed = permittedWidgets(ctx).filter(
    (widget) => !scope.inView || scope.inView.has(widget.id),
  );
  const byId = new Map(allowed.map((widget) => [widget.id, widget]));
  const hidden = new Set(saved.hidden);

  /** The default board for this view, in the order the view named them. */
  const starters = () =>
    scope.starters
      ? scope.starters
          .map((id) => byId.get(id))
          .filter((widget): widget is WidgetDef => widget !== undefined)
      : allowed.filter((widget) => widget.starter);

  // Nothing saved at all — a reader who has never arranged this board gets the
  // starter set, which is the design's opinion rather than an empty page.
  if (saved.order.length === 0) {
    return kpisFirst(starters());
  }

  const placed = saved.order.filter((id) => byId.has(id) && !hidden.has(id));
  const seen = new Set(saved.order);

  /*
   * A widget the code has and the cookie has never seen.
   *
   * Shipping a new starter widget has to put it on existing boards, or the
   * panel is invisible to every reader who has ever touched their arrangement —
   * which, on a board whose whole point is arranging, is all of them. Only
   * starters are appended: a new non-starter widget belongs in the gallery,
   * not on everybody's screen unannounced.
   */
  const fresh = starters().filter((widget) => !seen.has(widget.id));

  return [...placed.map((id) => byId.get(id)!), ...fresh];
}

/**
 * Figure tiles to the front, everything else in catalogue order behind them.
 *
 * ── Why the default order cannot just be the catalogue's ───────────────────
 * The catalogue is grouped by module, which is the right order for the gallery
 * — somebody looking for a fee panel looks under Fees. Laid out as a board it
 * is wrong, because it interleaves widths: a 3-column tile, then a 4-column
 * panel, then an 8-column chart, then another 3-column tile. Twelve columns do
 * not divide that way, so the grid leaves a hole at the end of most rows and
 * stretches each tile to the height of the tallest panel beside it. A KPI
 * stretched to the height of a chart is no longer a KPI.
 *
 * Grouped, the tiles are all `span: 3` and pack four to a row exactly, and the
 * panels behind them are 4s, 6s and 8s that tile far better among themselves.
 *
 * This is only the DEFAULT. The moment a reader drags anything, their own order
 * is what persists — this never re-sorts a board somebody has arranged.
 */
function kpisFirst(widgets: WidgetDef[]): WidgetDef[] {
  return [
    ...widgets.filter((widget) => widget.kpi),
    ...widgets.filter((widget) => !widget.kpi),
  ];
}

/**
 * The loaders a set of widgets needs, de-duplicated.
 *
 * This is the whole economy of the board. Twelve module dashboards' worth of
 * panels are on offer and a typical board carries ten of them, so the page is
 * priced by what is on the screen rather than by what could have been: three
 * or four round trips for most readers, all fired together.
 */
export function sourcesFor(widgets: WidgetDef[]): Set<WidgetSource> {
  const needed = new Set<WidgetSource>();
  for (const widget of widgets) {
    for (const source of widget.source) needed.add(source);
  }
  return needed;
}
