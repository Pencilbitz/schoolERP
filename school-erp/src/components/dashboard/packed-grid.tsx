'use client';

import { useMemo, useRef, type ReactNode } from 'react';

import { SPAN_CLASS, widenTo } from '@/components/dashboard/grid';
import {
  FILL_CLASS,
  placementStyle,
  usePackedGrid,
  type Placement,
} from '@/components/dashboard/packing';
import { tileSpans, type WidgetSpan } from '@/lib/dashboard-layout';
import { cn } from '@/lib/utils';

/**
 * Dashboard panels on the twelve-column grid, in the order given.
 *
 * The one client boundary every dashboard has, and only for measurement: the
 * panels arrive as server-rendered nodes and this never looks inside them.
 * Both `ArrangeableDashboard` (module dashboards) and `DashboardBoard` (the
 * personal board) render through here.
 */
export interface GridWidget {
  id: string;
  span: WidgetSpan;
  /**
   * A figure tile rather than a panel: it may be widened to close a short row
   * only as far as a half, where a panel may go to the full twelve.
   */
  kpi?: boolean;
  node: ReactNode;
}

export function PackedGrid({ widgets }: { widgets: GridWidget[] }) {
  const ids = useMemo(() => widgets.map((widget) => widget.id), [widgets]);

  /**
   * The widths, widened so no row of the grid ends short.
   *
   * A dashboard writes its spans to tile a row at a time, but a permission can
   * remove a panel, or a panel can draw nothing today, and the row it was in
   * then adds up to eight. So the widths asked for are a floor: `tileSpans`
   * widens panels until each row reaches twelve and never narrows one, and
   * `widenTo` stops a figure tile being stretched across the screen.
   */
  const tiled = useMemo(() => {
    const row = widgets.map((widget) => ({
      id: widget.id,
      span: widget.span,
      maxSpan: widget.kpi ? (6 as WidgetSpan) : widenTo(widget.span),
    }));
    return new Map(tileSpans(row).map((item) => [item.id, item.span]));
  }, [widgets]);

  /** Closes the hole a short card leaves under itself — see `packing.ts`. */
  const grid = useRef<HTMLDivElement>(null);
  const pack = usePackedGrid(grid, ids, true);

  return (
    <div
      ref={grid}
      style={pack.containerStyle}
      className="grid grid-cols-1 items-stretch gap-4 sm:grid-cols-12"
    >
      {widgets.map((widget) => (
        <Cell
          key={widget.id}
          id={widget.id}
          span={tiled.get(widget.id) ?? widget.span}
          placement={pack.placements?.[widget.id]}
        >
          {widget.node}
        </Cell>
      ))}
    </div>
  );
}

function Cell({
  id,
  span,
  placement,
  children,
}: {
  id: string;
  span: WidgetSpan;
  /** Where the packer put it. Absent means the grid's own row flow. */
  placement?: Placement;
  children: ReactNode;
}) {
  return (
    <div
      data-pack-id={id}
      // The placement's column span is the one `SPAN_CLASS` below already
      // resolved, so it changes where the card sits and never how wide it is.
      style={placementStyle(placement)}
      className={cn('relative min-w-0', SPAN_CLASS[span])}
    >
      <div className={FILL_CLASS}>{children}</div>
    </div>
  );
}
