'use client';

import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useMemo, useRef, useState, type ReactNode } from 'react';

import { SPAN_CLASS, widenTo } from '@/components/dashboard/grid';
import {
  FILL_CLASS,
  placementStyle,
  usePackedGrid,
  type Placement,
} from '@/components/dashboard/packing';
import { Check, GripVertical, LayoutGrid, Maximize2, Plus, RotateCcw, X } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { saveDashboardLayout } from '@/features/dashboard/layout-actions';
import { useTransition } from '@/hooks/use-transition';
import {
  SPAN_LABELS,
  WIDGET_SPANS,
  tileSpans,
  type SavedLayout,
  type WidgetSpan,
} from '@/lib/dashboard-layout';
import { cn } from '@/lib/utils';

/**
 * A dashboard whose reader decides what is on it and where.
 *
 * Two people open the same admission dashboard for different reasons. The head
 * of admissions wants conversion and seat pressure at the top; the clerk
 * working the phone wants overdue follow-ups and nothing else above the fold.
 * A single fixed arrangement can serve one of them well, and the usual fix —
 * arguing about which — produces a page that serves neither.
 *
 * The panels themselves stay server components. They arrive here as rendered
 * nodes and this file never looks inside them, so making the page rearrangeable
 * costs one client boundary around the grid rather than pulling every chart,
 * every query result and every currency format across it.
 */

export interface ArrangeableWidget {
  /** Stable across releases — it is what the saved layout stores. */
  id: string;
  /** Shown in the arrange strip and the hidden-widget list, not on the card. */
  title: string;
  span: WidgetSpan;
  node: ReactNode;
  /** Off by default; a reader who wants it turns it on. */
  defaultHidden?: boolean;
}

/**
 * The saved order, reconciled with the widgets this release actually has.
 *
 * Ids the code no longer defines are dropped and widgets the cookie has never
 * seen are appended where the code put them, so shipping a new panel adds it to
 * everybody's dashboard instead of being silently invisible to every reader who
 * has ever touched the arrangement.
 */
function resolveOrder(widgets: ArrangeableWidget[], saved: SavedLayout): string[] {
  const known = new Set(widgets.map((widget) => widget.id));
  const kept = saved.order.filter((id) => known.has(id));
  const seen = new Set(kept);
  return [...kept, ...widgets.filter((widget) => !seen.has(widget.id)).map((widget) => widget.id)];
}

function resolveHidden(widgets: ArrangeableWidget[], saved: SavedLayout): Set<string> {
  const placed = new Set(saved.order);
  const hidden = new Set(saved.hidden);
  // A widget the reader has never been offered keeps the default the code gave
  // it; one they have seen keeps whatever they decided.
  for (const widget of widgets) {
    if (widget.defaultHidden && !placed.has(widget.id)) hidden.add(widget.id);
  }
  return hidden;
}

export function ArrangeableDashboard({
  storageKey,
  widgets,
  saved,
}: {
  storageKey: string;
  widgets: ArrangeableWidget[];
  saved: SavedLayout;
}) {
  const [order, setOrder] = useState(() => resolveOrder(widgets, saved));
  const [hidden, setHidden] = useState(() => resolveHidden(widgets, saved));
  const [spans, setSpans] = useState<Record<string, WidgetSpan>>(() => saved.spans);
  const [arranging, setArranging] = useState(false);
  const [, startSaving] = useTransition();

  const byId = useMemo(() => new Map(widgets.map((widget) => [widget.id, widget])), [widgets]);

  const visible = useMemo(
    () => order.filter((id) => !hidden.has(id) && byId.has(id)),
    [order, hidden, byId],
  );

  /**
   * The widths, widened so no row of the grid ends short.
   *
   * ── Why the written spans are not the last word ───────────────────────────
   * Every module dashboard writes its spans to tile by hand, a row at a time,
   * and a comment above its widget list says so. That holds for exactly as long
   * as the reader leaves the page alone: the moment one panel is switched off —
   * or a permission removes it, or it drew nothing today — the row it was in
   * adds up to eight, and the remaining third of the screen is bare page that
   * reads as a panel which failed to load.
   *
   * So the widths a dashboard asks for are a floor rather than a figure.
   * `tileSpans` widens panels until each row reaches twelve and never narrows
   * one; `widenTo` is what stops a figure tile being stretched across the
   * screen, and what leaves a width the reader chose exactly where they put it.
   */
  const tiled = useMemo(() => {
    const row = visible.map((id) => {
      const widget = byId.get(id)!;
      const designed = widget.span ?? 6;
      return {
        id,
        span: spans[id] ?? designed,
        maxSpan: widenTo(designed, spans[id]),
      };
    });
    return new Map(tileSpans(row).map((item) => [item.id, item.span]));
  }, [visible, byId, spans]);

  const spanOf = (id: string) => tiled.get(id) ?? spans[id] ?? byId.get(id)?.span ?? 6;

  const sensors = useSensors(
    // A few pixels of travel before a drag starts, so the panels' own links and
    // buttons still take a plain click while arrange mode is open.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  /**
   * The vertical half of the same question.
   *
   * `tileSpans` above closes a short ROW; this closes the hole a short CARD
   * leaves under itself, by measuring the panels and letting the next one rise
   * into the space beside a tall neighbour instead of starting a new shelf. It
   * never moves a card above the one before it — see `packing.ts`.
   *
   * Off while arranging: the drag library works out where a drop lands by
   * measuring a uniform grid, and arrange mode is where the true rows should be
   * visible anyway.
   */
  const grid = useRef<HTMLDivElement>(null);
  const pack = usePackedGrid(grid, visible, !arranging);

  function persist(next: Partial<{ order: string[]; hidden: Set<string>; spans: Record<string, WidgetSpan> }>) {
    const layout: SavedLayout = {
      order: next.order ?? order,
      hidden: [...(next.hidden ?? hidden)],
      spans: next.spans ?? spans,
    };
    startSaving(() => {
      void saveDashboardLayout(storageKey, layout);
    });
  }

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const visible = order.filter((id) => !hidden.has(id));
    const from = visible.indexOf(String(active.id));
    const to = visible.indexOf(String(over.id));
    if (from < 0 || to < 0) return;

    // Reordered within what is on screen, then folded back into the full list —
    // otherwise dropping a card next to its neighbour would silently jump the
    // hidden widgets sitting between them.
    const moved = arrayMove(visible, from, to);
    const next: string[] = [];
    let cursor = 0;
    for (const id of order) {
      next.push(hidden.has(id) ? id : moved[cursor++]);
    }

    setOrder(next);
    persist({ order: next });
  }

  function toggle(id: string) {
    const next = new Set(hidden);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setHidden(next);
    persist({ hidden: next });
  }

  function cycleSpan(id: string) {
    const current = spanOf(id);
    const at = WIDGET_SPANS.indexOf(current);
    const next = { ...spans, [id]: WIDGET_SPANS[(at + 1) % WIDGET_SPANS.length] };
    setSpans(next);
    persist({ spans: next });
  }

  function reset() {
    const order = widgets.map((widget) => widget.id);
    const hidden = new Set(widgets.filter((widget) => widget.defaultHidden).map((w) => w.id));
    setOrder(order);
    setHidden(hidden);
    setSpans({});
    // An empty layout, which the action stores as no cookie at all — so a reset
    // dashboard follows the design from then on rather than freezing today's.
    startSaving(() => {
      void saveDashboardLayout(storageKey, { order: [], hidden: [], spans: {} });
    });
  }

  const offscreen = order.filter((id) => hidden.has(id) && byId.has(id));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {arranging
            ? 'Drag a card to move it, resize it, or switch it off. Your arrangement is remembered on this browser.'
            : `${visible.length} of ${widgets.length} panels on screen.`}
        </p>
        <div className="flex items-center gap-2">
          {arranging && (
            <Button variant="ghost" size="sm" onClick={reset}>
              <RotateCcw className="size-4" aria-hidden />
              Reset
            </Button>
          )}
          <Button
            variant={arranging ? 'default' : 'outline'}
            size="sm"
            onClick={() => setArranging((open) => !open)}
            aria-pressed={arranging}
          >
            {arranging ? <Check className="size-4" aria-hidden /> : <LayoutGrid className="size-4" aria-hidden />}
            {arranging ? 'Done' : 'Arrange'}
          </Button>
        </div>
      </div>

      {arranging && offscreen.length > 0 && (
        <div className="glass rounded-xl px-4 py-3">
          <p className="text-sm font-medium">Switched off</p>
          <p className="mb-2 text-sm text-muted-foreground">
            These are calculated either way, so putting one back costs nothing.
          </p>
          <div className="flex flex-wrap gap-2">
            {offscreen.map((id) => (
              <Button key={id} variant="outline" size="sm" onClick={() => toggle(id)}>
                <Plus className="size-3.5" aria-hidden />
                {byId.get(id)!.title}
              </Button>
            ))}
          </div>
        </div>
      )}

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
      >
        <SortableContext items={visible} strategy={rectSortingStrategy}>
          {/* Packed, the packer seats every card and then grows each one
              into the hole under it, so the page ends with no bare page
              between or below the cards — see `packing.ts`. Unpacked (arrange
              mode, a phone) it is plain rows, and `items-stretch` makes each
              row end level the same way. */}
          <div
            ref={grid}
            style={pack.containerStyle}
            className="grid grid-cols-1 items-stretch gap-4 sm:grid-cols-12"
          >
            {visible.map((id) => (
              <Card
                key={id}
                widget={byId.get(id)!}
                span={spanOf(id)}
                placement={pack.placements?.[id]}
                arranging={arranging}
                onHide={() => toggle(id)}
                onResize={() => cycleSpan(id)}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>
    </div>
  );
}

function Card({
  widget,
  span,
  placement,
  arranging,
  onHide,
  onResize,
}: {
  widget: ArrangeableWidget;
  span: WidgetSpan;
  /** Where the packer put it. Absent means the grid's own row flow. */
  placement?: Placement;
  arranging: boolean;
  onHide: () => void;
  onResize: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: widget.id,
    disabled: !arranging,
  });

  return (
    <div
      ref={setNodeRef}
      data-pack-id={widget.id}
      // The placement's column span is the one `SPAN_CLASS` below already
      // resolved, so it changes where the card sits and never how wide it is.
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
        ...placementStyle(placement),
      }}
      className={cn(
        'relative min-w-0',
        SPAN_CLASS[span],
        isDragging && 'z-20 opacity-90 [&_*]:!cursor-grabbing',
      )}
    >
      {arranging && (
        <div className="absolute inset-x-0 -top-3 z-10 flex justify-center">
          <div className="flex items-center gap-0.5 rounded-full border border-border bg-popover px-1 py-0.5 shadow-md">
            <button
              type="button"
              className="flex cursor-grab items-center gap-1 rounded-full px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:cursor-grabbing"
              aria-label={`Move ${widget.title}`}
              {...attributes}
              {...listeners}
            >
              <GripVertical className="size-3.5" aria-hidden />
              <span className="max-w-40 truncate">{widget.title}</span>
            </button>
            <button
              type="button"
              onClick={onResize}
              aria-label={`Resize ${widget.title} — currently ${SPAN_LABELS[span].toLowerCase()}`}
              title={SPAN_LABELS[span]}
              className="rounded-full p-1.5 text-muted-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <Maximize2 className="size-3.5" aria-hidden />
            </button>
            <button
              type="button"
              onClick={onHide}
              aria-label={`Switch off ${widget.title}`}
              className="rounded-full p-1.5 text-muted-foreground hover:bg-destructive-subtle hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </div>
        </div>
      )}

      {/* In arrange mode the cards are furniture, not links: a drag that ends a
          pixel short of the threshold should not navigate away from the page
          being arranged. */}
      <div
        className={cn(
          FILL_CLASS,
          'transition-[outline-color,box-shadow]',
          arranging &&
            'pointer-events-none rounded-2xl outline-2 outline-offset-2 outline-dashed outline-border/70',
        )}
      >
        {widget.node}
      </div>
    </div>
  );
}
