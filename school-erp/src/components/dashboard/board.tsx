import type { ReactNode } from 'react';

import { PackedGrid } from '@/components/dashboard/packed-grid';
import type { WidgetSpan } from '@/lib/dashboard-layout';

/**
 * The personal dashboard's board: the panels the page rendered for this view.
 *
 * The set and its order are the view's (see `boardWidgets`); readers do not
 * rearrange or add to it.
 */
export interface BoardWidget {
  id: string;
  title: string;
  span: WidgetSpan;
  /** A figure tile rather than a panel — see `GridWidget.kpi`. */
  kpi?: boolean;
  /** Rendered on the server. The board never looks inside it. */
  node: ReactNode;
}

export function DashboardBoard({ widgets }: { widgets: BoardWidget[] }) {
  return (
    <PackedGrid
      widgets={widgets.map(({ id, span, kpi, node }) => ({ id, span: span ?? 6, kpi, node }))}
    />
  );
}
