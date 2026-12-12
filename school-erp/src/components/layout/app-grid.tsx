'use client';

import { ArrowLeft, LayoutGrid, Loader2, Search } from '@/components/icon-set';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { isActiveRoute } from '@/components/layout/app-sidebar';
import { KIND_META, KIND_ORDER, useRecordSearch } from '@/components/layout/global-search';
import { buildPageIndex, matchPages, type IndexedPage } from '@/components/layout/menu-search';
import { navTile, NavIcon } from '@/components/layout/nav-icon';
import { NavBadge } from '@/features/communication/nav-badges';
import { moduleDestinations, type ModuleDestinationGroup } from '@/components/layout/module-menu';
import { TONE_INK } from '@/components/layout/nav-icon';
import type { AcademicYearContext } from '@/lib/academic-year';
import type { AccessContext } from '@/lib/auth/permissions';
import type { NavItem } from '@/lib/navigation';
import type { ResolvedNavGroup } from '@/lib/navigation-prefs';
import { RECENT_MODULE_LIMIT, readRecentModules, rememberRecentModule } from '@/lib/recent-modules';
import { useHoverPrefetch, useHoverPrefetchProps } from '@/components/layout/hover-prefetch';
import { cn } from '@/lib/utils';

/**
 * The menu as a page of tiles, opened by a button and gone again once you have
 * chosen.
 *
 * ── Why a school asked for this one ───────────────────────────────────────
 * A rail and a dock are both permanent chrome that assume you navigate often.
 * A great deal of school work is not like that: the fees clerk opens the fee
 * register in the morning and stays in it, and a person who changes screen four
 * times a day is paying rent on a menu bar all day to save four clicks. This
 * charges nothing until asked, and when asked it gives the whole product at
 * once — big targets, real labels, filed under headings — instead of fifteen
 * glyphs to decode.
 *
 * ── The headings are the point, not the layout ────────────────────────────
 * Fifteen equal tiles in a wall is the flat list again, only bigger. The
 * groups are what make it scannable: somebody looking for Payroll goes to
 * Money and finds it among four, rather than reading fifteen labels. And they
 * are the arrangement the person made — `NavPrefs.groups` moves a module from
 * one heading to another, so a school that thinks of Transport as money rather
 * than operations can just say so.
 *
 * ── Drilling in, rather than jumping and hunting ──────────────────────────
 * A module with pages inside it opens them here rather than navigating first.
 * That is what keeps a grid as capable as the rail: those pages have no other
 * route (see `module-menu.tsx`). Modules with nothing inside navigate at once.
 */

interface AppGridProps {
  /** The person's arrangement, already filtered by grant — see `resolveNav`. */
  groups: ResolvedNavGroup[];
  access: AccessContext;
  year: AcademicYearContext;
}

export function AppGrid({ groups, access, year }: AppGridProps) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [drill, setDrill] = useState<NavItem | null>(null);
  const [query, setQuery] = useState('');

  /**
   * Every module's pages, resolved once for the whole overlay — every tile asks
   * whether it has a menu to drill into, and the permission filter is not free.
   */
  const menus = useMemo(() => {
    const map = new Map<string, ModuleDestinationGroup[]>();
    for (const group of groups) {
      for (const item of group.items) map.set(item.href, moduleDestinations(item, access));
    }
    return map;
  }, [groups, access]);

  /**
   * Recently opened modules, read at the moment the launcher opens rather than
   * on mount: `localStorage` is not readable during the server render, and
   * reading it on open also keeps the row current after navigating away and
   * coming back without a remount.
   */
  const [recentHrefs, setRecentHrefs] = useState<string[]>([]);

  /**
   * Resolved against the caller's OWN permitted modules, so a stored href for
   * something since revoked (or renamed) simply drops out rather than
   * rendering a tile that 403s.
   */
  const recentItems = useMemo(() => {
    const byHref = new Map<string, NavItem>();
    for (const group of groups) for (const item of group.items) byHref.set(item.href, item);
    return recentHrefs
      .map((href) => byHref.get(href))
      .filter((item): item is NavItem => item !== undefined)
      .slice(0, RECENT_MODULE_LIMIT);
  }, [recentHrefs, groups]);

  const needle = query.trim().toLowerCase();

  /**
   * Every module and every page inside one, from the same index and matcher as
   * the rail's and the dock's search (`menu-search.tsx`), so the three menu
   * shapes find the same things for the same words.
   *
   * The pages are what make the search worth having. "waiver" is not a module
   * and never will be — it is a page four levels inside Fees — and a search
   * that only knew the fifteen tiles on screen would answer "nothing", which is
   * both unhelpful and untrue. Settings is searched setting by setting, not just
   * group by group, for the same reason.
   */
  const allItems = useMemo(() => groups.flatMap((group) => group.items), [groups]);
  const index = useMemo(() => buildPageIndex(allItems, access), [allItems, access]);

  const results = useMemo(() => {
    if (!needle) return null;

    const byHref = new Map(allItems.map((item) => [item.href, item]));
    const modules: NavItem[] = [];
    const pages: IndexedPage[] = [];

    for (const hit of matchPages(index, needle)) {
      if (!hit.isModule) pages.push(hit);
      else {
        const item = byHref.get(hit.href);
        if (item) modules.push(item);
      }
    }

    return { modules, pages: pages.slice(0, 40) };
  }, [needle, index, allItems]);

  /** And the school's records, from the second letter — as in the ⌘K palette. */
  const records = useRecordSearch(query);

  function openLauncher() {
    setRecentHrefs(readRecentModules());
    setOpen(true);
  }

  /** Closing after choosing a module also files the visit for the Recent row. */
  function navigateTo(item: NavItem) {
    rememberRecentModule(item.href);
    close();
  }

  function close() {
    setOpen(false);
    // Cleared on the way out, not the way in: reopening the menu to the module
    // you were just in, still filtered by a word you typed a minute ago, is a
    // menu that remembers the wrong thing.
    setDrill(null);
    setQuery('');
  }

  const drilled = drill ? (menus.get(drill.href) ?? []) : [];

  return (
    <>
      <Button
        variant="outline"
        onClick={openLauncher}
        className="h-9 gap-2 rounded-full px-4 font-semibold tracking-wide"
      >
        <LayoutGrid className="size-4" aria-hidden />
        MENU
      </Button>

      <Dialog
        open={open}
        onOpenChange={(next) => (next ? openLauncher() : close())}
      >
        <DialogContent
          showCloseButton
          /* `sm:max-w-none` is not redundant with `max-w-none`. The dialog
             primitive caps itself at `sm:max-w-lg`, and tailwind-merge treats a
             breakpoint variant as its own group — so an unprefixed override
             wins below 640px and loses above it, which is every screen this
             menu is for. The overlay came out 512px wide until this was here. */
          className="inset-0 top-0 left-0 flex h-dvh w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-0 bg-background/95 p-0 backdrop-blur-xl sm:max-w-none"
        >
          <DialogTitle className="sr-only">Menu</DialogTitle>

          <div className="flex shrink-0 items-center gap-3 border-b border-border px-4 py-3 sm:px-6">
            {drill ? (
              <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => setDrill(null)}>
                <ArrowLeft className="size-4" aria-hidden />
                All modules
              </Button>
            ) : (
              <span className="flex items-center gap-2 text-sm font-semibold tracking-tight">
                <LayoutGrid className="size-4 text-muted-foreground" aria-hidden />
                Menu
              </span>
            )}

            {/* The filter is hidden while drilled in: a module's own page list
                is short enough to read, and a second search box that searches
                something narrower than the one you just used is a trap. */}
            {!drill && (
              <div className="relative mx-auto w-full max-w-md">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <input
                  type="search"
                  autoFocus
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search pages, students, staff, receipts…"
                  aria-label="Search pages and records"
                  className="h-9 w-full rounded-full border border-border bg-card pr-3 pl-9 text-sm placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                />
              </div>
            )}

            {/* Balances the close button so the search box sits centred. */}
            <span className="w-8 shrink-0" aria-hidden />
          </div>

          {/* Native, not `ScrollArea` — see the note in `module-menu.tsx`. */}
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
              {drill ? (
                <DrilledModule
                  item={drill}
                  groups={drilled}
                  pathname={pathname}
                  onNavigate={close}
                />
              ) : results ? (
                <SearchResults
                  results={results}
                  records={records}
                  pathname={pathname}
                  onOpenModule={setDrill}
                  onNavigate={close}
                  query={query.trim()}
                  hasMenu={(item) => (menus.get(item.href) ?? []).length > 0}
                  year={year}
                />
              ) : (
                <div className="space-y-8">
                  {recentItems.length > 0 && (
                    <section>
                      <h2 className="text-sm font-semibold tracking-tight">Recent Apps</h2>
                      <p className="mt-0.5 text-xs text-muted-foreground">Where you were last.</p>
                      <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                        {recentItems.map((item) => (
                          <li key={item.href}>
                            <GridTile
                              item={item}
                              active={isActiveRoute(pathname, item)}
                              readOnly={year.isHistorical && Boolean(item.yearScoped)}
                              hasMenu={(menus.get(item.href) ?? []).length > 0}
                              onOpen={() => setDrill(item)}
                              onNavigate={() => navigateTo(item)}
                            />
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}

                  {recentItems.length > 0 && (
                    <h2 className="text-sm font-semibold tracking-tight">All Apps</h2>
                  )}

                  {groups.map((group) => (
                    <section key={group.id}>
                      <h2 className="text-sm font-semibold tracking-tight">{group.title}</h2>
                      <p className="mt-0.5 text-xs text-muted-foreground">{group.blurb}</p>
                      <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                        {group.items.map((item) => (
                          <li key={item.href}>
                            <GridTile
                              item={item}
                              active={isActiveRoute(pathname, item)}
                              readOnly={year.isHistorical && Boolean(item.yearScoped)}
                              hasMenu={(menus.get(item.href) ?? []).length > 0}
                              onOpen={() => setDrill(item)}
                              onNavigate={() => navigateTo(item)}
                            />
                          </li>
                        ))}
                      </ul>
                    </section>
                  ))}
                </div>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * One module, as a tile big enough to read rather than a glyph to decode.
 *
 * The tinted square is the same mark the rail and the dock use for this module,
 * in the same colour, so somebody who has learned that Fees is the green one
 * does not have to relearn the product because they changed the menu's shape.
 */
function GridTile({
  item,
  active,
  readOnly,
  hasMenu,
  onOpen,
  onNavigate,
}: {
  item: NavItem;
  active: boolean;
  readOnly: boolean;
  hasMenu: boolean;
  onOpen: () => void;
  onNavigate: () => void;
}) {
  const hover = useHoverPrefetch(item.href);
  const body = (
    <>
      <span
        className={cn(
          'relative flex size-14 items-center justify-center rounded-2xl',
          navTile(item.href, item.tone),
        )}
      >
        <NavBadge href={item.href} />
        <NavIcon
          icon={item.icon}
          href={item.href}
          trigger="self"
          className="size-7"
        />
      </span>
      {/* `break-words` because the longest labels here are single words —
          "Communication", "Examinations" — and a tile column narrower than the
          word lets them run across their neighbours without it. */}
      <span className="w-full text-center text-sm leading-tight font-medium break-words">
        {item.label}
      </span>
      {readOnly && <span className="text-[11px] text-muted-foreground">read only</span>}
    </>
  );

  const shell = cn(
    'flex h-full w-full flex-col items-center gap-2.5 rounded-2xl border p-4 transition-colors',
    'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
    active ? 'border-primary/40 bg-primary-subtle/40' : 'border-border bg-card hover:bg-muted',
  );

  return hasMenu ? (
    <button type="button" onClick={onOpen} className={shell}>
      {body}
    </button>
  ) : (
    <Link href={item.href} {...hover} onClick={onNavigate} className={shell}>
      {body}
    </Link>
  );
}

/** A module's own pages, once its tile has been pressed. */
function DrilledModule({
  item,
  groups,
  pathname,
  onNavigate,
}: {
  item: NavItem;
  groups: ModuleDestinationGroup[];
  pathname: string;
  onNavigate: () => void;
}) {
  const hoverProps = useHoverPrefetchProps();

  return (
    <div>
      <div className="flex items-center gap-3">
        <span
          className={cn(
            'flex size-11 items-center justify-center rounded-xl',
            navTile(item.href, item.tone),
          )}
          aria-hidden
        >
          <NavIcon icon={item.icon} href={item.href} className="size-5.5" />
        </span>
        <div>
          <h2 className="text-base font-semibold tracking-tight">{item.label}</h2>
          {/* The module's own index is a destination too, and drilling in must
              not become the way to lose it. */}
          <Link
            href={item.href}
            {...hoverProps(item.href)}
            onClick={onNavigate}
            className="text-xs text-primary-strong underline-offset-2 hover:underline"
          >
            Open {item.label}
          </Link>
        </div>
      </div>

      <div className="mt-6 space-y-6">
        {groups.map((group) => (
          <section key={group.title}>
            <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              {group.title}
            </h3>
            <ul className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {group.links.map((link) => {
                const Icon = link.icon;
                return (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      {...hoverProps(link.href)}
                      onClick={onNavigate}
                      aria-current={pathname === link.href ? 'page' : undefined}
                      className={cn(
                        'block rounded-xl border p-3 text-sm transition-colors',
                        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                        pathname === link.href
                          ? 'border-primary/40 bg-primary-subtle/40 font-medium'
                          : 'border-border bg-card hover:bg-muted',
                      )}
                    >
                      <span className="flex items-center gap-2.5">
                        {Icon && (
                          <Icon
                            className={cn('size-4 shrink-0', TONE_INK[link.tone ?? 'primary'])}
                            aria-hidden
                          />
                        )}
                        <span className="truncate">{link.label}</span>
                      </span>
                      {link.detail && (
                        <span
                          className={cn(
                            'mt-0.5 block text-xs text-muted-foreground',
                            Icon && 'pl-[26px]',
                          )}
                        >
                          {link.detail}
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

/** A search result row: a page, or a record. */
const RESULT_CARD =
  'flex items-center gap-2.5 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-2.5 text-sm transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';

function SearchResults({
  results,
  records,
  pathname,
  query,
  hasMenu,
  year,
  onOpenModule,
  onNavigate,
}: {
  results: { modules: NavItem[]; pages: IndexedPage[] };
  records: ReturnType<typeof useRecordSearch>;
  pathname: string;
  query: string;
  hasMenu: (item: NavItem) => boolean;
  year: AcademicYearContext;
  onOpenModule: (item: NavItem) => void;
  onNavigate: () => void;
}) {
  const hoverProps = useHoverPrefetchProps();

  const recordGroups = KIND_ORDER.map((kind) => ({
    kind,
    items: records.results.filter((result) => result.kind === kind),
  })).filter((group) => group.items.length > 0);

  // Records arrive a moment after the pages, so "nothing" waits for them.
  if (
    results.modules.length === 0 &&
    results.pages.length === 0 &&
    recordGroups.length === 0 &&
    !records.busy
  ) {
    return (
      <p className="py-16 text-center text-sm text-muted-foreground">
        Nothing matches “{query}”.
      </p>
    );
  }

  return (
    <div className="space-y-8">
      {results.modules.length > 0 && (
        <section>
          <h2 className="text-sm font-semibold tracking-tight">Modules</h2>
          <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 2xl:grid-fill-5 xl:grid-cols-6">
            {results.modules.map((item) => (
              <li key={item.href}>
                <GridTile
                  item={item}
                  active={isActiveRoute(pathname, item)}
                  readOnly={year.isHistorical && Boolean(item.yearScoped)}
                  hasMenu={hasMenu(item)}
                  onOpen={() => onOpenModule(item)}
                  onNavigate={onNavigate}
                />
              </li>
            ))}
          </ul>
        </section>
      )}

      {results.pages.length > 0 && (
        <section>
          <h2 className="text-sm font-semibold tracking-tight">Pages</h2>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {results.pages.map((page) => (
              <li key={page.href}>
                <Link
                  href={page.href}
                  {...hoverProps(page.href)}
                  onClick={onNavigate}
                  className={RESULT_CARD}
                >
                  <span
                    className={cn(
                      'flex size-8 shrink-0 items-center justify-center rounded-lg',
                      navTile(page.href, page.tone),
                    )}
                    aria-hidden
                  >
                    <NavIcon icon={page.icon} href={page.href} className="size-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate">{page.label}</span>
                    {/* Where it lives, because two modules can own a page
                        called "Reports" and the word alone is a coin toss. */}
                    <span className="block truncate text-xs text-muted-foreground">
                      {page.detail}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {recordGroups.map((group) => {
        const { label, icon: Icon } = KIND_META[group.kind];
        return (
          <section key={group.kind}>
            <h2 className="text-sm font-semibold tracking-tight">{label}</h2>
            <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {group.items.map((result) => (
                <li key={result.id}>
                  <Link
                    href={result.url}
                    {...hoverProps(result.url)}
                    onClick={onNavigate}
                    className={RESULT_CARD}
                  >
                    <span
                      className={cn(
                        'flex size-8 shrink-0 items-center justify-center rounded-lg',
                        navTile(undefined, 'neutral'),
                      )}
                      aria-hidden
                    >
                      <Icon className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{result.title}</span>
                      {result.subtitle && (
                        <span className="block truncate text-xs text-muted-foreground">
                          {result.subtitle}
                        </span>
                      )}
                    </span>
                    {result.meta && (
                      <span className="shrink-0 font-mono text-xs text-muted-foreground">
                        {result.meta}
                      </span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      {records.busy && (
        <p className="flex items-center justify-center gap-2 py-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          Searching students, staff, enquiries and receipts…
        </p>
      )}
    </div>
  );
}
