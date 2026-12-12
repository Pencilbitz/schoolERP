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
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState, type ReactNode } from 'react';

import { SPAN_CLASS, widenTo } from '@/components/dashboard/grid';
import {
  FILL_CLASS,
  placementStyle,
  usePackedGrid,
  type Placement,
} from '@/components/dashboard/packing';
import {
  Check,
  GripVertical,
  LayoutGrid,
  Loader2,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  Sliders,
  X,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { saveDashboardLayout } from '@/features/dashboard/layout-actions';
import { useTransition } from '@/hooks/use-transition';
import { SPAN_LABELS, WIDGET_SPANS, tileSpans, type WidgetSpan } from '@/lib/dashboard-layout';
import { cn } from '@/lib/utils';

/**
 * A dashboard the reader assembles.
 *
 * ── How this differs from `ArrangeableDashboard` ───────────────────────────
 * That grid arranges a FIXED set of panels: the page renders all of them, and
 * the reader decides the order, the widths and which are on screen. It is the
 * right shape for a module dashboard, where the panels are the module's and
 * there are thirty of them at most.
 *
 * This one arranges an OPEN set. The gallery offers every widget in the
 * catalogue the reader's grants allow — across all twelve modules — and the
 * page has only rendered the ones currently placed. That is the whole economy
 * of the personal board: a reader carrying six panels pays for six panels'
 * worth of queries, not for the catalogue.
 *
 * The cost of that is one round trip when a widget is switched ON, because the
 * server has to go and fetch the figures behind it. Switching one OFF is
 * instant — the node is simply not rendered. Nothing else about the board
 * touches the network beyond the cookie write.
 *
 * ── What is persisted ──────────────────────────────────────────────────────
 * `order` carries every widget the reader has ever been offered, placed or
 * not, and `hidden` says which of them are off. Keeping the removed ones in
 * `order` is what makes "seen" meaningful upstream: a widget shipped after the
 * reader last touched their board is one that appears in neither list, which is
 * how a new starter panel reaches an existing board without a migration.
 */

export interface BoardWidget {
  id: string;
  title: string;
  span: WidgetSpan;
  /**
   * A figure tile rather than a panel.
   *
   * It decides one thing: how far the card may be WIDENED to close a short row.
   * A tile is one word and one number, so it stops at a half however narrow it
   * was drawn; a panel may go to the full twelve.
   *
   * It used to decide the height too — a panel stretched to its row and a tile
   * did not. Nothing stretches now, so there is nothing left to say there.
   */
  kpi?: boolean;
  /** Rendered on the server. The board never looks inside it. */
  node: ReactNode;
}

/** A catalogue entry as the gallery sees it — no icons, no React, no queries. */
export interface GalleryWidget {
  id: string;
  title: string;
  blurb: string;
  span: WidgetSpan;
}

export interface GalleryFamily {
  id: string;
  label: string;
  blurb: string;
  /** The token the group's rule and chip are toned with. */
  tone: string;
  widgets: GalleryWidget[];
}

export function DashboardBoard({
  storageKey,
  widgets,
  placedIds,
  families,
  removed: removedInitial,
  spans: spansInitial,
}: {
  storageKey: string;
  /** The panels that actually rendered — the board never looks inside them. */
  widgets: BoardWidget[];
  /**
   * Every id on the board IN ORDER, including the ones that drew nothing.
   *
   * Not the same list as `widgets`, and the difference matters. A panel whose
   * figures are absent today renders `null` and takes no grid cell — but it is
   * still on this reader's board, and dropping it from the order would write a
   * cookie that has forgotten it. The next visit would then treat it as a
   * widget they had never been offered: a starter would silently come back, and
   * anything else would be gone for good because a day's data was missing.
   */
  placedIds: string[];
  families: GalleryFamily[];
  removed: string[];
  spans: Record<string, WidgetSpan>;
}) {
  const router = useRouter();

  const [placed, setPlaced] = useState(placedIds);
  const [removed, setRemoved] = useState(() => new Set(removedInitial));
  const [spans, setSpans] = useState(spansInitial);
  const [arranging, setArranging] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [pending, startSaving] = useTransition();

  const byId = useMemo(() => new Map(widgets.map((widget) => [widget.id, widget])), [widgets]);
  const total = useMemo(
    () => families.reduce((sum, family) => sum + family.widgets.length, 0),
    [families],
  );

  // Everything on the board that actually rendered, in the reader's order.
  // `placed` also carries the panels that drew nothing today: they keep their
  // seat in the arrangement but take no grid cell, so they are not a row.
  const live = useMemo(() => placed.filter((id) => byId.has(id)), [placed, byId]);

  /**
   * The widths, widened so no row of the grid ends short.
   *
   * ── Why this board cannot simply be given the right spans ─────────────────
   * A module dashboard's widget list is fixed, so its spans are written to add
   * up to twelve a row at a time and a comment above the list says so. This
   * board has no such list: what is on it is one reader's grants, minus the
   * panels that drew nothing today, in the order they arranged them — so the
   * row a panel lands in is not knowable until this render. Left alone it shows
   * exactly what the grid does with a row that adds to ten: a fifth of the
   * screen of bare page, which reads as a panel that failed to load.
   *
   * Two things are held back from being widened. A width the reader set by hand
   * is theirs, so its `maxSpan` pins it where they put it. And a figure tile
   * stops at a half — a KPI is one word and one number, and stretched across
   * two thirds of a screen it becomes the empty rectangle this is trying to
   * avoid. A row those two limits cannot settle is left short.
   */
  const tiled = useMemo(() => {
    const row = live.map((id) => {
      const widget = byId.get(id)!;
      const chosen = spans[id];
      const designed = widget.span ?? 6;
      return {
        id,
        span: chosen ?? designed,
        // A figure tile stops at a half whatever width it was drawn at; see
        // `widenTo`, which both grids share.
        maxSpan: widget.kpi ? (chosen ?? (6 as WidgetSpan)) : widenTo(designed, chosen),
      };
    });
    return new Map(tileSpans(row).map((item) => [item.id, item.span]));
  }, [live, byId, spans]);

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
   * leaves under itself. It matters more on this board than on a module
   * dashboard, because nobody wrote these rows: a figure tile, a four-line list
   * and a chart can land side by side, and the two short ones used to leave the
   * page blank down to the chart's last pixel.
   *
   * Off while arranging — see `packing.ts`.
   */
  const grid = useRef<HTMLDivElement>(null);
  const pack = usePackedGrid(grid, live, !arranging);

  /**
   * Writes the arrangement, and re-renders the page when it has to.
   *
   * `refresh` is passed only for a change the server has to answer — putting a
   * widget ON. Everything else is settled in the browser, and refreshing for it
   * would throw away the page to redraw the same panels in a different order.
   */
  function persist(
    next: { placed?: string[]; removed?: Set<string>; spans?: Record<string, WidgetSpan> },
    refresh = false,
  ) {
    const nextPlaced = next.placed ?? placed;
    const nextRemoved = next.removed ?? removed;
    const off = [...nextRemoved];

    startSaving(async () => {
      await saveDashboardLayout(storageKey, {
        // Removed ids ride along at the end so they stay "seen" — see the note
        // on what is persisted, above.
        order: [...nextPlaced, ...off.filter((id) => !nextPlaced.includes(id))],
        hidden: off,
        spans: next.spans ?? spans,
      });
      if (refresh) router.refresh();
    });
  }

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    /*
     * Reordered within what is ON SCREEN, then folded back into the full list.
     * `placed` also carries the ids that drew nothing today, and moving a card
     * next to its neighbour must not silently jump those between them.
     */
    const visible = placed.filter((id) => byId.has(id));
    const from = visible.indexOf(String(active.id));
    const to = visible.indexOf(String(over.id));
    if (from < 0 || to < 0) return;

    const moved = arrayMove(visible, from, to);
    let cursor = 0;
    const next = placed.map((id) => (byId.has(id) ? moved[cursor++] : id));

    setPlaced(next);
    persist({ placed: next });
  }

  function add(id: string) {
    if (placed.includes(id)) return;
    const nextPlaced = [...placed, id];
    const nextRemoved = new Set(removed);
    nextRemoved.delete(id);
    setPlaced(nextPlaced);
    setRemoved(nextRemoved);
    // The server has never rendered this panel, so the page has to go back for
    // it — and for the queries behind it.
    persist({ placed: nextPlaced, removed: nextRemoved }, true);
  }

  function drop(id: string) {
    const nextPlaced = placed.filter((placedId) => placedId !== id);
    const nextRemoved = new Set(removed).add(id);
    setPlaced(nextPlaced);
    setRemoved(nextRemoved);
    persist({ placed: nextPlaced, removed: nextRemoved });
  }

  function cycleSpan(id: string) {
    const at = WIDGET_SPANS.indexOf(spanOf(id));
    const next = { ...spans, [id]: WIDGET_SPANS[(at + 1) % WIDGET_SPANS.length] };
    setSpans(next);
    persist({ spans: next });
  }

  /**
   * Back to the board the design ships.
   *
   * An empty layout, which the action stores as no cookie at all — so a reset
   * board follows the starter set from then on rather than freezing today's.
   */
  function reset() {
    startSaving(async () => {
      await saveDashboardLayout(storageKey, { order: [], hidden: [], spans: {} });
      router.refresh();
    });
    setGalleryOpen(false);
  }

  const onBoard = new Set(placed);

  return (
    <div className="space-y-4">
      {/* ── The board bar ────────────────────────────────────────────────────
          One line, and it says what state the board is in rather than what the
          buttons do. "12 of 57 panels" is the fact a reader wants before they
          decide to open the gallery; "Add widgets" is already written on the
          button next to it. */}
      <div className="glass flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          {pending && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
          {arranging
            ? 'Drag a panel to move it, resize it, or take it off. Your board is remembered on this browser.'
            : `${live.length} of ${total} panels on your board.`}
        </p>

        <div className="flex items-center gap-2">
          <Sheet open={galleryOpen} onOpenChange={setGalleryOpen}>
            <SheetTrigger asChild>
              <Button variant="outline" size="sm">
                <Plus className="size-4" aria-hidden />
                Add widgets
              </Button>
            </SheetTrigger>
            <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-md">
              <SheetHeader className="px-5 py-4">
                <SheetTitle>Your widgets</SheetTitle>
                <SheetDescription>
                  Everything your access allows, from every module. Switch one on and it is added to
                  the bottom of your board.
                </SheetDescription>
              </SheetHeader>

              <div className="h-[calc(100dvh-9.5rem)] overflow-y-auto px-5 py-4">
                {families.map((family) => (
                  <section key={family.id} className="mb-6 last:mb-0">
                    <div
                      className="mb-2.5 border-l-2 pl-3"
                      style={{ borderColor: family.tone }}
                    >
                      <h3 className="text-sm font-semibold tracking-tight">{family.label}</h3>
                      <p className="text-xs text-muted-foreground">{family.blurb}</p>
                    </div>

                    <ul className="space-y-1.5">
                      {family.widgets.map((widget) => {
                        const on = onBoard.has(widget.id);
                        return (
                          <li key={widget.id}>
                            <button
                              type="button"
                              onClick={() => (on ? drop(widget.id) : add(widget.id))}
                              aria-pressed={on}
                              className={cn(
                                'flex w-full items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors',
                                'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                                on
                                  ? 'border-transparent bg-accent/50'
                                  : 'border-border/60 hover:bg-accent/30',
                              )}
                            >
                              <span
                                aria-hidden
                                className={cn(
                                  'mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border',
                                  on
                                    ? 'border-transparent text-primary-foreground'
                                    : 'border-border text-muted-foreground',
                                )}
                                style={on ? { backgroundColor: family.tone } : undefined}
                              >
                                {on ? (
                                  <Check className="size-3" />
                                ) : (
                                  <Plus className="size-3" />
                                )}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block text-sm font-medium">{widget.title}</span>
                                <span className="block text-xs text-muted-foreground">
                                  {widget.blurb}
                                </span>
                              </span>
                              {on && (
                                <Minus
                                  className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                                  aria-hidden
                                />
                              )}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                ))}

                {families.length === 0 && (
                  <p className="py-10 text-center text-sm text-muted-foreground">
                    Your role does not include any module a widget could be drawn from yet.
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between border-t border-border/60 px-5 py-3">
                <Button variant="ghost" size="sm" onClick={reset}>
                  <RotateCcw className="size-4" aria-hidden />
                  Reset to default
                </Button>
                <Button size="sm" onClick={() => setGalleryOpen(false)}>
                  Done
                </Button>
              </div>
            </SheetContent>
          </Sheet>

          <Button
            variant={arranging ? 'default' : 'outline'}
            size="sm"
            onClick={() => setArranging((open) => !open)}
            aria-pressed={arranging}
          >
            {arranging ? (
              <Check className="size-4" aria-hidden />
            ) : (
              <Sliders className="size-4" aria-hidden />
            )}
            {arranging ? 'Done' : 'Arrange'}
          </Button>
        </div>
      </div>

      {live.length === 0 ? (
        <div className="glass flex flex-col items-center gap-3 px-6 py-14 text-center">
          <LayoutGrid className="size-7 text-muted-foreground" aria-hidden />
          <div>
            <p className="font-medium">Your board is empty</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Add a widget and it will be here the next time you sign in.
            </p>
          </div>
          <Button size="sm" onClick={() => setGalleryOpen(true)}>
            <Plus className="size-4" aria-hidden />
            Add widgets
          </Button>
        </div>
      ) : (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={live} strategy={rectSortingStrategy}>
            {/* Packed, the packer seats every card and then grows each one
                into the hole under it, so the board ends with no bare page
                between or below the cards — see `packing.ts`. Unpacked (arrange
                mode, a phone) it is plain rows, and `items-stretch` makes each
                row end level the same way. */}
            <div
              ref={grid}
              style={pack.containerStyle}
              className="grid grid-cols-1 items-stretch gap-4 sm:grid-cols-12"
            >
              {live.map((id) => (
                <BoardCard
                  key={id}
                  widget={byId.get(id)!}
                  span={spanOf(id)}
                  placement={pack.placements?.[id]}
                  arranging={arranging}
                  onDrop={() => drop(id)}
                  onResize={() => cycleSpan(id)}
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>
      )}
    </div>
  );
}

function BoardCard({
  widget,
  span,
  placement,
  arranging,
  onDrop,
  onResize,
}: {
  widget: BoardWidget;
  span: WidgetSpan;
  /** Where the packer put it. Absent means the grid's own row flow. */
  placement?: Placement;
  arranging: boolean;
  onDrop: () => void;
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
              onClick={onDrop}
              aria-label={`Take ${widget.title} off the board`}
              className="rounded-full p-1.5 text-muted-foreground hover:bg-destructive-subtle hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </div>
        </div>
      )}

      {/* In arrange mode the cards are furniture, not links: a drag that ends a
          pixel short of the threshold should not navigate away from the board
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
