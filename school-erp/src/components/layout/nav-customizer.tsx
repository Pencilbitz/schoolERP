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
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Eye, EyeOff, GripVertical, Loader2, RotateCcw, Save } from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { navTile, NavIcon } from '@/components/layout/nav-icon';
import { saveNavPrefs } from '@/features/navigation/actions';
import { useTransition } from '@/hooks/use-transition';
import { NAV_GROUPS, type NavGroupId, type NavItem } from '@/lib/navigation';
import {
  DEFAULT_NAV_PREFS,
  NAV_MODES,
  NAV_MODE_BLURBS,
  NAV_MODE_LABELS,
  orderNavItems,
  type NavMode,
  type NavPrefs,
} from '@/lib/navigation-prefs';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * Where somebody decides what their menu looks like and what is in it.
 *
 * ── Why the whole thing is one dialog with one Save ───────────────────────
 * Every other preference in this product saves the instant you touch it, and
 * that is right for a switch with two states. This is not that: choosing a
 * shape, hiding six modules and dragging four into a different order is one
 * decision made in ten movements, and saving each movement means the menu
 * under the dialog re-renders — and in dock or grid mode, moves — while the
 * person is still working out what they want. So the edits are local until
 * Save, and Cancel genuinely cancels.
 *
 * ── The list shows hidden modules in place ────────────────────────────────
 * A switched-off module keeps its position in the list rather than dropping to
 * a separate tray at the bottom. Somebody who hides Payroll and then wants it
 * back looks for it where they left it, and a tray teaches them that turning
 * something off also loses where it was.
 *
 * ── Only the drag handle drags ────────────────────────────────────────────
 * The listeners are on the grip, not the row. A row that is entirely draggable
 * makes the group picker and the eye inside it into targets that sometimes
 * pick up the row instead of doing what they say.
 */

export function NavCustomizer({
  items,
  prefs,
  open,
  onOpenChange,
}: {
  /** Every module this person may open, in `PRIMARY_NAV` order. */
  items: NavItem[];
  prefs: NavPrefs;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [pending, startSaving] = useTransition();

  /**
   * The edit buffer, seeded from the saved value.
   *
   * Keyed on `open` by the caller — the dialog is unmounted while shut (see
   * `NavStyleMenu`), so reopening it after a Cancel starts from what is stored
   * rather than from what was abandoned.
   */
  const [mode, setMode] = useState<NavMode>(prefs.mode);
  const [order, setOrder] = useState<string[]>(() =>
    orderNavItems(items, prefs.order).map((item) => item.href),
  );
  const [hidden, setHidden] = useState<Set<string>>(() => new Set(prefs.hidden));
  const [groups, setGroups] = useState<Record<string, NavGroupId>>(() => ({ ...prefs.groups }));

  const byHref = useMemo(() => new Map(items.map((item) => [item.href, item])), [items]);

  const sensors = useSensors(
    // A few pixels of travel before a drag begins, so a click on the grip that
    // was meant as a click still is one.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const rows = order.map((href) => byHref.get(href)).filter((item): item is NavItem => Boolean(item));
  const visibleCount = rows.filter((item) => !hidden.has(item.href)).length;

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const from = order.indexOf(String(active.id));
    const to = order.indexOf(String(over.id));
    if (from < 0 || to < 0) return;
    setOrder(arrayMove(order, from, to));
  }

  function toggle(href: string) {
    setHidden((current) => {
      const next = new Set(current);
      if (next.has(href)) next.delete(href);
      else next.add(href);
      return next;
    });
  }

  function reset() {
    setMode(DEFAULT_NAV_PREFS.mode);
    setOrder(items.map((item) => item.href));
    setHidden(new Set());
    setGroups({});
  }

  function save() {
    startSaving(async () => {
      const result = await saveNavPrefs({
        mode,
        order,
        hidden: [...hidden],
        groups,
      });
      toastResult(result, 'Menu updated.');
      if (!result.ok) return;
      onOpenChange(false);
      // The menu is part of the layout, so the shell has to be rebuilt rather
      // than the page inside it — the action revalidates it, this asks for it.
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90dvh] flex-col gap-0 p-0 sm:max-w-2xl">
        <DialogHeader className="shrink-0 p-5">
          <DialogTitle>Menu</DialogTitle>
          <DialogDescription>
            Choose the shape, then pick what is in it and what order it comes in. This follows you
            to any computer you sign in on.
          </DialogDescription>
        </DialogHeader>

        {/* Native, not `ScrollArea` — see the note in `module-menu.tsx`:
            its viewport cannot resolve `height: 100%` inside a `max-h-*` box. */}
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="space-y-6 p-5">
            <fieldset>
              <legend className="text-sm font-semibold tracking-tight">Shape</legend>
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                {NAV_MODES.map((option) => (
                  <ModeCard
                    key={option}
                    mode={option}
                    selected={mode === option}
                    onSelect={() => setMode(option)}
                  />
                ))}
              </div>
            </fieldset>

            <div>
              <div className="flex items-baseline justify-between gap-3">
                <h3 className="text-sm font-semibold tracking-tight">Modules</h3>
                <p className="text-xs text-muted-foreground">
                  {visibleCount} of {rows.length} shown
                </p>
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Drag to reorder. The heading only matters in the groups grid.
              </p>

              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragEnd={handleDragEnd}
              >
                <SortableContext items={order} strategy={verticalListSortingStrategy}>
                  <ul className="mt-3 space-y-1.5">
                    {rows.map((item) => (
                      <ModuleRow
                        key={item.href}
                        item={item}
                        hidden={hidden.has(item.href)}
                        group={groups[item.href] ?? item.group}
                        onToggle={() => toggle(item.href)}
                        onGroup={(group) =>
                          setGroups((current) => ({ ...current, [item.href]: group }))
                        }
                      />
                    ))}
                  </ul>
                </SortableContext>
              </DndContext>

              {visibleCount === 0 && (
                <p className="mt-3 rounded-lg bg-warning-subtle px-3 py-2 text-xs text-warning-foreground">
                  Everything is switched off, so the menu would have no way back in. Saved as is,
                  every module stays visible.
                </p>
              )}
            </div>
          </div>
        </div>

        <DialogFooter className="shrink-0 items-center border-t border-border p-4 sm:justify-between">
          <Button type="button" variant="ghost" onClick={reset} disabled={pending} className="gap-1.5">
            <RotateCcw className="size-4" aria-hidden />
            Reset to default
          </Button>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={pending}
            >
              Cancel
            </Button>
            <Button type="button" onClick={save} disabled={pending} className="gap-1.5">
              {pending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Save className="size-4" aria-hidden />
              )}
              Save menu
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * One of the three shapes, with a sketch of itself.
 *
 * The sketch is three divs, not a screenshot: it has to be right in both
 * themes and after any palette change, and a picture of the menu is a picture
 * that goes stale the first time the menu is touched.
 */
function ModeCard({
  mode,
  selected,
  onSelect,
}: {
  mode: NavMode;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        'rounded-xl border p-3 text-left transition-colors',
        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        selected ? 'border-primary bg-primary-subtle/40' : 'border-border hover:bg-muted',
      )}
    >
      <span className="flex h-12 w-full gap-1 rounded-md bg-muted p-1" aria-hidden>
        {mode === 'rail' && (
          <>
            <span className="flex w-3 flex-col gap-0.5 rounded-sm bg-primary/40 p-0.5">
              <span className="h-1 rounded-[1px] bg-primary/70" />
              <span className="h-1 rounded-[1px] bg-primary/70" />
              <span className="h-1 rounded-[1px] bg-primary/70" />
            </span>
            <span className="flex-1 rounded-sm bg-card" />
          </>
        )}
        {mode === 'dock' && (
          <span className="flex flex-1 flex-col gap-1">
            <span className="flex-1 rounded-sm bg-card" />
            <span className="mx-auto flex h-3 w-2/3 items-center justify-center gap-0.5 rounded-sm bg-primary/40 px-1">
              <span className="size-1.5 rounded-[1px] bg-primary/70" />
              <span className="size-2 rounded-[1px] bg-primary/80" />
              <span className="size-1.5 rounded-[1px] bg-primary/70" />
            </span>
          </span>
        )}
        {mode === 'grid' && (
          <span className="grid flex-1 grid-cols-3 2xl:grid-fill-3 grid-rows-2 gap-0.5 rounded-sm bg-card p-1">
            {Array.from({ length: 6 }, (_, index) => (
              <span key={index} className="rounded-[2px] bg-primary/40" />
            ))}
          </span>
        )}
      </span>
      <span className="mt-2 block text-sm font-medium">{NAV_MODE_LABELS[mode]}</span>
      <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
        {NAV_MODE_BLURBS[mode]}
      </span>
    </button>
  );
}

function ModuleRow({
  item,
  hidden,
  group,
  onToggle,
  onGroup,
}: {
  item: NavItem;
  hidden: boolean;
  group: NavGroupId;
  onToggle: () => void;
  onGroup: (group: NavGroupId) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.href,
  });

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        'flex items-center gap-2 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-2',
        isDragging && 'z-10 opacity-80 shadow-md',
        hidden && 'opacity-60',
      )}
    >
      <button
        type="button"
        className="cursor-grab touch-none rounded-md p-1 text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:cursor-grabbing"
        aria-label={`Reorder ${item.label}`}
        {...attributes}
        {...listeners}
      >
        <GripVertical className="size-4" aria-hidden />
      </button>

      <span
        className={cn(
          'flex size-8 shrink-0 items-center justify-center rounded-lg',
          navTile(item.href, item.tone),
        )}
        aria-hidden
      >
        <NavIcon icon={item.icon} href={item.href} className="size-4" />
      </span>

      <span className="min-w-0 flex-1 truncate text-sm font-medium">{item.label}</span>

      <Select value={group} onValueChange={(value) => onGroup(value as NavGroupId)}>
        <SelectTrigger size="sm" className="w-32" aria-label={`Heading for ${item.label}`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {NAV_GROUPS.map((option) => (
            <SelectItem key={option.id} value={option.id}>
              {option.title}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={onToggle}
        aria-pressed={!hidden}
        aria-label={hidden ? `Show ${item.label}` : `Hide ${item.label}`}
      >
        {hidden ? (
          <EyeOff className="size-4 text-muted-foreground" aria-hidden />
        ) : (
          <Eye className="size-4" aria-hidden />
        )}
      </Button>
    </li>
  );
}
