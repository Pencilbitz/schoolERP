'use client';

import { FeeHelp } from '@/features/fees/ui/fee-help';
import { Search, X } from '@/components/icons';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { asDuesView } from '@/features/fees/collect-views';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';

/**
 * The counter's filter bar.
 *
 * ── Why the filters are in the URL ──────────────────────────────────────────
 * A clerk works a class at a time — "II-A, all of them, one after another" —
 * and after every receipt the browser comes back to this list. If the filters
 * lived in component state they would reset on that return and the clerk would
 * re-pick the class twenty-two times a morning. In the URL they survive the
 * round trip, and the view can be sent to somebody else as a link.
 *
 * ── Why the search box submits rather than filtering as you type ────────────
 * Every keystroke here is a database query against the whole roll. The name is
 * typed while a parent says it, so the useful moment is when they stop talking,
 * not on the "S" of "Sundaram".
 *
 * ── Why it is two rows, and no longer three ─────────────────────────────────
 * Search owns the first row: it is the thing used at a window with a parent
 * waiting. The narrowing controls sit under it in one line, each showing its
 * own value.
 *
 * There used to be a third row restating those values as removable chips, back
 * when the controls were stacked under visible labels and a set filter was easy
 * to miss. It is gone: every control now reads as a sentence — "Class II",
 * "Section A", "Defaulters" — so the chips were the same six words twice, and
 * the commonest confusion they were built for (an empty table caused by a
 * filter set ten minutes ago) is answered by one "Clear all" that appears only
 * when something is actually applied.
 *
 * ── Why the academic year may be absent ─────────────────────────────────────
 * `/fees/collect` puts the year on the list itself, where the roll it scopes
 * is, rather than in with the narrowing controls. Pass `sessions` to get the
 * dropdown here — `/fees/waivers/new` still does — and omit it when the screen
 * carries its own.
 */

export interface ClassOption {
  id: string;
  name: string;
  sections: { id: string; name: string }[];
}

const ALL = '__all__';

export function CollectFilters({
  sessions,
  classes,
}: {
  sessions?: { id: string; name: string }[];
  classes: ClassOption[];
}) {
  const router = useRouter();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [term, setTerm] = useState(params.get('q') ?? '');
  const box = useRef<HTMLInputElement>(null);

  /**
   * `/` puts the cursor in the search box.
   *
   * This is a screen somebody sits at for a morning, and the gesture between
   * two payments is always the same: hear a name, type it. Reaching for the
   * mouse to click into a box you are about to type into is the one piece of
   * friction that repeats forty times a day, and every list a clerk already
   * uses — mail, a browser, a spreadsheet — answers `/` this way.
   *
   * It stands down when the keystroke belongs to something else: a `/` typed
   * into any field is a slash, and a modified one is a browser shortcut. Both
   * checks are the difference between a shortcut and a screen that eats
   * "2024/117" when it is typed into the box it just stole focus for.
   */
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
      // `instanceof`, not a cast: a real keystroke always targets an element,
      // but the listener is on `window` and anything may dispatch at it — a
      // synthetic event whose target is the window itself would otherwise call
      // `closest` on something that has no such method and throw inside a
      // global key handler.
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest('input, textarea, select, [contenteditable="true"]')
      ) {
        return;
      }
      event.preventDefault();
      box.current?.focus();
      box.current?.select();
    }

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /**
   * A clerk who arrives with nothing chosen is about to type a name.
   *
   * This screen is opened a thousand times a day and the first gesture after
   * arriving is always the same one — hear a name, type it. `/` already exists
   * for the clerk who knows it, but the cursor being in the box on arrival is
   * the version nobody has to learn, and it removes a mouse trip from every
   * visit that starts with a search.
   *
   * Deliberately NOT unconditional. A clerk who came back from a receipt is
   * working a class off the roll below, not searching — and stealing focus
   * there would move the page to the top of the form and swallow the first
   * key of a `/` or a Page Down. So it fires only on the arrival that has no
   * search and no class: the empty screen, where the box is the only thing to
   * use. `preventScroll` keeps even that focus from jumping the viewport.
   */
  useEffect(() => {
    // Read here rather than in render scope: this is a question asked once, on
    // arrival, and a binding outside the effect would read as one the screen
    // keeps answering as the clerk narrows.
    if (params.get('q') || params.get('class')) return;
    box.current?.focus({ preventScroll: true });
    // Once, on arrival. Re-running as the clerk narrows would pull the cursor
    // out of whatever they moved it to.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sessionId = params.get('session') ?? ALL;
  const classId = params.get('class') ?? ALL;
  const sectionId = params.get('section') ?? ALL;
  const status = params.get('status') === 'inactive' ? 'inactive' : 'active';
  const dues = asDuesView(params.get('dues') ?? undefined);

  const klass = classes.find((row) => row.id === classId);
  const sections = klass?.sections ?? [];
  const query = params.get('q') ?? '';

  const narrowed =
    Boolean(query) ||
    classId !== ALL ||
    sectionId !== ALL ||
    dues !== 'all' ||
    status === 'inactive' ||
    (Boolean(sessions) && sessionId !== ALL);

  function push(mutate: (next: URLSearchParams) => void) {
    const next = new URLSearchParams(params.toString());
    mutate(next);
    // Any change to what is being listed invalidates which page of it we were on.
    next.delete('page');
    startTransition(() => router.push(`?${next.toString()}`));
  }

  function setParam(key: string, value: string | null) {
    push((next) => {
      if (value && value !== ALL) next.set(key, value);
      else next.delete(key);
      // A section belongs to a class. Changing the class leaves the old section
      // filtering a list it cannot appear in, which shows an empty table with
      // no visible reason.
      // A class belongs to a year in the same way.
      if (key === 'session') next.delete('class');
      if (key === 'class' || key === 'session') {
        next.delete('section');
        // Balances are only loaded for a chosen class, so "Defaulters" with no
        // class is a filter that can only ever empty the list.
        if (key === 'session' || !value || value === ALL) next.delete('dues');
      }
    });
  }

  function clearAll() {
    setTerm('');
    push((next) => {
      for (const key of ['q', 'session', 'class', 'section', 'dues', 'status']) next.delete(key);
    });
  }

  return (
    <form
      className="surface-card min-w-0"
      onSubmit={(event) => {
        event.preventDefault();
        setParam('q', term.trim() || null);
      }}
    >
      <div className="space-y-2.5 px-4 py-3 sm:px-5">
        <div className="flex items-center gap-1">
          <label htmlFor="fee-student-search" className="text-sm font-medium">
            Search students
          </label>
          <FeeHelp iconOnly title="Student search">
            Type the student&apos;s name, admission number or parent&apos;s name. Choose a class or section to see a shorter list.
          </FeeHelp>
        </div>
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <input
            id="fee-student-search"
            ref={box}
            type="search"
            value={term}
            onChange={(event) => setTerm(event.target.value)}
            aria-keyshortcuts="/"
            placeholder="Name or admission number"
            className="h-12 w-full rounded-md border border-input bg-background pr-32 pl-9 text-sm shadow-xs focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden"
          />
          <div className="absolute top-1/2 right-1.5 flex -translate-y-1/2 items-center gap-1">
            {/* The shortcut, shown rather than documented. It hides the moment
                there is something typed, where the Clear button needs the room
                and the hint has already been taken up. */}
            {!term && (
              <kbd className="pointer-events-none hidden h-5 items-center rounded border border-border bg-muted px-1.5 font-mono text-[0.65rem] text-muted-foreground sm:inline-flex">
                /
              </kbd>
            )}
            {term && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => {
                  setTerm('');
                  if (query) setParam('q', null);
                }}
              >
                <X className="size-4" aria-hidden />
                <span className="sr-only">Clear the search</span>
              </Button>
            )}
            <Button type="submit" size="sm" className="min-h-10">
              Search
            </Button>
          </div>
        </div>
      </div>

      {/* One line of narrowing controls. No labels above them: each trigger
          already says what it is holding — "All classes", "Class II",
          "Defaulters" — and a label repeating that doubled the height of the
          bar for no reading. */}
      <div className="flex flex-wrap items-center gap-2 border-t border-border bg-muted/25 px-4 py-3 sm:px-5">
        {sessions && (
          <Select value={sessionId} onValueChange={(value) => setParam('session', value)}>
            <SelectTrigger size="sm" className="min-h-10 w-44 max-w-full" aria-label="School year">
              {/* The label is passed in rather than read back off the selected
                  item: Radix fills `SelectValue` when a `SelectItem` mounts,
                  and the items live inside `SelectContent`, which stays
                  unmounted until the select is opened — so a trigger left to
                  fill itself renders blank on first paint. */}
              <SelectValue>
                {sessions.find((row) => row.id === sessionId)?.name ?? 'All years'}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All years</SelectItem>
              {sessions.map((session) => (
                <SelectItem key={session.id} value={session.id}>
                  {session.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        <Select value={classId} onValueChange={(value) => setParam('class', value)}>
          <SelectTrigger size="sm" className="min-h-10 w-40 max-w-full" aria-label="Class">
            <SelectValue>{klass?.name ?? 'All classes'}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All classes</SelectItem>
            {classes.map((row) => (
              <SelectItem key={row.id} value={row.id}>
                {row.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={sectionId}
          onValueChange={(value) => setParam('section', value)}
          // Sections are per class, so there is nothing truthful to offer until
          // one is picked.
          disabled={classId === ALL}
        >
          <SelectTrigger size="sm" className="min-h-10 w-36 max-w-full" aria-label="Section">
            <SelectValue>
              {sections.find((row) => row.id === sectionId)?.name
                ? `Section ${sections.find((row) => row.id === sectionId)!.name}`
                : 'All sections'}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All sections</SelectItem>
            {sections.map((section) => (
              <SelectItem key={section.id} value={section.id}>
                {section.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {/*
          The balance filter is NOT here any more.
          It was a fifth dropdown reading "Any balance" — a control whose state
          was a word inside a closed select and whose options said nothing about
          how many rows each one held. It is now a strip of coloured counts on
          the roll's own header, over the rows it filters, where the answer to
          "who in II-A hasn't paid" is readable before anything is clicked. It
          still writes the same `?dues=` parameter, which is why `dues` is still
          read above: `Clear all` has to stay lit, and has to clear it, while a
          narrowing set from the strip is in force.
        */}

        {/* A segmented pair rather than two radios: it is a view switch used
            once in a hundred visits, and it should look like a switch and take
            the room of one control. */}
        <div
          role="group"
          aria-label="Student status"
          className="inline-flex h-8 items-center rounded-md border border-input bg-background p-0.5"
        >
          {(['active', 'inactive'] as const).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={status === value}
              onClick={() => setParam('status', value === 'active' ? null : value)}
              className={cn(
                'h-7 rounded-[5px] px-3 text-xs font-medium transition-colors',
                status === value
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {value === 'active' ? 'Active' : 'Inactive'}
            </button>
          ))}
        </div>

        {classId === ALL && (
          <p className="text-xs text-muted-foreground">Pick a class to see fees due.</p>
        )}

        <div className="ml-auto flex items-center gap-2">
          <span
            aria-live="polite"
            className={cn('text-xs whitespace-nowrap text-muted-foreground', !pending && 'invisible')}
          >
            Loading…
          </span>
          {narrowed && (
            <Button type="button" variant="ghost" size="xs" onClick={clearAll}>
              <X className="size-3.5" aria-hidden />
              Clear filters
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}
