import type { ReactNode } from 'react';

import { PackedGrid } from '@/components/dashboard/packed-grid';
import type { WidgetSpan } from '@/lib/dashboard-layout';

/**
 * A module dashboard's panels, in the order the page lists them.
 *
 * The layout is the page's: readers do not rearrange, resize or switch panels
 * off. A server component on purpose — a panel marked `defaultHidden` is
 * dropped here, before the client boundary, so it is neither rendered nor sent
 * to the browser.
 */
export interface ArrangeableWidget {
  /** Stable id: the grid's key and the packer's handle on the card. */
  id: string;
  title: string;
  span: WidgetSpan;
  node: ReactNode;
  /** Listed by the page but not drawn. */
  defaultHidden?: boolean;
}

export function ArrangeableDashboard({ widgets }: { widgets: ArrangeableWidget[] }) {
  return (
    <PackedGrid
      widgets={widgets
        .filter((widget) => !widget.defaultHidden)
        .map(({ id, span, node }) => ({ id, span: span ?? 6, node }))}
    />
  );
}
