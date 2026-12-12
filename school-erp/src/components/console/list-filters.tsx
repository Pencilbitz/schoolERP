'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useMemo } from 'react';

import { ArrowDownUp, Check, Filter, ListFilter, Search, X } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';

/* -------------------------------------------------------------------------- */
/* URL-backed list state                                                       */
/* -------------------------------------------------------------------------- */

/**
 * List state lives in the URL, not in component state.
 *
 * That is what makes a filtered console list shareable in a ticket, survivable
 * across a refresh, and correct when an operator uses the back button. It also
 * means the server component can read the same values and filter there, so a
 * 5,000-row table never has to reach the browser.
 */
export function useListQuery() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();

  const get = useCallback((key: string) => searchParams.get(key) ?? '', [searchParams]);

  const setMany = useCallback(
    (updates: Record<string, string | null>) => {
      const next = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(updates)) {
        if (value === null || value === '' || value === 'all') next.delete(key);
        else next.set(key, value);
      }
      // Any filter change resets paging — page 4 of a different result set is
      // never what the operator meant.
      next.delete('page');
      const query = next.toString();
      startTransition(() => router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false }));
    },
    [pathname, router, searchParams],
  );

  const set = useCallback((key: string, value: string | null) => setMany({ [key]: value }), [setMany]);

  const clearAll = useCallback(() => {
    startTransition(() => router.replace(pathname, { scroll: false }));
  }, [pathname, router]);

  return { get, set, setMany, clearAll, pending, searchParams };
}

/* -------------------------------------------------------------------------- */
/* Definitions                                                                 */
/* -------------------------------------------------------------------------- */

export interface FilterOption {
  value: string;
  label: string;
  count?: number;
}

export interface FilterDef {
  key: string;
  label: string;
  /** Label used on the active chip, if shorter than `label`. */
  chipLabel?: string;
  /**
   * What the unfiltered option says.
   *
   * It used to be `All ${label.toLowerCase()}`, which produced "All status",
   * "All plan" and "All cadence" — three filters that read like broken English
   * on the busiest screens in the console. Give it a real phrase instead.
   */
  allLabel?: string;
  options: FilterOption[];
}

export interface SavedView {
  key: string;
  label: string;
  description?: string;
  /** Query params this view applies. Empty object = the unfiltered default. */
  params: Record<string, string>;
}

/* -------------------------------------------------------------------------- */
/* Saved views                                                                 */
/* -------------------------------------------------------------------------- */

export function SavedViews({ views, className }: { views: SavedView[]; className?: string }) {
  const { searchParams, setMany, clearAll } = useListQuery();

  const activeKey = useMemo(() => {
    const current = Object.fromEntries(searchParams.entries());
    delete current.page;
    delete current.q;

    return views.find((view) => {
      const viewKeys = Object.keys(view.params);
      const currentKeys = Object.keys(current);
      if (viewKeys.length !== currentKeys.length) return false;
      return viewKeys.every((key) => current[key] === view.params[key]);
    })?.key;
  }, [searchParams, views]);

  return (
    <div className={cn('flex flex-wrap items-center gap-1', className)}>
      <ListFilter className="mr-1 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      {views.map((view) => {
        const active = view.key === activeKey;
        return (
          <button
            key={view.key}
            type="button"
            title={view.description}
            aria-pressed={active}
            onClick={() =>
              Object.keys(view.params).length === 0 ? clearAll() : applyView(setMany, views, view)
            }
            className={cn(
              'rounded-full px-3 py-1 text-xs font-medium transition-colors',
              'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              active
                ? 'bg-primary text-primary-foreground'
                : 'bg-muted text-muted-foreground hover:bg-accent hover:text-accent-foreground',
            )}
          >
            {view.label}
          </button>
        );
      })}
    </div>
  );
}

/** Applying a view clears every param the other views own, then sets its own. */
function applyView(
  setMany: (updates: Record<string, string | null>) => void,
  views: SavedView[],
  view: SavedView,
) {
  const ownedKeys = new Set(views.flatMap((v) => Object.keys(v.params)));
  const updates: Record<string, string | null> = {};
  for (const key of ownedKeys) updates[key] = null;
  Object.assign(updates, view.params);
  setMany(updates);
}

/* -------------------------------------------------------------------------- */
/* Filter bar                                                                  */
/* -------------------------------------------------------------------------- */

interface FilterBarProps {
  filters: FilterDef[];
  searchPlaceholder?: string;
  /** Rendered at the end of the control row (column options, export…). */
  trailing?: React.ReactNode;
  className?: string;
}

export function FilterBar({
  filters,
  searchPlaceholder = 'Search…',
  trailing,
  className,
}: FilterBarProps) {
  const { get, set, clearAll, pending } = useListQuery();

  const activeChips = useMemo(
    () =>
      filters
        .map((filter) => {
          const value = get(filter.key);
          if (!value || value === 'all') return null;
          const option = filter.options.find((o) => o.value === value);
          return {
            key: filter.key,
            label: filter.chipLabel ?? filter.label,
            value: option?.label ?? value,
          };
        })
        .filter((chip): chip is { key: string; label: string; value: string } => chip !== null),
    [filters, get],
  );

  const query = get('q');
  const hasActive = activeChips.length > 0 || query.length > 0;

  return (
    <div className={cn('space-y-2', className)}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:max-w-xs">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            defaultValue={query}
            onChange={(event) => set('q', event.target.value)}
            placeholder={searchPlaceholder}
            className="pl-9"
            aria-label={searchPlaceholder}
          />
        </div>

        {filters.map((filter) => (
          <Select
            key={filter.key}
            value={get(filter.key) || 'all'}
            onValueChange={(value) => set(filter.key, value)}
          >
            <SelectTrigger size="sm" className="w-auto min-w-[8.5rem]" aria-label={filter.label}>
              <Filter className="size-3.5 text-muted-foreground" aria-hidden />
              {/* Same reason as `SortSelect` below: the value slot is empty
                  until the menu has been opened once. */}
              <SelectValue placeholder={filter.label}>
                {selectedLabel(filter, get(filter.key))}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">
                {filter.allLabel ?? `All ${filter.label.toLowerCase()}`}
              </SelectItem>
              {filter.options.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  <span className="flex w-full items-center gap-2">
                    <span className="flex-1">{option.label}</span>
                    {option.count !== undefined && (
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {option.count}
                      </span>
                    )}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ))}

        <div className="ml-auto flex items-center gap-2">
          {pending && <span className="text-xs text-muted-foreground">Updating…</span>}
          {trailing}
        </div>
      </div>

      {hasActive && (
        <div className="flex flex-wrap items-center gap-1.5">
          {query && (
            <Chip label="Search" value={query} onClear={() => set('q', null)} />
          )}
          {activeChips.map((chip) => (
            <Chip
              key={chip.key}
              label={chip.label}
              value={chip.value}
              onClear={() => set(chip.key, null)}
            />
          ))}
          <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={clearAll}>
            Clear all
          </Button>
        </div>
      )}
    </div>
  );
}

/** What the trigger shows: the chosen option, or the unfiltered phrase. */
function selectedLabel(filter: FilterDef, value: string): string {
  if (!value || value === 'all') return filter.allLabel ?? `All ${filter.label.toLowerCase()}`;
  return filter.options.find((option) => option.value === value)?.label ?? value;
}

function Chip({
  label,
  value,
  onClear,
}: {
  label: string;
  value: string;
  onClear: () => void;
}) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border bg-card py-0.5 pr-1 pl-2 text-xs">
      <span className="text-muted-foreground">{label}:</span>
      <span className="font-medium">{value}</span>
      <button
        type="button"
        onClick={onClear}
        aria-label={`Clear ${label} filter`}
        className="rounded-full p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <X className="size-3" aria-hidden />
      </button>
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* Sort                                                                        */
/* -------------------------------------------------------------------------- */

export interface SortOption {
  value: string;
  label: string;
}

/**
 * How a console list is ordered.
 *
 * Every list screen had its own bare `<select>` for this — a native control
 * sitting beside three Radix ones, with a different height, a different arrow
 * and a different focus ring, and no word in front of it saying what the
 * dropdown was FOR. One component now, labelled, so "Newest first" cannot be
 * misread as another filter.
 */
export function SortSelect({
  value,
  onChange,
  options,
  label = 'Sort by',
}: {
  value: string;
  onChange: (value: string) => void;
  options: SortOption[];
  label?: string;
}) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="hidden text-xs text-muted-foreground sm:inline">{label}</span>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger size="sm" className="w-auto min-w-[9rem]" aria-label={label}>
          <ArrowDownUp className="size-3.5 text-muted-foreground" aria-hidden />
          {/* The label is passed as children, never left to `<SelectValue />`
              alone: with this Radix build nothing registers in the value slot
              until the menu has been opened once, so a controlled select paints
              an EMPTY trigger on first render. See [[select-trigger-renders-blank]].
              That quirk is the reason each of these was a bare `<select>`. */}
          <SelectValue>{options.find((o) => o.value === value)?.label ?? label}</SelectValue>
        </SelectTrigger>
        <SelectContent align="end">
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Result count                                                                */
/* -------------------------------------------------------------------------- */

/**
 * How many rows the filters left.
 *
 * Silent when nothing is filtered out, because the table's own pager already
 * says "Showing 1–3 of 3" and two different sentences counting the same three
 * rows, one above the table and one below it, is how a list stops being
 * trusted.
 */
export function ResultCount({
  shown,
  total,
  noun,
}: {
  shown: number;
  total: number;
  noun: string;
}) {
  if (shown >= total) return null;
  return (
    <span className="text-xs text-muted-foreground">
      <span className="font-medium text-foreground">{shown}</span> of {total} {noun} match
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* Bulk action bar                                                             */
/* -------------------------------------------------------------------------- */

export interface BulkAction {
  key: string;
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
  tone?: 'default' | 'destructive';
  disabled?: boolean;
}

/**
 * Floats above the page while rows are selected.
 *
 * Anchored to the viewport rather than the table so it stays reachable on a
 * long list — the operator should never scroll back up to act on a selection.
 */
export function BulkActionBar({
  count,
  actions,
  onAction,
  onClear,
  pendingKey,
}: {
  count: number;
  actions: BulkAction[];
  onAction: (key: string) => void;
  onClear: () => void;
  pendingKey?: string | null;
}) {
  if (count === 0) return null;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-4">
      <div className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-lg border bg-popover px-3 py-2 shadow-lg">
        <span className="inline-flex items-center gap-1.5 pr-1 text-sm">
          <Check className="size-4 text-primary-strong" aria-hidden />
          <span className="font-medium tabular-nums">{count}</span>
          <span className="text-muted-foreground">selected</span>
        </span>

        <span className="h-5 w-px bg-border" aria-hidden />

        {actions.map((action) => {
          const Icon = action.icon;
          return (
            <Button
              key={action.key}
              size="sm"
              variant={action.tone === 'destructive' ? 'destructive' : 'outline'}
              disabled={action.disabled || pendingKey === action.key}
              onClick={() => onAction(action.key)}
            >
              {Icon && <Icon className="size-4" />}
              {action.label}
            </Button>
          );
        })}

        <Button variant="ghost" size="sm" onClick={onClear}>
          Clear
        </Button>
      </div>
    </div>
  );
}
