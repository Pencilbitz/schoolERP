import { can, type AccessContext } from '@/lib/auth/permissions';

import {
  WIDGET_CATALOGUE,
  WIDGET_BY_ID,
  type WidgetDef,
  type WidgetSource,
} from './catalogue';

/**
 * Which widgets a reader may have, and what their board costs to draw.
 *
 * ── One gate, asked twice ──────────────────────────────────────────────────
 * `permitted()` is the only place the catalogue meets `can()`, and everything
 * downstream is derived from its answer: the loader fires queries for what it
 * returns, and the renderer draws what it returns. A widget cannot be loaded
 * without being permitted, because both read the same list.
 *
 * It is still asked a second time at render, in `render.tsx`, against the same
 * context. The filter here decides what the board carries; the check there
 * decides what the server will actually draw, and is the security boundary.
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

/* -------------------------------------------------------------------------- */
/* What the board actually costs                                               */
/* -------------------------------------------------------------------------- */

/**
 * The widgets that will be DRAWN: the view's default set, narrowed to what the
 * reader's grants allow, figure tiles first.
 *
 * This is the list the loader is sized against, so the page is priced by what
 * is on the screen rather than by everything the catalogue could offer.
 *
 * Boards are not arrangeable: every reader of a view sees its default set. A
 * layout cookie left over from when they were is ignored.
 */
export interface BoardScope {
  /** The widget ids this view offers at all. Applied before the grant filter. */
  inView?: Set<string>;
  /**
   * What the board in this view shows, by id. Absent means "use the
   * catalogue's own `starter` flag", which is what the General view wants.
   */
  starters?: readonly string[];
}

export function boardWidgets(ctx: AccessContext, scope: BoardScope = {}): WidgetDef[] {
  const allowed = permittedWidgets(ctx).filter(
    (widget) => !scope.inView || scope.inView.has(widget.id),
  );
  const byId = new Map(allowed.map((widget) => [widget.id, widget]));

  const starters = scope.starters
    ? scope.starters
        .map((id) => byId.get(id))
        .filter((widget): widget is WidgetDef => widget !== undefined)
    : allowed.filter((widget) => widget.starter);

  return kpisFirst(starters);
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
