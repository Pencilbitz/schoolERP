'use client';

import {
  Check,
  CircleDashed,
  Keyboard,
  LayoutGrid,
  Search,
  Table2,
  TriangleAlert,
} from '@/components/icons';
import { useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react';

import { viewSwitchFrame, viewSwitchItem } from '@/components/shared/view-switch';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { initials } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * The tile view of mark entry — one card per child, the way the attendance
 * register's Quick mode draws a roll.
 *
 * ── Why a second view of the same grid ────────────────────────────────────
 * The table is the right shape for reading a subject across: six components
 * side by side, totals down the edge. It is the wrong shape for the job a
 * teacher does most, which is working through a pile of scripts one child at a
 * time — find the face, type the number, next. A row of forty narrow boxes is
 * a place to lose your line; a card with a photograph and one big box is not.
 *
 * Both views edit the SAME draft through the same `update()`, so switching
 * mid-sheet loses nothing, and Save posts exactly what it would have posted
 * from the other one. Nothing in this file talks to the server.
 *
 * ── Enter is "next child" ─────────────────────────────────────────────────
 * As on a spreadsheet: Enter moves down the column — the same box on the next
 * child — and Shift+Enter moves back up. Tab still moves across, so in a card
 * with Written and Oral, Tab goes to Oral and Enter goes to the next child's
 * Written. At the foot of one column it carries on at the top of the next, and
 * after the very last box it lands on Save, so a whole sheet can be keyed and
 * saved without touching the mouse.
 */

/* -------------------------------------------------------------------------- */
/* Which view — remembered, and the same on every tab                         */
/* -------------------------------------------------------------------------- */

export type MarksView = 'tiles' | 'table';

const VIEW_KEY = 'exams.marks.view';
const listeners = new Set<() => void>();
/** Holds the choice where storage is refused (a private window), so the
    toggle still works for the life of the page. */
let remembered: MarksView | null = null;

function readView(): MarksView {
  if (remembered) return remembered;
  try {
    return window.localStorage.getItem(VIEW_KEY) === 'table' ? 'table' : 'tiles';
  } catch {
    return 'tiles';
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const fromOtherWindow = (event: StorageEvent) => {
    if (event.key !== VIEW_KEY) return;
    remembered = null;
    listener();
  };
  window.addEventListener('storage', fromOtherWindow);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', fromOtherWindow);
  };
}

function writeView(next: MarksView) {
  remembered = next;
  try {
    window.localStorage.setItem(VIEW_KEY, next);
  } catch {
    /* Remembered in memory instead — see `remembered`. */
  }
  for (const listener of listeners) listener();
}

/**
 * The view every grid on the board shows.
 *
 * One store rather than state per grid: all the subject tabs are mounted at
 * once (see `marks-tabs.tsx`), and a teacher who switches English to tiles
 * means "I key this way", not "English only" — so the next tab they open is
 * already in tiles too, and so is tomorrow's visit.
 */
export function useMarksView(): [MarksView, (next: MarksView) => void] {
  const view = useSyncExternalStore(subscribe, readView, () => 'tiles' as const);
  return [view, writeView];
}

export function MarksViewToggle({
  view,
  onChange,
}: {
  view: MarksView;
  onChange: (next: MarksView) => void;
}) {
  const modes = [
    {
      value: 'tiles' as const,
      label: 'Tiles',
      icon: LayoutGrid,
      hint: 'One card per child: type a mark, press Enter for the next',
    },
    {
      value: 'table' as const,
      label: 'Table',
      icon: Table2,
      hint: 'Every component side by side, with totals',
    },
  ];

  return (
    <div className={viewSwitchFrame} role="radiogroup" aria-label="How to show the roll">
      {modes.map((mode) => (
        <button
          key={mode.value}
          type="button"
          role="radio"
          aria-checked={view === mode.value}
          title={mode.hint}
          onClick={() => onChange(mode.value)}
          className={viewSwitchItem(view === mode.value)}
        >
          <mode.icon className="size-3.5" aria-hidden />
          {mode.label}
        </button>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Enter to move on                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Marks a box as a stop on the Enter path. `row` is the child's place in the
 * roll as drawn; `col` is the component.
 */
export function markStop(row: number, col: number) {
  return { 'data-mark-row': row, 'data-mark-col': col };
}

/**
 * Enter: the same box on the next child. Shift+Enter: the previous one.
 *
 * `hold` keeps the caret where it is — used for a mark over its maximum, so a
 * slipped "750" for "75" is caught on the box it was typed into rather than
 * found later in a list of refusals above the Save button.
 */
export function advanceOnEnter(event: KeyboardEvent<HTMLElement>, { hold = false } = {}) {
  if (event.key !== 'Enter') return;
  if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
  event.preventDefault();
  if (hold) return;
  moveFrom(event.currentTarget, event.shiftKey ? -1 : 1);
}

/**
 * Move on from a box that is about to disappear.
 *
 * Typing AB — or picking Absent from the box's own menu — swaps the box for a
 * label, and the caret went with it: focus fell to the page, and the next
 * number a teacher typed landed nowhere. Called BEFORE the swap, while the box
 * is still in the page to measure from, it carries the caret to the next child
 * exactly as Enter would have.
 */
export function advanceFrom(from: HTMLElement | null) {
  if (from) moveFrom(from, 1);
}

function moveFrom(from: HTMLElement, step: 1 | -1) {
  const scope = from.closest<HTMLElement>('[data-mark-scope]');
  if (!scope) return;

  /* Read from the page each time rather than kept in refs: a status picked or
     cleared mid-sheet swaps a box for a label and back, and the DOM is the one
     place that is never out of date about which boxes exist. */
  const stops = Array.from(scope.querySelectorAll<HTMLElement>('[data-mark-col]'))
    .filter((element) => !(element as HTMLInputElement).disabled)
    .sort(
      (a, b) =>
        Number(a.dataset.markCol) - Number(b.dataset.markCol) ||
        Number(a.dataset.markRow) - Number(b.dataset.markRow),
    );

  const next = stops[stops.indexOf(from) + step];
  if (!next) {
    if (step === 1) {
      scope.querySelector<HTMLElement>('[data-mark-save]:not(:disabled)')?.focus();
    }
    return;
  }

  next.focus({ preventScroll: true });
  /* Tiles keep the card being keyed in the middle of the screen, so the next
     few faces are always in view. The table already has its own scroller and
     a sticky header; `nearest` moves it one row at a time. */
  next.scrollIntoView({ block: scope.dataset.markScope === 'tiles' ? 'center' : 'nearest' });
  if (next instanceof HTMLInputElement) {
    try {
      // Typing over a box replaces what is in it, as a spreadsheet does.
      next.select();
    } catch {
      /* A number input refuses a selection in some browsers; focus is enough. */
    }
  }
}

/* -------------------------------------------------------------------------- */
/* The state of one child's card                                              */
/* -------------------------------------------------------------------------- */

/**
 * `away` is a card whose every box carries a status — absent, exempt and the
 * rest — which is finished, but is not the same news as a card of marks.
 */
export type TileState = 'empty' | 'partial' | 'done' | 'away' | 'over';

export type TileFilter = 'all' | 'todo' | 'done' | 'over';

function inFilter(filter: TileFilter, state: TileState): boolean {
  if (filter === 'todo') return state === 'empty' || state === 'partial';
  if (filter === 'done') return state === 'done' || state === 'away';
  if (filter === 'over') return state === 'over';
  return true;
}

interface TileRow {
  studentId: string;
  name: string;
  rollNo: number | null;
  admissionNo: string | null;
}

/**
 * The counters, the filter they drive, and the search box.
 *
 * ── Why a filter is a snapshot ────────────────────────────────────────────
 * "Still to key" is the filter a teacher wants when they come back for the
 * rest of the pile — and a live one would pull each card out from under the
 * caret the moment its mark was typed, so the next Enter would skip a child.
 * Choosing a filter takes the list AS IT STANDS; keying inside it changes the
 * counts, not who is on screen. Choosing it again refreshes it.
 */
export function useTileFilter<T extends TileRow>(rows: T[], stateOf: (row: T) => TileState) {
  const [filter, setFilter] = useState<{ kind: TileFilter; ids: ReadonlySet<string> | null }>({
    kind: 'all',
    ids: null,
  });
  const [search, setSearch] = useState('');

  /* Live, unlike the list: these are the numbers that should move as a
     teacher keys. Forty rows of a few comparisons — not worth a memo. */
  const counts: Record<TileFilter, number> = { all: rows.length, todo: 0, done: 0, over: 0 };
  for (const row of rows) {
    const state = stateOf(row);
    if (inFilter('todo', state)) counts.todo += 1;
    if (inFilter('done', state)) counts.done += 1;
    if (inFilter('over', state)) counts.over += 1;
  }

  /** Pressing a chip again — the one already chosen — retakes its snapshot. */
  function choose(kind: TileFilter) {
    if (kind === 'all') {
      setFilter({ kind: 'all', ids: null });
      return;
    }
    setFilter({
      kind,
      ids: new Set(rows.filter((row) => inFilter(kind, stateOf(row))).map((row) => row.studentId)),
    });
  }

  const needle = search.trim().toLowerCase();
  const shown = rows.filter(
    (row) =>
      (!filter.ids || filter.ids.has(row.studentId)) &&
      (!needle ||
        row.name.toLowerCase().includes(needle) ||
        String(row.rollNo ?? '') === needle ||
        (row.admissionNo ?? '').toLowerCase().includes(needle)),
  );

  return { filter: filter.kind, choose, counts, search, setSearch, shown };
}

/** The counters-as-filters and the search box above the cards. */
export function TileToolbar({
  filter,
  counts,
  onChoose,
  search,
  onSearch,
}: {
  filter: TileFilter;
  counts: Record<TileFilter, number>;
  onChoose: (kind: TileFilter) => void;
  search: string;
  onSearch: (value: string) => void;
}) {
  const chips: { kind: TileFilter; label: string; dot: string }[] = [
    { kind: 'all', label: 'Everyone', dot: 'bg-primary' },
    { kind: 'todo', label: 'Still to key', dot: 'bg-warning' },
    { kind: 'done', label: 'Keyed', dot: 'bg-success' },
    ...(counts.over > 0
      ? [{ kind: 'over' as const, label: 'Over the maximum', dot: 'bg-destructive' }]
      : []),
  ];

  return (
    <div className="flex flex-wrap items-center gap-2">
      {chips.map((chip) => (
        <button
          key={chip.kind}
          type="button"
          aria-pressed={filter === chip.kind}
          onClick={() => onChoose(chip.kind)}
          title={
            chip.kind === 'all'
              ? undefined
              : 'Shows who matches right now. Keying a child does not hide their card; press again to refresh the list.'
          }
          className={cn(
            'flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors',
            'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            filter === chip.kind
              ? 'border-primary bg-primary-subtle text-primary-subtle-foreground'
              : 'border-border bg-card text-muted-foreground hover:bg-accent/40 hover:text-foreground',
          )}
        >
          <span className={cn('size-2 shrink-0 rounded-full', chip.dot)} aria-hidden />
          {chip.label}
          <span className="font-semibold tabular-nums text-foreground">{counts[chip.kind]}</span>
        </button>
      ))}

      <div className="relative ml-auto w-full sm:w-64">
        <Search
          className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <input
          type="search"
          value={search}
          onChange={(event) => onSearch(event.target.value)}
          placeholder="Find a child — name, roll or adm. no"
          aria-label="Find a child"
          className="h-9 w-full rounded-md border border-input bg-background pr-3 pl-8 text-sm placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none"
        />
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* The cards                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * The grid the cards sit in. Wider cards for subjects with more components,
 * so three boxes never have to share the width one was drawn for — and never
 * wider than the screen, so a phone still gets one card to a row.
 */
export function TileGrid({ fields, children }: { fields: number; children: ReactNode }) {
  return (
    <ul
      aria-label="Students"
      className={cn(
        'grid gap-3',
        fields <= 1
          ? 'grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))]'
          : fields === 2
            ? 'grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))]'
            : 'grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))]',
      )}
    >
      {children}
    </ul>
  );
}

/** The boxes inside one card, laid out to the number of components. */
export function TileFields({ count, children }: { count: number; children: ReactNode }) {
  return (
    <div
      className={cn(
        'grid gap-2',
        count === 2 && 'grid-cols-2',
        count >= 3 && 'grid-cols-3',
      )}
    >
      {children}
    </div>
  );
}

/** One component's box with its name and maximum above it. */
export function TileField({
  label,
  title,
  outOf,
  error,
  children,
}: {
  label: string;
  title?: string;
  /** "/ 80", or "grade" — what the box is measured against. */
  outOf: string;
  error?: string | null;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-1">
      <p
        className="flex items-baseline justify-between gap-2 text-[11px] leading-none text-muted-foreground"
        title={title}
      >
        <span className="truncate font-medium">{label}</span>
        <span className="shrink-0 tabular-nums">{outOf}</span>
      </p>
      {children}
      {error && <p className="text-[11px] leading-tight font-medium text-destructive">{error}</p>}
    </div>
  );
}

/**
 * Where a card stands, as a small outline chip: a mark and its word, in the
 * same place on every card so a glance down the grid finds the gaps. The word
 * is shown; the longer reading is the title and what a screen reader hears.
 */
function TileBadge({ state, progress }: { state: TileState; progress?: string }) {
  if (state === 'done' || state === 'away') {
    return (
      <Badge
        variant="outline"
        className="gap-1 px-1.5 text-[11px]"
        title={state === 'done' ? 'Keyed' : 'Keyed — did not sit it'}
      >
        <Check
          className={state === 'done' ? 'text-success-strong' : 'text-muted-foreground'}
          aria-hidden
        />
        <span aria-hidden>Keyed</span>
        <span className="sr-only">{state === 'done' ? 'Keyed' : 'Keyed, did not sit it'}</span>
      </Badge>
    );
  }
  if (state === 'over') {
    return (
      <Badge
        variant="outline"
        className="gap-1 px-1.5 text-[11px] text-destructive ring-destructive/40"
        title="A mark is over its maximum"
      >
        <TriangleAlert aria-hidden />
        <span aria-hidden>Over max</span>
        <span className="sr-only">A mark is over its maximum</span>
      </Badge>
    );
  }
  if (state === 'partial' && progress) {
    return (
      <Badge
        variant="outline"
        className="gap-1.5 px-1.5 text-[11px] tabular-nums"
        title="Some components keyed"
      >
        <span className="size-1.5 shrink-0 rounded-full bg-warning" aria-hidden />
        {progress} keyed
      </Badge>
    );
  }
  return (
    <Badge
      variant="outline"
      className="gap-1 px-1.5 text-[11px] text-muted-foreground"
      title="Not keyed yet"
    >
      <CircleDashed aria-hidden />
      <span aria-hidden>To key</span>
      <span className="sr-only">Not keyed yet</span>
    </Badge>
  );
}

/**
 * One child as a card — drawn like the student card: paper with a hairline,
 * no coloured edge and no tinted band.
 *
 * The face first, as on the attendance tiles: a pile of scripts is matched to
 * a roll by name and roll number, but a supply teacher who has never met 6B
 * checks the face. The card's state rides on a chip under the name — to key,
 * part keyed, keyed, over the maximum — and "Unsaved" sits beside it, so a
 * glance down the grid says where the gaps are without colouring the card.
 *
 * The card being keyed takes the brand outline, with an "Enter ↵ next" tab on
 * the rule above its boxes: the only place on screen anybody needs to look.
 */
export function MarkTile({
  name,
  rollNo,
  admissionNo,
  photoUrl,
  state,
  progress,
  unsaved,
  children,
  footer,
}: {
  name: string;
  rollNo: number | null;
  admissionNo: string | null;
  photoUrl?: string | null;
  state: TileState;
  /** "1/3" on a half-keyed card. */
  progress?: string;
  unsaved: boolean;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <li
      className={cn(
        'group/tile relative flex flex-col border border-paper-border bg-paper rounded-xl shadow-[var(--paper-shadow)]',
        'transition-[border-color,box-shadow] duration-150 ease-out',
        'hover:border-primary/40 hover:shadow-md',
        /* Stronger than hover on purpose: with the mouse resting on one card
           and the caret in another, this is the one that must stand out. */
        'focus-within:border-primary focus-within:shadow-md focus-within:ring-1 focus-within:ring-primary/25',
      )}
    >
      <div className="flex items-start gap-3 p-3">
        <Avatar className="size-12 shrink-0 ring-1 ring-paper-border">
          {photoUrl && <AvatarImage src={photoUrl} alt="" />}
          <AvatarFallback className="bg-primary-subtle text-sm font-semibold text-primary-strong">
            {initials(name)}
          </AvatarFallback>
        </Avatar>

        <div className="min-w-0 flex-1">
          <p className="truncate text-sm leading-tight font-semibold text-foreground" title={name}>
            {name}
          </p>
          <p className="mt-0.5 truncate text-xs text-muted-foreground tabular-nums">
            {rollNo !== null ? (
              <span className="font-medium text-foreground/80">Roll {rollNo}</span>
            ) : (
              'No roll no.'
            )}
            {admissionNo && <span className="font-mono"> · {admissionNo}</span>}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            <TileBadge state={state} progress={progress} />
            {unsaved && (
              <Badge
                variant="outline"
                className="gap-1.5 px-1.5 text-[11px]"
                title="Changed here — not saved yet"
              >
                <span className="size-1.5 shrink-0 rounded-full bg-warning" aria-hidden />
                <span aria-hidden>Unsaved</span>
                <span className="sr-only">Not saved yet</span>
              </Badge>
            )}
          </div>
        </div>
      </div>

      <div className="relative mx-3 border-t border-border/70 py-3">
        {/* On the rule, not over the card's edge; drawn only on the card
            being keyed, and absolutely, so showing it moves nothing. */}
        <span
          className="pointer-events-none absolute -top-2 right-0 hidden h-4 items-center rounded-sm border border-primary/30 bg-paper px-1.5 text-[10px] leading-none font-semibold text-primary-strong group-focus-within/tile:inline-flex"
          aria-hidden
        >
          Enter ↵ next
        </span>
        {children}
      </div>

      {footer && (
        <div className="mt-auto border-t border-paper-border bg-gold-wash px-3 py-2">{footer}</div>
      )}
    </li>
  );
}

/**
 * The bar under a card: how far through the paper the child got.
 *
 * `tone` is the caller's because only the caller knows what good looks like —
 * the whole-paper grid has a pass mark to colour against, the component grid
 * does not.
 */
export function TileScore({
  obtained,
  outOf,
  tone = 'primary',
  empty = 'Not keyed yet',
}: {
  obtained: number | null;
  outOf: number | null;
  tone?: 'primary' | 'success' | 'destructive' | 'muted';
  empty?: string;
}) {
  /* The bar stops at full; the number does not, so 140 out of 100 says 140%
     rather than a reassuring 100%. */
  const percent = obtained !== null && outOf ? (obtained / outOf) * 100 : null;
  const width = percent === null ? 0 : Math.max(0, Math.min(100, percent));

  return (
    <div className="flex items-center gap-2.5">
      {/* The track is the paper's rule, so it still reads on the gold band. */}
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-paper-border/70">
        <div
          className={cn(
            'h-full rounded-full transition-[width] duration-300 ease-out motion-reduce:transition-none',
            tone === 'success' && 'bg-success',
            tone === 'destructive' && 'bg-destructive',
            tone === 'muted' && 'bg-muted-foreground/40',
            tone === 'primary' && 'bg-primary',
          )}
          style={{ width: `${width}%` }}
        />
      </div>
      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
        {obtained === null ? (
          empty
        ) : (
          <>
            <strong className="font-semibold text-foreground">{obtained}</strong>
            {outOf !== null && <> / {outOf}</>}
            {percent !== null && <span className="ml-1.5">({Math.round(percent)}%)</span>}
          </>
        )}
      </span>
    </div>
  );
}

/** The one-line "how this works" under the toolbar, said once. */
export function KeyingHint({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-lg border border-dashed border-border bg-surface/60 px-3.5 py-2.5 text-xs text-muted-foreground">
      <Keyboard className="mt-px size-4 shrink-0 opacity-70" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex h-5 items-center rounded-sm border border-border bg-background px-1.5 font-mono text-[0.65rem] text-foreground">
      {children}
    </kbd>
  );
}

/**
 * The house action dock, carrying the roll's progress and the Save button.
 *
 * In tiles the roll is a long page, not a short scroller, and Save at the top
 * of it is three screens away from the fortieth card. `bottom` comes from
 * `--app-dock-inset`, as every other save bar in the product does, so it parks
 * above the app dock rather than under it.
 */
export function TileDock({
  keyed,
  total,
  noun = 'keyed',
  unsaved,
  children,
}: {
  keyed: number;
  total: number;
  /** "fully keyed" where a card has several boxes and half a card is not done. */
  noun?: string;
  unsaved: number;
  children: ReactNode;
}) {
  const percent = total === 0 ? 0 : Math.round((keyed / total) * 100);
  return (
    <div className="sticky bottom-[var(--app-dock-inset,0px)] z-20 -mx-4 flex flex-wrap items-center gap-3 border-t border-border bg-background px-4 py-3 shadow-[0_-8px_16px_-12px_rgb(0_0_0/0.25)] sm:-mx-6 sm:px-6">
      <div className="min-w-[12rem] flex-1" aria-live="polite">
        <p className="flex items-baseline justify-between gap-3 text-xs text-muted-foreground">
          <span>
            <strong className="text-sm font-semibold text-foreground tabular-nums">{keyed}</strong>{' '}
            of {total} {noun}
          </span>
          <span className="tabular-nums">{percent}%</span>
        </p>
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
          <div
            className={cn(
              'h-full rounded-full transition-[width] duration-300 ease-out motion-reduce:transition-none',
              percent === 100 ? 'bg-success' : 'bg-primary',
            )}
            style={{ width: `${percent}%` }}
          />
        </div>
      </div>
      {unsaved > 0 && (
        <span className="rounded-md bg-warning-subtle px-2 py-1 text-xs font-medium text-warning-foreground">
          {unsaved} unsaved
        </span>
      )}
      {children}
    </div>
  );
}
