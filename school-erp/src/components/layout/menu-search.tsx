'use client';

import { Loader2, Search, X } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import type { LucideIcon } from '@/components/icons';
import { KIND_META, KIND_ORDER, useRecordSearch } from '@/components/layout/global-search';
import { useHoverPrefetchProps, type HoverPrefetchProps } from '@/components/layout/hover-prefetch';
import { NavIcon, navTile } from '@/components/layout/nav-icon';
import { ScrollArea } from '@/components/ui/scroll-area';
import { canView, type AccessContext } from '@/lib/auth/permissions';
import { MODULE_SECTIONS, SETTINGS_GROUPS, type NavItem, type NavTone } from '@/lib/navigation';
import { cn } from '@/lib/utils';

/**
 * The menu's search: the panel the rail's and the dock's search squares open,
 * and the page index and matcher the grid's own search box reads.
 *
 * ── Why the menus need it ─────────────────────────────────────────────────
 * The rail and the dock file every page behind a module square, and each
 * module's panel filters only itself. To reach "Day Book" you had to already
 * know it lives under Fees — which is the one thing somebody looking for it
 * does not know. This searches every page in every module at once, by name,
 * which is how people actually look.
 *
 * ── Pages and records in one list ─────────────────────────────────────────
 * From the second character it also asks the same student / staff / enquiry /
 * receipt lookup as the header's ⌘K palette (`useRecordSearch`), so a name
 * typed here finds the child as well as the page. Pages come first because they
 * are answered instantly, on the client, from the menu the session can already
 * see; records arrive under them a moment later.
 *
 * ── Only what this person can open ────────────────────────────────────────
 * The index is built from the same permission checks the module panels use, so
 * a page the role cannot open is not findable here either. Records are filtered
 * by the database, exactly as in the palette.
 */

interface Hit {
  /** Unique within the list; a page's href, or a record's kind and id. */
  key: string;
  href: string;
  label: string;
  /** The line under the label: where a page lives, or a record's subtitle. */
  detail: string | null;
  meta?: string | null;
  icon: LucideIcon;
  tone?: NavTone;
}

export interface IndexedPage extends Hit {
  /** A module's own entry rather than a page inside one — the grid draws these as tiles. */
  isModule: boolean;
  /** Lowercased label, and label + where it lives — what the query is matched against. */
  name: string;
  haystack: string;
  /** The same two, cut into words, for matching a typed word against a page word. */
  nameWords: string[];
  allWords: string[];
}

/** Beyond this the list stops being a list; the reader is asked to keep typing. */
const PAGE_LIMIT = 8;

export function MenuSearch({
  items,
  access,
  onNavigate,
  className,
}: {
  /** Already permission-filtered on the server, like the menu itself. */
  items: NavItem[];
  access: AccessContext;
  /** Closes the panel. */
  onNavigate: () => void;
  /** Where the card sits and how big it is — the rail and the dock place it differently. */
  className?: string;
}) {
  const router = useRouter();
  const hoverProps = useHoverPrefetchProps();
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();

  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  const index = useMemo(() => buildPageIndex(items, access), [items, access]);
  const allPages = useMemo(() => matchPages(index, query), [index, query]);
  const pages = allPages.slice(0, PAGE_LIMIT);
  const morePages = allPages.length - pages.length;

  const records = useRecordSearch(query);
  const recordGroups = KIND_ORDER.map((kind) => ({
    kind,
    hits: records.results
      .filter((result) => result.kind === kind)
      .map<Hit>((result) => ({
        key: `${kind}-${result.id}`,
        href: result.url,
        label: result.title,
        detail: result.subtitle,
        meta: result.meta,
        icon: KIND_META[kind].icon,
        tone: 'neutral',
      })),
  })).filter((group) => group.hits.length > 0);

  // One flat order for the arrow keys: pages, then each record group in turn —
  // the order they are drawn in.
  const flat: Hit[] = [...pages, ...recordGroups.flatMap((group) => group.hits)];
  // Records arrive after the pages, so the list can shrink under a highlight.
  const current = Math.min(active, flat.length - 1);

  const needle = query.trim();
  const nothing = needle.length > 0 && flat.length === 0 && !records.busy;

  function go(href: string) {
    router.push(href);
    onNavigate();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (flat.length === 0) return;

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const next = (current + step + flat.length) % flat.length;
      setActive(next);
      document.getElementById(optionId(listId, next))?.scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter') {
      event.preventDefault();
      go(flat[current].href);
    }
  }

  // Each row's position in `flat`, so the record groups can number themselves.
  let position = pages.length;

  return (
    // The same floating card as the rail's module panels. A fixed height,
    // given by the caller, so the card does not jump about as results arrive.
    <div
      className={cn(
        'flex flex-col overflow-hidden rounded-2xl border border-info/30 bg-info-subtle shadow-xl',
        className,
      )}
    >
      <div className="flex shrink-0 items-center gap-2.5 border-b border-info/25 bg-info/10 px-3.5 py-3">
        <span
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-lg',
            navTile(undefined, 'primary'),
          )}
          aria-hidden
        >
          <Image
            src="/nav-3d/search.png"
            alt=""
            width={28}
            height={28}
            className="size-7 object-contain"
            unoptimized
          />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold tracking-tight">Search</span>
          <span className="block truncate text-xs text-muted-foreground">
            Every page, and your school&apos;s records
          </span>
        </span>
      </div>

      <div className="shrink-0 border-b border-info/25 px-3 py-2">
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          {/* A combobox: focus stays in the field while the arrows move the
              highlight, so typing more never needs a click back into it. */}
          <input
            ref={inputRef}
            type="search"
            role="combobox"
            aria-expanded={flat.length > 0}
            aria-controls={listId}
            aria-activedescendant={flat.length > 0 ? optionId(listId, current) : undefined}
            aria-autocomplete="list"
            autoFocus
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            placeholder="Pages, students, staff, receipts…"
            aria-label="Search pages and records"
            className="h-9 w-full rounded-lg border border-info/30 bg-sidebar pr-8 pl-8 text-sm placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [&::-webkit-search-cancel-button]:appearance-none"
          />
          {needle.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setActive(0);
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
              className="absolute top-1/2 right-2 flex size-5 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          )}
        </div>
      </div>

      {/* min-h-0 is what makes this scroll: without it the flex child sizes to
          its content and the panel grows past the viewport instead. */}
      <ScrollArea className="min-h-0 flex-1">
        <div id={listId} role="listbox" aria-label="Search results" className="space-y-4 px-2 py-3">
          {needle.length === 0 && (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">
              Type the name of any page — like “collect fees” or “timetable” — or a student,
              staff member, enquiry or receipt. Only what you have access to is searched.
            </p>
          )}

          {nothing && (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">
              Nothing matches “{needle}”.
            </p>
          )}

          {pages.length > 0 && (
            <ResultGroup heading="Pages">
              {pages.map((hit, i) => (
                <ResultRow
                  key={hit.key}
                  id={optionId(listId, i)}
                  hit={hit}
                  selected={i === current}
                  onHover={() => setActive(i)}
                  onNavigate={onNavigate}
                  linkProps={hoverProps(hit.href)}
                />
              ))}
              {morePages > 0 && (
                <p className="px-2 pt-1 text-xs text-muted-foreground">
                  {morePages} more {morePages === 1 ? 'page' : 'pages'} — keep typing to narrow it
                  down.
                </p>
              )}
            </ResultGroup>
          )}

          {recordGroups.map((group) => (
            <ResultGroup key={group.kind} heading={KIND_META[group.kind].label}>
              {group.hits.map((hit) => {
                const i = position++;
                return (
                  <ResultRow
                    key={hit.key}
                    id={optionId(listId, i)}
                    hit={hit}
                    selected={i === current}
                    onHover={() => setActive(i)}
                    onNavigate={onNavigate}
                    linkProps={hoverProps(hit.href)}
                  />
                );
              })}
            </ResultGroup>
          ))}

          {records.busy && (
            <p className="flex items-center justify-center gap-2 px-3 py-2 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" aria-hidden />
              Searching records…
            </p>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}

function ResultGroup({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={heading}>
      <p className="px-2 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
        {heading}
      </p>
      <div className="space-y-0.5">{children}</div>
    </div>
  );
}

function ResultRow({
  id,
  hit,
  selected,
  onHover,
  onNavigate,
  linkProps,
}: {
  id: string;
  hit: Hit;
  selected: boolean;
  onHover: () => void;
  onNavigate: () => void;
  linkProps: HoverPrefetchProps;
}) {
  return (
    <Link
      id={id}
      href={hit.href}
      {...linkProps}
      role="option"
      aria-selected={selected}
      // Out of the tab order: the field owns the keyboard and the arrows walk
      // the list, so tabbing through twenty rows would be a second, slower path.
      tabIndex={-1}
      onClick={onNavigate}
      // Moving, not entering: a list that scrolls under a still pointer would
      // otherwise steal the highlight from the arrow keys.
      onMouseMove={selected ? undefined : onHover}
      className={cn(
        'flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm transition-colors',
        // The same dark hover the module panels use, so a highlighted result
        // and a hovered menu row read as the same thing.
        selected ? 'bg-sidebar-hover text-sidebar-hover-foreground' : 'text-foreground',
      )}
    >
      <span
        className={cn(
          'flex size-7 shrink-0 items-center justify-center rounded-lg',
          navTile(hit.href, hit.tone),
        )}
        aria-hidden
      >
        <NavIcon icon={hit.icon} href={hit.href} className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{hit.label}</span>
        {hit.detail && (
          <span
            className={cn(
              'block truncate text-xs',
              selected ? 'text-sidebar-hover-foreground/75' : 'text-muted-foreground',
            )}
          >
            {hit.detail}
          </span>
        )}
      </span>
      {hit.meta && (
        <span
          className={cn(
            'shrink-0 font-mono text-xs',
            selected ? 'text-sidebar-hover-foreground/75' : 'text-muted-foreground',
          )}
        >
          {hit.meta}
        </span>
      )}
    </Link>
  );
}

function optionId(listId: string, index: number) {
  return `${listId}-option-${index}`;
}

/**
 * Every destination the menu would show this session, flattened: each module,
 * each page inside it, and for Settings each group page and each setting on
 * it. The same `canView` / `self` rules as the module panels, so search finds
 * exactly what the menu offers and nothing it hides.
 *
 * First occurrence wins on a duplicate href — a page filed under two sections
 * is one destination, and listing it twice would look like two.
 */
export function buildPageIndex(items: NavItem[], access: AccessContext): IndexedPage[] {
  const seen = new Set<string>();
  const out: IndexedPage[] = [];

  function add(hit: Omit<Hit, 'key'>, isModule = false) {
    if (seen.has(hit.href)) return;
    seen.add(hit.href);
    const name = hit.label.toLowerCase();
    const haystack = `${name} ${hit.detail?.toLowerCase() ?? ''}`;
    out.push({
      ...hit,
      key: hit.href,
      isModule,
      name,
      haystack,
      nameWords: wordsOf(name),
      allWords: wordsOf(haystack),
    });
  }

  for (const item of items) {
    add(
      { href: item.href, label: item.label, detail: 'Module', icon: item.icon, tone: item.tone },
      true,
    );

    if (item.href === '/settings') {
      for (const group of SETTINGS_GROUPS) {
        const entries = group.entries.filter((entry) => canView(access, entry.page));
        if (entries.length === 0) continue;

        add({
          href: `/settings/${group.slug}`,
          label: group.title,
          detail: 'Settings',
          icon: group.icon,
          tone: group.tone,
        });
        for (const entry of entries) {
          add({
            href: entry.href,
            label: entry.title,
            detail: `Settings · ${group.title}`,
            icon: entry.icon,
            tone: entry.tone ?? group.tone,
          });
        }
      }
      continue;
    }

    for (const section of MODULE_SECTIONS[item.href] ?? []) {
      // A section named after its own module says nothing the module does not.
      const where =
        section.title === item.label ? item.label : `${item.label} · ${section.title}`;

      for (const link of section.links) {
        // `link.self`: the route authorises on the row in front of it, not on
        // a grant this session can be asked about. See `NavLink.self`.
        if (!(link.self === true || canView(access, link.page))) continue;

        add({
          href: link.href,
          label: link.label,
          detail: where,
          icon: link.icon ?? item.icon,
          tone: link.tone ?? item.tone,
        });
      }
    }
  }

  return out;
}

function wordsOf(text: string): string[] {
  return text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/**
 * Whether a typed word is in this text.
 *
 * Contained anywhere, or a page word with a short ending on it. People type
 * the word they would say, not the label: "fee collection" for the page called
 * "Collect Fees", "students" where a row says "Student". So a page word of
 * three letters or more counts when the typed word is that word plus up to
 * three more letters — enough for -s, -es, -ed, -ing and -ion, and too few for
 * "new" to match "newsletter".
 */
function hasWord(text: string, words: string[], typed: string): boolean {
  return text.includes(typed) || words.some((word) => withEnding(word, typed));
}

/** `typed` is `word` with an ending of at most three letters on it. */
function withEnding(word: string, typed: string): boolean {
  return word.length >= 3 && typed.length - word.length <= 3 && typed.startsWith(word);
}

/**
 * Every word typed must be found in the page's name or where it lives, so
 * "fee report" finds "Fee Reports", and a word naming the module ("fees
 * concession") narrows to pages filed under it.
 *
 * The order is how good the match is on the NAME: the page called exactly what
 * was typed, then one whose name starts with it, then one whose name holds
 * every word with the first word leading one of its own, then one whose name
 * merely holds every word, and last the pages found only through their module
 * or section.
 */
export function matchPages(index: IndexedPage[], query: string): IndexedPage[] {
  const phrase = query.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!phrase) return [];
  const words = phrase.split(' ');

  const scored = index.flatMap((page) => {
    if (!words.every((word) => hasWord(page.haystack, page.allWords, word))) return [];

    const inName = words.every((word) => hasWord(page.name, page.nameWords, word));
    const leads = page.nameWords.some(
      (part) => part.startsWith(words[0]) || withEnding(part, words[0]),
    );

    const score =
      page.name === phrase
        ? 0
        : page.name.startsWith(phrase)
          ? 1
          : inName && leads
            ? 2
            : inName
              ? 3
              : 4;

    return [{ page, score }];
  });

  // A stable sort, so equal matches keep the menu's own order.
  return scored.sort((a, b) => a.score - b.score).map(({ page }) => page);
}
