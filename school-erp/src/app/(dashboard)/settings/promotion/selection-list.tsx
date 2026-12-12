'use client';

import { Search, X } from '@/components/icon-set';
import { useState, type ReactNode } from 'react';

import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { initials } from '@/lib/format';
import { cn } from '@/lib/utils';

export interface SelectableStudent {
  id: string;
  name: string;
  /** The line under the name — admission number, class, section, a reason. */
  meta: string;
}

/** How `meta` is joined by every panel, and so how it is taken apart again. */
const META_SEPARATOR = ' · ';

/**
 * Tick-many-or-act-on-one, shared by all three promotion tabs.
 *
 * Promoting, clearing and undoing differ in the verb, not the shape: the same
 * class list, ticked the same way, with the same per-row escape hatch for the
 * one child whose case is not the class's case. Building them from one list
 * means the single-child path can never quietly do something different from the
 * bulk path — they send the same call with one id instead of forty.
 *
 * A row is a label, so the whole strip is the hit target rather than a 16px
 * box: forty children get unticked with the cursor roughly where the eye
 * already is. The initials chip is not decoration — it is what lets you find
 * your place again after scrolling a list of names that all start "Kumar".
 */
export function SelectionList({
  rows,
  isSelected,
  onToggle,
  rowAction,
  rowBadge,
}: {
  rows: SelectableStudent[];
  isSelected: (id: string) => boolean;
  onToggle: (id: string, checked: boolean) => void;
  /** The one-child button, rendered at the end of each row. */
  rowAction?: (row: SelectableStudent) => ReactNode;
  rowBadge?: (row: SelectableStudent) => ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
      <ul className="divide-y divide-border">
        {rows.map((row) => {
          const selected = isSelected(row.id);
          const parts = row.meta ? row.meta.split(META_SEPARATOR).filter(Boolean) : [];

          return (
            <li
              key={row.id}
              data-selected={selected || undefined}
              className={cn(
                'flex items-center gap-3 px-3 py-2 transition-colors',
                selected ? 'bg-primary-subtle/35' : 'hover:bg-accent/40',
              )}
            >
              <Checkbox
                id={`pick-${row.id}`}
                checked={selected}
                onCheckedChange={(value) => onToggle(row.id, Boolean(value))}
                aria-label={`Select ${row.name}`}
              />

              <label
                htmlFor={`pick-${row.id}`}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-0.5"
              >
                <span
                  aria-hidden
                  className={cn(
                    'flex size-8 shrink-0 items-center justify-center rounded-md text-[0.6875rem] font-semibold tracking-wide transition-colors',
                    selected
                      ? 'bg-primary-subtle text-primary-subtle-foreground'
                      : 'bg-muted text-muted-foreground',
                  )}
                >
                  {initials(row.name)}
                </span>

                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{row.name}</span>
                  {parts.length > 0 && (
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
                      {parts.map((part, index) => (
                        <span key={`${row.id}-meta-${index}`} className="flex items-center gap-1.5">
                          {index > 0 && (
                            <span className="text-border select-none" aria-hidden>
                              ·
                            </span>
                          )}
                          <span className="truncate">{part}</span>
                        </span>
                      ))}
                    </span>
                  )}
                </span>
              </label>

              {rowBadge?.(row)}
              {rowAction?.(row)}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * The select-all tick, the running count, the name search and the bulk button.
 *
 * Sticky, because the button that acts on the selection has to stay reachable
 * from row two hundred of a register — scrolling back to the top to press
 * "Clear 40" is how a half-made selection gets abandoned.
 */
export function SelectionHeader({
  total,
  selectedCount,
  onToggleAll,
  search,
  onSearchChange,
  searchPlaceholder = 'Search by name or admission number…',
  unfilteredTotal,
  children,
}: {
  total: number;
  selectedCount: number;
  onToggleAll: (checked: boolean) => void;
  /** Omit both search props to render the toolbar without a search field. */
  search?: string;
  onSearchChange?: (value: string) => void;
  searchPlaceholder?: string;
  /** How many rows there are before the search narrowed them. */
  unfilteredTotal?: number;
  /** The bulk button, and anything it needs beside it. */
  children?: ReactNode;
}) {
  const filtered = unfilteredTotal !== undefined && unfilteredTotal > total;

  return (
    <div className="sticky top-2 z-20 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card border border-card-border bg-card/95 shadow-[var(--card-shadow)] px-3 py-2 backdrop-blur supports-[backdrop-filter]:bg-card/85">
      <div className="flex items-center gap-2">
        <Checkbox
          checked={
            total > 0 && selectedCount === total
              ? true
              : selectedCount === 0
                ? false
                : 'indeterminate'
          }
          onCheckedChange={(value) => onToggleAll(Boolean(value))}
          aria-label="Select all students"
        />
        <span className="text-sm whitespace-nowrap">
          <span className="font-semibold tabular-nums">{selectedCount}</span>
          <span className="text-muted-foreground"> of {total} selected</span>
        </span>
        {filtered && (
          <span className="hidden text-xs text-muted-foreground sm:inline">
            (filtered from {unfilteredTotal})
          </span>
        )}
      </div>

      {onSearchChange && (
        <div className="relative min-w-[10rem] flex-1 sm:max-w-xs">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={search ?? ''}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder={searchPlaceholder}
            aria-label="Search students"
            className="h-8 pr-8 pl-8 text-sm"
          />
          {search && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Clear search"
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          )}
        </div>
      )}

      <div className="ml-auto flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

/** Case-insensitive match over the name and everything on the meta line. */
export function matchesSearch(row: SelectableStudent, term: string): boolean {
  const needle = term.trim().toLowerCase();
  if (!needle) return true;
  return `${row.name} ${row.meta}`.toLowerCase().includes(needle);
}

/**
 * Which rows are ticked.
 *
 * `null` means "all of them", which is not the same as a set holding every id:
 * a class that is promoted wholesale should stay wholesale as the list loads,
 * and seeding a set from data would need an effect that re-ticks children the
 * user has just unticked. Deriving from `null` costs no render and cannot
 * fight the user.
 *
 * `resetKey` is whatever change should drop the selection — a different class,
 * a different session. Comparing it during render rather than in an effect is
 * the pattern React documents for state derived from props, and it means the
 * list never paints one frame with the previous class's ticks.
 *
 * `ids` is what is ON SCREEN, so a search narrows what the bulk button acts on
 * to what the person doing the ticking can actually see. The count beside the
 * button says the same number, and so does the confirmation.
 */
export function useRowSelection(
  ids: string[],
  resetKey: string,
  { allByDefault = false }: { allByDefault?: boolean } = {},
) {
  const initial = () => (allByDefault ? null : new Set<string>());

  const [selected, setSelected] = useState<Set<string> | null>(initial);
  const [lastKey, setLastKey] = useState(resetKey);

  if (lastKey !== resetKey) {
    setLastKey(resetKey);
    setSelected(initial());
  }

  // Always intersected with what is actually on screen, so ids left behind by a
  // refetch — the children just promoted, just cleared — cannot be re-submitted.
  const selectedIds = selected === null ? ids : ids.filter((id) => selected.has(id));

  function isSelected(id: string) {
    return selected === null || selected.has(id);
  }

  function toggle(id: string, checked: boolean) {
    setSelected((current) => {
      const next = new Set(current ?? ids);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function toggleAll(checked: boolean) {
    setSelected(checked ? null : new Set());
  }

  function clear() {
    setSelected(new Set());
  }

  return { selectedIds, isSelected, toggle, toggleAll, clear };
}
