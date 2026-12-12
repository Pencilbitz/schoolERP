'use client';

import {
  BadgeCheck,
  BookOpenCheck,
  Loader2,
  ReceiptText,
  Search,
  Users,
} from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { globalSearch } from '@/features/search/actions';
import type { SearchKind, SearchResult } from '@/types/database';

export const KIND_META: Record<SearchKind, { label: string; icon: typeof Users }> = {
  student: { label: 'Students', icon: Users },
  staff: { label: 'Staff', icon: BadgeCheck },
  enquiry: { label: 'Admissions', icon: BookOpenCheck },
  receipt: { label: 'Receipts', icon: ReceiptText },
};

export const KIND_ORDER: SearchKind[] = ['student', 'staff', 'enquiry', 'receipt'];

/** Wait this long after the last keystroke before asking the server. */
const DEBOUNCE_MS = 200;

/**
 * The record lookup behind both search surfaces — this palette and the rail's
 * search panel — so the two cannot disagree about when to ask, how long to
 * wait, or which answer wins a race.
 *
 * `results` is derived rather than cleared by an effect: a query too short to
 * search shows nothing, not stale results from the previous one.
 */
export function useRecordSearch(query: string) {
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);

  // Guards against a slow early request overwriting a fast later one.
  const requestId = useRef(0);

  const trimmed = query.trim();
  const active = trimmed.length >= 2;

  useEffect(() => {
    if (!active) return;

    const id = ++requestId.current;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      const result = await globalSearch(trimmed);
      // A stale response must not clobber a newer one.
      if (id !== requestId.current) return;

      setResults(result.ok ? result.data : []);
      setLoading(false);
    }, DEBOUNCE_MS);

    return () => window.clearTimeout(timer);
  }, [trimmed, active]);

  return { trimmed, active, results: active ? results : [], busy: active && loading };
}

export function GlobalSearch() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const { trimmed, active, results: visible, busy } = useRecordSearch(query);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'k' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setOpen((previous) => !previous);
      }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  function go(url: string) {
    setOpen(false);
    setQuery('');
    router.push(url);
  }

  const grouped = KIND_ORDER.map((kind) => ({
    kind,
    items: visible.filter((result) => result.kind === kind),
  })).filter((group) => group.items.length > 0);

  return (
    <>
      {/*
        One dialog, two triggers, and the second one is not a nicety.

        Below `sm` the field does not fit beside the school name, so the header
        used to wrap the whole control in `hidden sm:block` — which did not
        collapse search to an icon, it deleted search from every phone. A palette
        reachable only by ⌘K is a palette no phone has. The icon button is the
        same dialog, opened the same way, in the space one button costs.
      */}
      <Button
        variant="ghost"
        size="icon"
        onClick={() => setOpen(true)}
        aria-label="Search"
        className="shrink-0 sm:hidden"
      >
        <Search className="size-5" aria-hidden />
      </Button>

      {/* A button, not an input: the palette is the search, so there is one
          search surface and one keyboard path rather than two to keep in sync.
          It is drawn as a field, because that is what it stands for. */}
      <Button
        variant="outline"
        onClick={() => setOpen(true)}
        className="hidden h-9 w-56 justify-start gap-2 border-input bg-background px-2.5 font-normal text-muted-foreground shadow-none transition-colors hover:border-primary/40 hover:bg-background hover:text-foreground sm:flex lg:w-64"
      >
        <Search className="size-4 shrink-0" aria-hidden />
        <span className="truncate">Search…</span>
        <kbd className="ml-auto inline-flex h-5 shrink-0 items-center rounded-sm border border-border bg-surface px-1.5 font-mono text-[0.625rem] text-muted-foreground">
          ⌘K
        </kbd>
      </Button>

      {/*
        `shouldFilter={false}`: the results are already filtered and ranked by
        the database, where an exact admission-number hit outranks a fuzzy name
        match. Left on, cmdk would re-score them against the raw input and — since
        each item's `value` is an id rather than its title — discard them all.
      */}
      <CommandDialog
        open={open}
        onOpenChange={setOpen}
        title="Search"
        description="Find students, staff, enquiries and receipts"
        commandProps={{ shouldFilter: false }}
      >
        <CommandInput
          placeholder="Search students, staff, enquiries, receipts…"
          value={query}
          onValueChange={setQuery}
        />
        <CommandList>
          {busy && (
            <div className="flex items-center justify-center py-6">
              <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />
            </div>
          )}

          {!busy && active && grouped.length === 0 && (
            <CommandEmpty>No matches for “{trimmed}”.</CommandEmpty>
          )}

          {!busy && !active && (
            <div className="px-4 py-6 text-center text-sm text-muted-foreground">
              Type at least two characters. Only records you have permission to see are searched.
            </div>
          )}

          {grouped.map((group) => {
            const { label, icon: Icon } = KIND_META[group.kind];
            return (
              <CommandGroup key={group.kind} heading={label}>
                {group.items.map((item) => (
                  <CommandItem
                    key={`${item.kind}-${item.id}`}
                    value={`${item.kind}-${item.id}`}
                    onSelect={() => go(item.url)}
                  >
                    <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <div className="min-w-0 flex-1">
                      <p className="truncate">{item.title}</p>
                      {item.subtitle && (
                        <p className="truncate text-xs text-muted-foreground">{item.subtitle}</p>
                      )}
                    </div>
                    {item.meta && (
                      <span className="shrink-0 font-mono text-xs text-muted-foreground">
                        {item.meta}
                      </span>
                    )}
                  </CommandItem>
                ))}
              </CommandGroup>
            );
          })}
        </CommandList>
      </CommandDialog>
    </>
  );
}
