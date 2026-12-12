'use client';

import {
  ArrowRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Lock,
  Moon,
  School,
  Search,
  Sun,
  X,
} from '@/components/icon-set';
import { useTheme } from 'next-themes';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';

import { ScrollArea } from '@/components/ui/scroll-area';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { navTile, NavIcon, TONE_INK } from '@/components/layout/nav-icon';
import { NavBadge } from '@/features/communication/nav-badges';
import { YearSwitcher } from '@/components/layout/year-switcher';
import { setSidebarCollapsed } from '@/features/academic-year/actions';
import type { AcademicYearContext } from '@/lib/academic-year';
import { canView, type AccessContext } from '@/lib/auth/permissions';
import {
  MODULE_SECTIONS,
  SETTINGS_GROUPS,
  type NavItem,
  type NavLink as NavLinkDef,
  type NavSection,
  type NavTone,
} from '@/lib/navigation';
import { useHoverPrefetch, useHoverPrefetchProps } from '@/components/layout/hover-prefetch';
import { MarkTile } from '@/features/auth/brand-mark';
import { cn } from '@/lib/utils';

/**
 * One tree, not two panels.
 *
 * The previous shape was a module rail beside a panel showing that module's
 * sections. It spent 320px of chrome to display one module's contents, and the
 * other seven modules' destinations were unreachable without first navigating
 * away from whatever you were doing.
 *
 * This is a single column where every module expands in place. The whole map is
 * one object you can scroll, the module you are in is open by default, and the
 * filter at the top searches all forty-odd destinations at once — which is how
 * people actually look for "seat matrix" or "letter templates": by name, not by
 * remembering which module owns it.
 *
 * The whole column is white. The brand block used to carry a deep teal, which
 * made the menu read as two stacked surfaces — a coloured header and a pale
 * list — and put the only dark band on screen next to the lightest one. On a
 * single white ground the tinted module icons and the one filled pill are the
 * only colour in the menu, which is what makes them findable.
 */

interface AppSidebarProps {
  schoolName: string;
  logoUrl: string | null;
  /** Pre-filtered on the server so denied modules never reach the client. */
  items: NavItem[];
  year: AcademicYearContext;
  access: AccessContext;
  /** From a cookie, so the tree renders at the right width on the first paint. */
  defaultCollapsed?: boolean;
  /** Unset inside the mobile sheet, where there is nothing to collapse into. */
  collapsible?: boolean;
  /**
   * Whether the public admission form is actually accepting applications. The
   * footer only advertises the portal while it is open — a card pointing at a
   * page that turns parents away is worse than no card.
   */
  portalOpen?: boolean;
  onNavigate?: () => void;
}

/**
 * Widened to the three fields it actually reads.
 *
 * It took a whole `NavItem`, which meant the parent portal's rail — whose items
 * are typed against the portal's own page keys, not `PageKey` — could not call
 * the one function that decides what "current page" means. Two implementations
 * of that would drift, and the drift shows up as a menu row that stays lit on
 * the wrong screen.
 *
 * `covers` is why this is not a one-liner any more: the Inventory Store is one row
 * over /inventory, /purchases and /transactions, and a reader standing in a
 * purchase order has to see the row they are standing in light up.
 */
export function isActiveRoute(
  pathname: string,
  item: Pick<NavItem, 'href' | 'exact' | 'covers'>,
): boolean {
  const owns = (href: string) =>
    item.exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);

  return owns(item.href) || (item.covers?.some(owns) ?? false);
}

/**
 * The tone tiles moved to `nav-icon`, which is where the glyph that sits in
 * them lives and where the choice between a tint and a neutral ground is now
 * made. Re-exported because half a dozen menu shapes — and the parent portal's
 * own rail — import them from here.
 */
export { TONE_TILE, navTile } from '@/components/layout/nav-icon';

interface TreeNode {
  item: NavItem;
  sections: NavSection[];
}

export function AppSidebar({
  schoolName,
  logoUrl,
  items,
  year,
  access,
  defaultCollapsed = false,
  collapsible = true,
  portalOpen = false,
  onNavigate,
}: AppSidebarProps) {
  const hoverProps = useHoverPrefetchProps();
  const pathname = usePathname();
  const filterRef = useRef<HTMLInputElement>(null);

  // Held here and persisted in the background, so the tree moves on the click
  // rather than after a round trip — but still comes back collapsed on the next
  // request, which is the part a cookie is for.
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const [query, setQuery] = useState('');
  const showTree = !(collapsible && collapsed);

  const activeHref = useMemo(() => {
    // A destination filed under Settings belongs to Settings even when its URL
    // sits inside another module. The six fee configuration screens live at
    // /fees/*, so without this, opening Fee Types from Settings would throw the
    // reader into the Fees module and close the branch they came from.
    const ownedBySettings = SETTINGS_GROUPS.some((group) =>
      group.entries.some((entry) => isUnder(pathname, entry.href)),
    );
    if (ownedBySettings && items.some((item) => item.href === '/settings')) return '/settings';

    // Longest match wins, so /settings/admission-setup resolves to Settings
    // rather than to whichever module happens to be listed first.
    return (
      [...items]
        .sort((a, b) => b.href.length - a.href.length)
        .find((item) => isActiveRoute(pathname, item))?.href ?? items[0]?.href
    );
  }, [items, pathname]);

  const tree = useTree(items, access);
  const { nodes, matchCount } = useFilteredTree(tree, query);

  // Which modules are open. A module is open when the route is inside it, and
  // the reader's own click wins over that — until they navigate into a module
  // they had closed by hand, at which point keeping it shut is no longer what
  // they meant. Adjusted during render rather than in an effect, so the tree
  // never paints in the wrong state first.
  const [manual, setManual] = useState<Record<string, boolean>>({});
  const [seenActive, setSeenActive] = useState(activeHref);
  if (seenActive !== activeHref) {
    setSeenActive(activeHref);
    if (activeHref && activeHref in manual) {
      const next = { ...manual };
      delete next[activeHref];
      setManual(next);
    }
  }

  const filtering = query.trim().length > 0;

  function isOpen(href: string) {
    // A filter opens every branch it matched: hiding a hit behind a closed
    // module would make the search look broken.
    if (filtering) return true;
    return manual[href] ?? href === activeHref;
  }

  function toggleCollapsed() {
    const next = !collapsed;
    setCollapsed(next);
    setQuery('');
    void setSidebarCollapsed(next);
  }

  /**
   * Clicking an icon on the collapsed rail opens the menu as well as following
   * the link. The icon is the only handle a collapsed menu offers, and hiding
   * a module's contents behind a second click on a different control made the
   * rail a dead end: you could reach the module but not see what was in it.
   */
  function expandFrom(href: string) {
    onNavigate?.();
    if (!collapsed) return;
    setCollapsed(false);
    setManual((previous) => ({ ...previous, [href]: true }));
    void setSidebarCollapsed(false);
  }

  /**
   * Picking a page folds the module back up.
   *
   * The menu is a map you consult, not a panel you keep open: once you have
   * chosen a screen the twelve siblings of that screen are just noise between
   * you and the next module. So the branch closes behind you, and the page you
   * landed on is still named at the top of the screen.
   *
   * `setSeenActive` is the load-bearing line. Navigating into a module makes it
   * the active one, and the reconciliation above deliberately DROPS a manual
   * state when the reader walks into a module they had shut by hand — which is
   * right when they got there some other way, and wrong here, where shutting it
   * is the whole point. Claiming the arrival now means the reconciliation sees
   * nothing to undo when the route catches up.
   */
  function closeAfterLeaf(href: string) {
    setManual((previous) => ({ ...previous, [href]: false }));
    setSeenActive(href);
    onNavigate?.();
  }

  /* ---- Collapsed: an icon rail, and nothing else ---------------------- */
  if (!showTree) {
    return (
      <div className="glass-panel flex h-full w-[4.5rem] flex-col">
        <div className="flex h-[4.25rem] shrink-0 items-center justify-center border-b border-sidebar-border">
          <Link
            href="/dashboard"
            onClick={onNavigate}
            aria-label="Dashboard"
            className="flex size-10 items-center justify-center rounded-full focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar focus-visible:outline-none"
          >
            {/* The collapsed rail has no room for a school's logo and never
                showed one, so this slot has always been the generic icon. It is
                the product's mark now — the same tile as the installed app
                icon, which is what a 40px circle at the top of a rail is read
                as anyway. */}
            <MarkTile className="size-10 rounded-full" />
          </Link>
        </div>

        {/* `min-h-0` is what lets this shrink inside the column and scroll —
            without it a flex child sizes to its content and the rail overflows
            the card instead of scrolling inside it. */}
        <nav
          aria-label="Modules"
          className="no-scrollbar flex min-h-0 flex-1 flex-col items-center gap-2 overflow-y-auto py-3"
        >
          {items.map((item) => {
            const active = item.href === activeHref;
            const Icon = item.icon;
            return (
              <Tooltip key={item.href}>
                <TooltipTrigger asChild>
                  <Link
                    href={item.href}
                    {...hoverProps(item.href)}
                    onClick={() => expandFrom(item.href)}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'flex size-11 shrink-0 items-center justify-center rounded-xl transition-colors',
                      'focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar focus-visible:outline-none',
                      active
                        ? 'bg-primary text-primary-foreground shadow-xs'
                        : cn(navTile(item.href, item.tone), 'hover:brightness-95'),
                    )}
                  >
                    <NavIcon
                      icon={Icon}
                      href={item.href}
                      trigger="self"
                      className="size-[1.125rem]"
                    />
                  </Link>
                </TooltipTrigger>
                <TooltipContent side="right">
                  {item.label}
                  {year.isHistorical && item.yearScoped && ' · read only'}
                  <span className="block text-background/65">Opens the menu</span>
                </TooltipContent>
              </Tooltip>
            );
          })}
        </nav>

        <div className="flex shrink-0 justify-center border-t border-sidebar-border py-3">
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label="Expand menu"
            className="flex size-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:outline-none"
          >
            <ChevronLeft className="size-4 rotate-180" aria-hidden />
          </button>
        </div>
      </div>
    );
  }

  /* ---- Expanded: the tree --------------------------------------------- */
  return (
    <div className="glass-panel flex h-full w-[17.5rem] flex-col text-sidebar-foreground">
      {/* Brand block: the same white as the tree, separated by a rule rather
          than by a change of surface. */}
      <div className="flex shrink-0 items-start gap-2.5 border-b border-sidebar-border px-3.5 py-3.5">
        {logoUrl ? (
          <Image
            src={logoUrl}
            alt=""
            width={40}
            height={40}
            className="size-10 shrink-0 rounded-full bg-muted object-contain p-1"
            unoptimized
          />
        ) : (
          /* No logo of their own: the product's mark, not this school's
             initials. Two letters of a school code is a placeholder that looks
             like data and says nothing; the mark at least says what they are
             looking at. Their own logo still wins the moment one is uploaded —
             see `settings/branding`. */
          <MarkTile className="size-10 rounded-full" />
        )}

        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold tracking-tight text-sidebar-foreground">
            {schoolName}
          </p>
          {/* The year sits under the school name because that is the pair that
              answers "whose data, and from when" — the two questions a reader
              needs settled before anything on screen means anything. */}
          <YearSwitcher
            years={year.years}
            selected={year.selected}
            active={year.active}
            isHistorical={year.isHistorical}
          />
        </div>

        {collapsible && (
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label="Collapse menu"
            className="mt-1 flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar focus-visible:outline-none"
          >
            <ChevronLeft className="size-4" aria-hidden />
          </button>
        )}
      </div>

      {/* The filter searches module names and every destination under them. */}
      <div className="shrink-0 px-3 pt-3">
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <input
            ref={filterRef}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setQuery('');
            }}
            placeholder="Filter menu…"
            aria-label="Filter menu"
            className="h-9 w-full rounded-full border border-input bg-background pr-8 pl-9 text-sm transition-[border-color,box-shadow] outline-none placeholder:text-muted-foreground/70 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 [&::-webkit-search-cancel-button]:appearance-none"
          />
          {filtering && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                filterRef.current?.focus();
              }}
              aria-label="Clear filter"
              className="absolute top-1/2 right-2 flex size-5 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          )}
        </div>
      </div>

      {/* `min-h-0`, or the tree sizes to its content and pushes the card open
          instead of scrolling inside it — Settings alone is 25 rows. */}
      <ScrollArea className="min-h-0 flex-1">
        <nav aria-label="Main" className="space-y-1 p-3 pb-6">
          {filtering && matchCount === 0 ? (
            <p className="px-3 py-8 text-center text-sm text-muted-foreground">
              Nothing in the menu matches “{query.trim()}”.
            </p>
          ) : (
            nodes.map((node) => (
              <ModuleBranch
                key={node.item.href}
                node={node}
                pathname={pathname}
                active={node.item.href === activeHref}
                open={isOpen(node.item.href)}
                onToggle={() =>
                  setManual((previous) => ({
                    ...previous,
                    [node.item.href]: !isOpen(node.item.href),
                  }))
                }
                onLeafNavigate={() => closeAfterLeaf(node.item.href)}
                showGroupHeadings={!filtering}
                isHistorical={year.isHistorical}
                onNavigate={onNavigate}
              />
            ))
          )}
        </nav>
      </ScrollArea>

      <SidebarFooter portalOpen={portalOpen} sessionName={year.selected?.name ?? null} />
    </div>
  );
}

/**
 * The foot of the menu: one standing invitation, and the theme switch.
 *
 * The admission card is here rather than in the tree because it is not a
 * destination among destinations — it is the thing a receptionist is asked for
 * twenty times a day ("where do parents apply?"), and it opens the public
 * portal rather than a screen inside the app. Putting it in the list would make
 * it look like another module and bury it ninth.
 *
 * It only appears while admission is actually open. A card advertising a portal
 * that turns visitors away is worse than no card.
 */
function SidebarFooter({
  portalOpen,
  sessionName,
}: {
  portalOpen: boolean;
  sessionName: string | null;
}) {
  const { resolvedTheme, setTheme } = useTheme();

  return (
    <div className="shrink-0 space-y-2 border-t border-sidebar-border p-3">
      {portalOpen && (
        <div className="rounded-xl bg-primary-subtle p-3.5">
          <p className="eyebrow text-primary-subtle-foreground">Admissions open</p>
          <p className="mt-0.5 flex items-center gap-2 text-sm font-semibold tracking-tight text-primary-subtle-foreground">
            <School className="size-4 shrink-0" aria-hidden />
            {sessionName ?? 'This session'}
          </p>
          <Link
            href="/admission-login"
            target="_blank"
            rel="noreferrer"
            className="mt-2.5 flex h-8 items-center justify-center gap-1.5 rounded-lg bg-primary text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none"
          >
            View admission portal
            <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        </div>
      )}

      {/* Both icons render and one is hidden by CSS: the server cannot know
          which theme will resolve, and swapping them after hydration is a
          visible flicker on every page load. */}
      <button
        type="button"
        onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
        className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-sidebar-hover hover:text-sidebar-hover-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:outline-none"
      >
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted" aria-hidden>
          <Moon className="size-4 dark:hidden" />
          <Sun className="hidden size-4 dark:block" />
        </span>
        <span className="flex-1 text-left">
          <span className="dark:hidden">Switch to dark mode</span>
          <span className="hidden dark:inline">Switch to light mode</span>
        </span>
        <ChevronRight className="size-4 shrink-0" aria-hidden />
      </button>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function ModuleBranch({
  node,
  pathname,
  active,
  open,
  onToggle,
  onLeafNavigate,
  showGroupHeadings,
  isHistorical,
  onNavigate,
}: {
  node: TreeNode;
  pathname: string;
  active: boolean;
  open: boolean;
  onToggle: () => void;
  /** Picking a page inside this module folds it back up behind you. */
  onLeafNavigate: () => void;
  showGroupHeadings: boolean;
  isHistorical: boolean;
  onNavigate?: () => void;
}) {
  const { item, sections } = node;
  const Icon = item.icon;
  const hasChildren = sections.length > 0;
  const readOnly = isHistorical && item.yearScoped;

  // Exactly one solid pill on screen at a time, and it marks the page you are
  // actually looking at. A module whose child is open is only tinted — two
  // filled pills in one branch would leave "where am I" ambiguous.
  const leafHoldsPage = sections.some((section) =>
    section.links.some((link) => isLeafActive(link, pathname)),
  );
  const current = active && !leafHoldsPage;

  return (
    <div>
      {/* The row, not the glyph, is what the pointer aims at, so the row is what
          carries the hover state — but it carries it in CSS now. This was a
          `motion.div` whose entire job was propagating framer variants down
          into the glyph; with the glyph's movements gone it drove nothing, and
          a motion element that animates nothing still ships the runtime and
          still subscribes on every render. `group` plus `.nav-chip:hover` is
          the same signal, in the stylesheet. */}
      <div
        className={cn(
          'group flex items-center rounded-full transition-colors',
          current
            ? 'bg-primary text-primary-foreground shadow-xs'
            : active
              ? 'bg-sidebar-accent'
              : 'hover:bg-sidebar-hover',
        )}
      >
        {/* The icon opens the module; the name navigates to it. Three things
            share this row and each does one of them, because merging any two
            takes something away: an icon that navigated would mean you cannot
            look inside a module without leaving the page you are on, and a name
            that only expanded would leave the module's own overview
            unreachable.

            Keyboard users get the chevron, which is the same toggle with a
            proper label; this one is `aria-hidden` and out of the tab order so
            a screen reader is not read the same control twice. */}
        {hasChildren ? (
          <button
            type="button"
            onClick={onToggle}
            tabIndex={-1}
            aria-hidden
            className={cn(
              'ml-4 flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg transition-colors',
              current ? 'bg-white/20 text-primary-foreground' : navTile(item.href, item.tone),
            )}
          >
            <NavIcon
              icon={Icon}
              href={item.href}
              className="size-[1.125rem]"
            />
          </button>
        ) : (
          <span
            className={cn(
              'ml-4 flex size-7 shrink-0 items-center justify-center rounded-lg transition-colors',
              current ? 'bg-white/20 text-primary-foreground' : navTile(item.href, item.tone),
            )}
            aria-hidden
          >
            <NavIcon
              icon={Icon}
              href={item.href}
              className="size-[1.125rem]"
            />
          </span>
        )}

        <Link
          href={item.href}
          onClick={onNavigate}
          aria-current={active ? 'page' : undefined}
          className={cn(
            'flex h-9 min-w-0 flex-1 items-center gap-3 rounded-full pr-1 pl-3 text-sm transition-colors',
            'focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar focus-visible:outline-none',
            current
              ? 'font-semibold'
              : active
                ? 'font-semibold text-sidebar-accent-foreground'
                : 'font-medium text-foreground/80 group-hover:text-sidebar-hover-foreground',
          )}
        >
          <span className="truncate">{item.label}</span>
          <NavBadge href={item.href} className="static ml-auto shrink-0 ring-0" />
          {readOnly && (
            <Lock
              className={cn(
                'size-3 shrink-0',
                // `warning-strong` is a dark amber chosen to be read on white,
                // and it disappears into the hovered row. The lighter fill is
                // the same warning, legible on the darker ground.
                current ? 'text-primary-foreground' : 'text-warning-strong group-hover:text-warning',
              )}
              aria-label="Read only this year"
            />
          )}
        </Link>

        {hasChildren ? (
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            aria-label={`${open ? 'Collapse' : 'Expand'} ${item.label}`}
            className={cn(
              'mr-2 flex size-7 shrink-0 items-center justify-center rounded-full transition-colors',
              'focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:outline-none',
              current
                ? 'text-primary-foreground/80 hover:bg-white/20 hover:text-primary-foreground'
                : 'text-muted-foreground group-hover:text-sidebar-hover-foreground hover:bg-white/15',
            )}
          >
            <ChevronDown
              className={cn('size-3.5 transition-transform duration-150', !open && '-rotate-90')}
              aria-hidden
            />
          </button>
        ) : (
          <span className="w-9 shrink-0" aria-hidden />
        )}
      </div>

      {/* Indented, not ruled. A guide line is the idiom of a dense tree; pills
          are the idiom of a soft one, and mixing them gives neither. */}
      {hasChildren && open && (
        <div className="mt-1 mb-1.5 ml-3 space-y-1.5">
          {sections.map((section) => (
            <SidebarSection
              key={section.title}
              section={section}
              tone={item.tone}
              pathname={pathname}
              showHeading={showGroupHeadings && sections.length > 1}
              onLeafNavigate={onLeafNavigate}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * `/fees` must not light up for `/feestructures`, so this compares whole path
 * segments rather than raw prefixes.
 */
function isUnder(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

function isLeafActive(link: NavLinkDef, pathname: string): boolean {
  if (link.exact ? pathname === link.href : isUnder(pathname, link.href)) return true;
  return link.match?.some((href) => isUnder(pathname, href)) ?? false;
}

function SidebarSection({
  section,
  tone,
  pathname,
  showHeading,
  onLeafNavigate,
}: {
  section: NavSection;
  /** The module's tone, handed to every row that does not state its own. */
  tone?: NavTone;
  pathname: string;
  showHeading: boolean;
  onLeafNavigate: () => void;
}) {
  const hasActiveLeaf = section.links.some((link) => isLeafActive(link, pathname));
  const [open, setOpen] = useState(
    section.collapsible ? (hasActiveLeaf ? true : !section.defaultCollapsed) : true
  );

  // If a section becomes active (e.g. from global search), make sure it opens
  if (hasActiveLeaf && !open && section.collapsible) {
    setOpen(true);
  }

  return (
    <div className="space-y-0.5">
      {showHeading && (
        section.collapsible ? (
          <button
            type="button"
            onClick={() => setOpen(!open)}
            className="flex w-full items-center justify-between px-4 pt-1 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring rounded-sm"
          >
            {section.title}
            <ChevronDown
              className={cn('size-3.5 transition-transform duration-150', !open && '-rotate-90')}
              aria-hidden
            />
          </button>
        ) : (
          <p className="eyebrow px-4 pt-1 pb-1">{section.title}</p>
        )
      )}
      
      {open && (
        <ul className="space-y-0.5">
          {section.links.map((link) => (
            <li key={link.href}>
              <LeafLink
                link={link}
                tone={tone}
                pathname={pathname}
                onNavigate={onLeafNavigate}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function LeafLink({
  link,
  tone,
  pathname,
  onNavigate,
}: {
  link: NavLinkDef;
  /** The module's tone, worn by every row that does not state its own. */
  tone?: NavTone;
  pathname: string;
  onNavigate?: () => void;
}) {
  const active = isLeafActive(link, pathname);
  // Optional by design — see `NavLink.icon`. A module that has not been given
  // glyphs keeps the plain rows it had.
  const Icon = link.icon;
  const hover = useHoverPrefetch(link.href);

  return (
    <Link
      href={link.href}
      {...hover}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex h-9 items-center gap-2.5 rounded-full px-4 text-sm transition-colors',
        'focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar focus-visible:outline-none',
        active
          ? 'bg-primary font-semibold text-primary-foreground shadow-xs'
          : 'text-muted-foreground hover:bg-sidebar-hover hover:text-sidebar-hover-foreground',
      )}
    >
      {Icon && (
        <NavIcon
          icon={Icon}
          href={link.href}
          trigger="inline"
          className={cn(
            'size-4 shrink-0',
            // See `TONE_INK`. Dropped on the selected row, whose dark ground a
            // tone colour either disappears into or fights.
            active ? 'text-primary-foreground' : TONE_INK[link.tone ?? tone ?? 'primary'],
          )}
        />
      )}
      <span className="truncate">{link.label}</span>
      <NavBadge href={link.href} className="static ml-auto shrink-0 ring-0" />
    </Link>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * Every module with its sections, with anything the caller cannot open removed
 * — and any section that empties out removed with it, so nobody is shown a
 * heading over nothing.
 *
 * Settings is the exception. It lists the modules it configures, one row each,
 * and the settings themselves are on the page that row opens. Enumerating all
 * thirty-four here made Settings taller than the other seven modules put
 * together, and filed a screen touched twice a year at the same level as the
 * one opened every morning. Both levels still derive from `SETTINGS_GROUPS`,
 * so the menu and the pages cannot drift apart.
 */
function useTree(items: NavItem[], access: AccessContext): TreeNode[] {
  return useMemo(
    () =>
      items.map((item) => {
        if (item.href === '/settings') return { item, sections: settingsSections(access) };

        const sections = (MODULE_SECTIONS[item.href] ?? [])
          .map((section) => ({
            ...section,
            // `link.self`: drawn for anybody in the tenant because the route
            // decides, not a page grant. See `NavLink.self`.
            links: section.links.filter(
              (link) => link.self === true || canView(access, link.page),
            ),
          }))
          .filter((section) => section.links.length > 0);

        return { item, sections };
      }),
    [items, access],
  );
}

/**
 * One row per settings group, kept only where the caller can open something
 * inside it — a row leading to a page of things they may not see is worse than
 * no row. The row carries a viewable entry's permission so the group is gated
 * by something real, and every entry's href as `match`, so opening Fee Types
 * still shows the reader which group they are standing in.
 */
function settingsSections(access: AccessContext): NavSection[] {
  const links = SETTINGS_GROUPS.flatMap<NavLinkDef>((group) => {
    const permitted = group.entries.filter((entry) => canView(access, entry.page));
    if (permitted.length === 0) return [];
    return [
      {
        href: `/settings/${group.slug}`,
        label: group.title,
        page: permitted[0].page,
        exact: true,
        match: permitted.map((entry) => entry.href),
      },
    ];
  });

  return links.length > 0 ? [{ title: 'Settings', links }] : [];
}

/**
 * Narrows the tree to what matches.
 *
 * A hit on the module's own name keeps that module whole — searching "fees"
 * should show what is in Fees, not an empty branch. A hit on a group heading
 * keeps the group, since "configuration" is how somebody looks for the things
 * filed under it.
 */
function useFilteredTree(tree: TreeNode[], query: string) {
  return useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return { nodes: tree, matchCount: tree.length };

    const nodes = tree.flatMap<TreeNode>((node) => {
      if (node.item.label.toLowerCase().includes(needle)) return [node];

      const sections = node.sections
        .map((section) => ({
          ...section,
          links: section.title.toLowerCase().includes(needle)
            ? section.links
            : section.links.filter((link) => link.label.toLowerCase().includes(needle)),
        }))
        .filter((section) => section.links.length > 0);

      return sections.length > 0 ? [{ ...node, sections }] : [];
    });

    return { nodes, matchCount: nodes.length };
  }, [tree, query]);
}
