'use client';

import { useState } from 'react';

import { Search } from '@/components/icons';
import { Tickable } from '@/components/shared/board-atoms';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

/**
 * A multi-select that is a list of ticks rather than a dropdown, with a search
 * box once the list is long enough to need one.
 *
 * ── Why not a `<select multiple>` or a combobox ────────────────────────────
 * Because the thing being chosen is small, known and comparative. A school has
 * six departments and a dozen classes, and the question — "which of these work
 * this queue" — is answered by looking at all of them at once. A dropdown hides
 * the list behind a click and shows the answer as a comma-joined string the
 * reader then has to parse back.
 *
 * ── And why the search appears only past a threshold ───────────────────────
 * Four departments do not need searching, and a box above them is one more
 * control to read past. A hundred and forty staff do. The box appears at eight,
 * which is roughly where scanning stops being faster than typing.
 *
 * `Tickable` is the shared atom the roles editor and the subject mapping already
 * use for exactly this, so the gesture is one people have met. It is a `button`
 * with `role="checkbox"` and NOT a `<Checkbox>` inside a `<label>` — that
 * combination freezes the page in this codebase, because the label re-dispatches
 * the click onto the control and the two bounce indefinitely.
 */
const SEARCHABLE_FROM = 8;

export function PickList({
  label,
  hint,
  empty,
  options,
  selected,
  onToggle,
  disabled,
}: {
  label: string;
  hint?: string;
  empty: string;
  options: { value: string; label: string }[];
  selected: string[];
  onToggle: (value: string) => void;
  /**
   * Greyed and inert, with the reason in `hint`.
   *
   * Rendered rather than hidden: a picker that vanishes when a switch above it
   * moves leaves the reader wondering whether they imagined it, and "this does
   * not apply here" is a more useful sentence than an absence.
   */
  disabled?: boolean;
}) {
  const [query, setQuery] = useState('');

  const term = query.trim().toLowerCase();
  const matches = term
    ? options.filter((option) => option.label.toLowerCase().includes(term))
    : options;

  /*
   * A ticked option that the search has filtered out is still shown, pinned
   * above the matches.
   *
   * Otherwise typing "acc" makes the four people already chosen disappear, and
   * the reader — who can no longer see them — reasonably concludes the search
   * cleared their selection and starts again. A selection you cannot see is a
   * selection you do not trust.
   */
  const hidden = term
    ? options.filter(
        (option) => selected.includes(option.value) && !matches.includes(option),
      )
    : [];

  const shown = [...hidden, ...matches];

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <p className="text-sm font-medium">{label}</p>
        {selected.length > 0 && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => selected.forEach(onToggle)}
            className="text-xs text-muted-foreground underline-offset-2 hover:underline disabled:no-underline"
          >
            {selected.length} selected — clear
          </button>
        )}
      </div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}

      {options.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-3 py-3 text-center text-xs text-muted-foreground">
          {empty}
        </p>
      ) : (
        <div className={cn('space-y-1.5', disabled && 'pointer-events-none opacity-50')}>
          {options.length >= SEARCHABLE_FROM && (
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={`Search ${label.toLowerCase()}…`}
                aria-label={`Search ${label}`}
                // A space-free hook for the driver. Every natural selector for
                // this input — its aria-label, its placeholder — contains a
                // space, and the driver splits its argument on whitespace, so a
                // test aiming at it silently types into the form instead and the
                // filter looks broken when it is not.
                data-picklist-search
                className="h-8 pl-8 text-sm"
              />
            </div>
          )}

          {/* Capped height with its own scroll: a school with a hundred staff
              must not push the Save button off the bottom of the form. */}
          <div className="max-h-44 overflow-y-auto rounded-lg border border-border p-1">
            {shown.length === 0 ? (
              <p className="px-2 py-3 text-center text-xs text-muted-foreground">
                Nothing matches “{query.trim()}”.
              </p>
            ) : (
              <div className="grid gap-0.5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-fill-3">
                {shown.map((option) => (
                  <Tickable
                    key={option.value}
                    on={selected.includes(option.value)}
                    disabled={disabled}
                    onToggle={() => onToggle(option.value)}
                  >
                    <span className="min-w-0 truncate text-sm">{option.label}</span>
                  </Tickable>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
