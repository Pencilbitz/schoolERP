'use client';

import { FeeHelp } from '@/features/fees/ui/fee-help';
import { Check, Lock } from '@/components/icon-set';
import type { ReactNode } from 'react';
import type { Control, FieldValues, Path } from 'react-hook-form';
import { useController } from 'react-hook-form';

import { cn } from '@/lib/utils';

export interface ClassOption {
  id: string;
  name: string;
}

/**
 * Map Classes.
 *
 * Which classes a category or a head applies to, for one session. A multi-select
 * would fit in less space and be worse: the question is "which of these
 * thirteen", the answer is usually "most of them", and reading back a
 * comma-joined list to check you have not missed Class VII is not something
 * anyone should be asked to do. Every class on screen, ticked or not, answers it
 * at a glance.
 *
 * Select All is a tri-state in behaviour if not in markup — it ticks everything
 * when anything is unticked, and clears when all are ticked, which is what
 * people reach for when they want "all but two".
 *
 * ── Why the legend is a prop ───────────────────────────────────────────────
 * 0188 gave a head a second list of the same shape — which fee categories it
 * reaches — and the two ask an identical question of a different set. A copy of
 * this file would drift the moment one of them gained a keyboard affordance the
 * other did not, so the wording moves out and the control stays one.
 *
 * ── Locked tiles ───────────────────────────────────────────────────────────
 * A class that has already paid from this map cannot be unticked — see
 * `collection-lock.ts`. That is enforced on the server, but a tile that looks
 * exactly like its twelve neighbours and then refuses the save is a worse
 * experience than one that says so before it is clicked. Locked tiles stay
 * ticked, carry a padlock, and — the part that is easy to miss — survive Clear
 * All, which would otherwise be a single click that guarantees a failed save.
 */
export function ClassMapPicker<TValues extends FieldValues>({
  control,
  name,
  classes,
  disabled,
  legend = 'Map classes',
  description = 'Select the classes this applies to',
  selectAllLabel = 'Select all',
  emptyNote = 'This session has no classes yet. Add them under Academics, then come back.',
  lockedIds,
  lockedTitle = 'Already collected here — this cannot be unticked.',
  lockedNote,
}: {
  control: Control<TValues>;
  name: Path<TValues>;
  classes: ClassOption[];
  disabled?: boolean;
  legend?: string;
  description?: string;
  selectAllLabel?: string;
  emptyNote?: string;
  /** Ids that must stay ticked, whatever is clicked. */
  lockedIds?: string[];
  /** The tile's tooltip, in this list's own words. */
  lockedTitle?: string;
  /** Printed under the grid when anything is locked — the why, at length. */
  lockedNote?: ReactNode;
}) {
  const { field } = useController({ control, name });
  const selected: string[] = Array.isArray(field.value) ? field.value : [];
  const selectedSet = new Set(selected);
  const locked = new Set(lockedIds ?? []);
  const allOn = classes.length > 0 && selected.length === classes.length;

  /**
   * Locked means "cannot be REMOVED", not "cannot be touched".
   *
   * The distinction matters on the category list, where the lock only bites
   * once the map narrows: a locked category that is currently unticked is one
   * the reader has to be able to tick, because ticking it is the fix. Blocking
   * the click in both directions would leave them staring at the padlock that
   * is refusing their save with no way to satisfy it.
   */
  function toggle(id: string) {
    if (locked.has(id) && selectedSet.has(id)) return;
    field.onChange(
      selectedSet.has(id) ? selected.filter((value) => value !== id) : [...selected, id],
    );
  }

  /** Clear leaves the ticked locked ones behind; Select All is unaffected. */
  function toggleAll() {
    field.onChange(
      allOn
        ? classes
            .filter((option) => locked.has(option.id) && selectedSet.has(option.id))
            .map((option) => option.id)
        : classes.map((option) => option.id),
    );
  }

  return (
    <fieldset disabled={disabled} className="space-y-3">
      <legend className="text-sm font-semibold tracking-tight">
        <span className="inline-flex items-center gap-1">
          {legend}
          <FeeHelp iconOnly title={legend}>{description}</FeeHelp>
        </span>
      </legend>

      {classes.length === 0 ? (
        // Not an error — a session with no classes yet is an ordinary state, and
        // saying so beats an empty box that looks like a failed load.
        <p className="rounded-md border border-border bg-surface/60 px-4 py-6 text-center text-sm text-muted-foreground">
          {emptyNote}
        </p>
      ) : (
        <div className="space-y-2">
          <Tile label={selectAllLabel} checked={allOn} onToggle={toggleAll} emphasis />

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-fill-3">
            {classes.map((option) => (
              <Tile
                key={option.id}
                label={option.name}
                checked={selectedSet.has(option.id)}
                onToggle={() => toggle(option.id)}
                /* Painted as locked only while it is ticked. An unticked one is
                   a tile the reader still has to be able to click. */
                locked={locked.has(option.id) && selectedSet.has(option.id)}
                lockedTitle={lockedTitle}
              />
            ))}
          </div>

          {lockedNote && locked.size > 0 && (
            <p className="rounded-md border border-info/40 bg-info-subtle/50 px-3.5 py-2.5 text-xs leading-relaxed text-info-strong">
              {lockedNote}
            </p>
          )}
        </div>
      )}
    </fieldset>
  );
}

function Tile({
  label,
  checked,
  onToggle,
  emphasis,
  locked,
  lockedTitle,
}: {
  label: string;
  checked: boolean;
  onToggle: () => void;
  emphasis?: boolean;
  locked?: boolean;
  lockedTitle?: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      /* `aria-disabled`, not `disabled`. A disabled button leaves the keyboard's
         tab order, so somebody arrowing through thirteen classes would find one
         of them simply missing with no explanation anywhere they could reach.
         This one stays focusable and announces itself as locked. */
      aria-disabled={locked || undefined}
      title={locked ? lockedTitle : undefined}
      onClick={onToggle}
      className={cn(
        'flex items-center gap-2.5 rounded-md border px-3.5 py-2.5 text-left text-sm transition-colors',
        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        'disabled:cursor-not-allowed disabled:opacity-60',
        checked
          ? 'border-primary bg-primary-subtle text-primary-subtle-foreground'
          : 'border-border bg-surface/60 text-muted-foreground hover:bg-accent/50 hover:text-foreground',
        emphasis && 'font-medium',
        locked && 'cursor-not-allowed border-info/60 bg-info-subtle/60 text-info-strong',
      )}
    >
      <span
        className={cn(
          'flex size-5 shrink-0 items-center justify-center rounded-full border transition-colors',
          checked ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-background',
          locked && 'border-info bg-info text-info-foreground',
        )}
        aria-hidden
      >
        {checked && <Check className="size-3" />}
      </span>
      <span className="truncate">{label}</span>
      {locked && (
        <>
          <Lock className="ml-auto size-3.5 shrink-0" aria-hidden />
          <span className="sr-only">— {lockedTitle}</span>
        </>
      )}
    </button>
  );
}
