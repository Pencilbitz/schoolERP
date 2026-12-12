'use client';

import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useMemo, useState } from 'react';

import { BookOpen, GripVertical, Plus, X } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { Allocation } from '@/features/exams/wizard-draft';
import { cn } from '@/lib/utils';

/**
 * Step 2 — which subjects this class is examined in, and in what order.
 *
 * ── Why two lists and not a column of checkboxes ──────────────────────────
 * The order matters. It is the order the entry grid puts its columns in, the
 * order the mark sheet prints, and the order the subjects come down the report
 * card — and a school's card has a conventional order (languages, then maths
 * and science, then the rest) that is not the order Settings happens to hold.
 * A checkbox list can say WHICH; only a list can say WHICH ORDER, and once the
 * chosen subjects are a list, moving one in or out of it is the same gesture.
 *
 * Dragging is not the only way: every card has a button that does the same
 * thing, because a mouse drag is unavailable to a keyboard and unpleasant on
 * the touchscreens these offices actually use.
 */

const GROUP_LABELS: Record<Allocation['group'], string> = {
  scholastic: 'Scholastic',
  co_scholastic: 'Co-scholastic',
  non_scholastic: 'Non-scholastic',
};

const GROUP_TONES: Record<Allocation['group'], string> = {
  scholastic: 'bg-primary/10 text-primary-strong',
  co_scholastic: 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
  non_scholastic: 'bg-sky-500/10 text-sky-700 dark:text-sky-400',
};

/** The two drop targets. Prefixed so an id can never collide with a subject. */
const POOL = 'zone:pool';
const CHOSEN = 'zone:chosen';

interface BoardProps {
  /** Everything the class is timetabled to take. */
  available: Allocation[];
  /** The allocation ids in the exam, in the order they will print. */
  chosen: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
}

export function WizardSubjectBoard({ available, chosen, onChange, disabled }: BoardProps) {
  const [dragging, setDragging] = useState<string | null>(null);

  const byId = useMemo(
    () => new Map(available.map((allocation) => [allocation.id, allocation])),
    [available],
  );

  const chosenSet = useMemo(() => new Set(chosen), [chosen]);
  const pool = useMemo(
    () => available.filter((allocation) => !chosenSet.has(allocation.id)),
    [available, chosenSet],
  );

  const sensors = useSensors(
    // A few pixels of travel, so a click on the card's own button is a click.
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  /** Which list an id is in — an item id, or the empty list's own droppable. */
  const zoneOf = (id: string) => {
    if (id === POOL || id === CHOSEN) return id;
    return chosenSet.has(id) ? CHOSEN : POOL;
  };

  function handleDragEnd(event: DragEndEvent) {
    setDragging(null);
    const { active, over } = event;
    if (!over) return;

    const activeId = String(active.id);
    const from = zoneOf(activeId);
    const to = zoneOf(String(over.id));

    if (from === CHOSEN && to === CHOSEN) {
      const oldIndex = chosen.indexOf(activeId);
      const newIndex = chosen.indexOf(String(over.id));
      if (oldIndex < 0 || newIndex < 0 || oldIndex === newIndex) return;
      onChange(arrayMove(chosen, oldIndex, newIndex));
      return;
    }

    if (from === POOL && to === CHOSEN) {
      // Dropped ONTO a chosen subject means "put it here", not "put it last" —
      // which is the whole reason somebody aims at a particular row.
      const at = chosen.indexOf(String(over.id));
      const next = [...chosen];
      next.splice(at < 0 ? next.length : at, 0, activeId);
      onChange(next);
      return;
    }

    if (from === CHOSEN && to === POOL) {
      onChange(chosen.filter((id) => id !== activeId));
    }
  }

  const add = (id: string) => onChange([...chosen, id]);
  const remove = (id: string) => onChange(chosen.filter((other) => other !== id));

  const addAll = () =>
    onChange([
      ...chosen,
      ...pool
        .slice()
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
        .map((allocation) => allocation.id),
    ]);

  return (
    <DndContext
      /*
       * A STABLE id, or the page logs a hydration mismatch on every drag handle.
       * dnd-kit numbers its screen-reader announcement nodes from a module-level
       * counter, so the server renders `DndDescribedBy-0` while a client that has
       * already mounted another DndContext renders `DndDescribedBy-3`. React cannot
       * patch an attribute mismatch, so the accessible description ends up silently
       * wrong as well as noisy in the console.
       */
      id="wizard-subject-board"
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={(event: DragStartEvent) => setDragging(String(event.active.id))}
      onDragCancel={() => setDragging(null)}
      onDragEnd={handleDragEnd}
    >
      <div className="grid gap-4 lg:grid-cols-2">
        <Zone
          id={POOL}
          title="Taught by this class"
          hint="Drag across, or press the ＋. Anything left here is simply not examined."
          count={pool.length}
          action={
            pool.length > 0 && !disabled ? (
              <Button type="button" size="sm" variant="outline" onClick={addAll}>
                Add all
              </Button>
            ) : null
          }
          empty={
            /*
              Two very different silences. "All of them are in the exam" is a
              finished job; "this class has no subjects at all" is a dead end
              that needs the ＋ button, and telling somebody the first when the
              second is true sends them looking for subjects they have already
              added.
            */
            available.length === 0
              ? 'This class has no subjects allocated yet. Add one with ＋ New subject.'
              : 'Every subject this class takes is already in the exam.'
          }
        >
          <SortableContext items={pool.map((a) => a.id)} strategy={verticalListSortingStrategy}>
            {pool.map((allocation) => (
              <SubjectCard
                key={allocation.id}
                allocation={allocation}
                disabled={disabled}
                actionIcon="add"
                onAction={() => add(allocation.id)}
              />
            ))}
          </SortableContext>
        </Zone>

        <Zone
          id={CHOSEN}
          title="In this exam"
          hint="This order is the order marks are entered in and the report card prints."
          count={chosen.length}
          empty="Nothing yet. Drag a subject across to start."
        >
          <SortableContext items={chosen} strategy={verticalListSortingStrategy}>
            {chosen.map((id, index) => {
              const allocation = byId.get(id);
              if (!allocation) return null;
              return (
                <SubjectCard
                  key={id}
                  allocation={allocation}
                  serial={index + 1}
                  disabled={disabled}
                  actionIcon="remove"
                  onAction={() => remove(id)}
                />
              );
            })}
          </SortableContext>
        </Zone>
      </div>

      {/*
        The card follows the cursor rather than the list re-flowing under it.
        Without an overlay the dragged card is removed from its own list the
        moment it is picked up, and every card below it jumps a row.
      */}
      <DragOverlay>
        {dragging && byId.get(dragging) ? (
          <SubjectCard allocation={byId.get(dragging)!} overlay />
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * One side of the board.
 *
 * The list itself is droppable, not only the cards in it — otherwise an empty
 * list has nothing to aim at, and "In this exam" is empty exactly when somebody
 * is trying to put the first subject in it.
 */
function Zone({
  id,
  title,
  hint,
  count,
  empty,
  action,
  children,
}: {
  id: string;
  title: string;
  hint: string;
  count: number;
  empty: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id });

  return (
    <div
      ref={setNodeRef}
      className={cn(
        'rounded-xl border border-border bg-surface/30 p-3 transition-all',
        // A visible landing zone. Without it a drag over an empty list looks
        // exactly like a drag over nothing, and people let go somewhere else.
        isOver && 'border-info/60 bg-info-subtle/50 ring-2 ring-info/20',
      )}
    >
      <div className="mb-1 flex items-center gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        <Badge variant="secondary" className="text-xs tabular-nums">
          {count}
        </Badge>
        {action && <span className="ml-auto">{action}</span>}
      </div>
      <p className="mb-3 text-xs text-muted-foreground">{hint}</p>

      <div className="min-h-32 space-y-2">
        {count === 0 ? (
          <p className="rounded-md border border-dashed border-border px-3 py-8 text-center text-xs text-muted-foreground">
            {empty}
          </p>
        ) : (
          children
        )}
      </div>
    </div>
  );
}

function SubjectCard({
  allocation,
  serial,
  disabled,
  overlay,
  actionIcon,
  onAction,
}: {
  allocation: Allocation;
  serial?: number;
  disabled?: boolean;
  overlay?: boolean;
  actionIcon?: 'add' | 'remove';
  onAction?: () => void;
}) {
  const sortable = useSortable({ id: allocation.id, disabled: disabled || overlay });

  return (
    <div
      ref={overlay ? undefined : sortable.setNodeRef}
      style={
        overlay
          ? undefined
          : {
              transform: CSS.Translate.toString(sortable.transform),
              transition: sortable.transition,
            }
      }
      className={cn(
        'flex items-center gap-2 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] px-2 py-2 transition-shadow',
        !overlay && 'hover:border-info/40 hover:shadow-sm',
        sortable.isDragging && !overlay && 'opacity-40',
        overlay && 'rotate-1 shadow-lg ring-2 ring-info/40',
      )}
    >
      <button
        type="button"
        aria-label={`Move ${allocation.name}`}
        disabled={disabled}
        className="cursor-grab touch-none text-muted-foreground disabled:cursor-not-allowed disabled:opacity-40"
        {...sortable.attributes}
        {...sortable.listeners}
      >
        <GripVertical className="size-4" aria-hidden />
      </button>

      {serial !== undefined && (
        <span className="flex size-5 shrink-0 items-center justify-center rounded-md bg-info-subtle text-[11px] font-semibold tabular-nums text-info-strong">
          {serial}
        </span>
      )}

      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{allocation.name}</p>
        <p className="truncate text-xs text-muted-foreground">
          {allocation.code && <span className="font-mono">{allocation.code}</span>}
          {allocation.code && ' · '}
          {allocation.sectionName ? `Section ${allocation.sectionName}` : 'Whole class'}
          {allocation.isElective && ' · Elective'}
        </p>
      </div>

      {allocation.group !== 'scholastic' && (
        <span
          className={cn(
            'shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium',
            GROUP_TONES[allocation.group],
          )}
        >
          {GROUP_LABELS[allocation.group]}
        </span>
      )}

      {actionIcon && !overlay && (
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-7 shrink-0"
          disabled={disabled}
          onClick={onAction}
          aria-label={
            actionIcon === 'add'
              ? `Add ${allocation.name} to the exam`
              : `Remove ${allocation.name} from the exam`
          }
        >
          {actionIcon === 'add' ? (
            <Plus className="size-4" aria-hidden />
          ) : (
            <X className="size-4" aria-hidden />
          )}
        </Button>
      )}
    </div>
  );
}

/** Exported so step 2's empty state can use the same icon as its heading. */
export const SubjectBoardIcon = BookOpen;
