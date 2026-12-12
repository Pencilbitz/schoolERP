'use client';

import {
  ArrowRight,
  ChevronDown,
  School,
  Search,
  Settings2,
  type LucideIcon,
} from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { ScrollArea } from '@/components/ui/scroll-area';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { isActiveRoute } from '@/components/layout/app-sidebar';
import { navTile, NavIcon, TONE_INK } from '@/components/layout/nav-icon';
import { NavBadge } from '@/features/communication/nav-badges';
import { MenuSearch } from '@/components/layout/menu-search';
import type { AcademicYearContext } from '@/lib/academic-year';
import { canView, type AccessContext } from '@/lib/auth/permissions';
import {
  MODULE_SECTIONS,
  SETTINGS_GROUPS,
  type NavItem,
  type NavSection,
  type NavTone,
} from '@/lib/navigation';
import { useHoverPrefetch } from '@/components/layout/hover-prefetch';
import { MarkTile } from '@/features/auth/brand-mark';
import { cn } from '@/lib/utils';

/**
 * A floating rail of coloured glyphs, and a floating panel that opens beside it.
 *
 * ── The colour is doing work, not decorating ───────────────────────────────
 * Once the labels are gone, a column of identical grey glyphs is a column of
 * shapes nobody can tell apart without hovering every one — the exact failure a
 * rail exists to avoid. A tinted tile per module gives each one a fixed,
 * findable target: the eye reaches the amber square for Staff before it has
 * identified the glyph inside it, and it is the same square whether the row is
 * idle, hovered or current.
 *
 * That is why the tints came OUT of the expanded version and back IN here.
 * Beside their own labels, eight tinted blocks compete with the one row that
 * matters; without labels they are the only way to aim.
 *
 * ── Click, not hover ───────────────────────────────────────────────────────
 * Hover opens panels nobody asked for: crossing the rail on the way to the page
 * flicks three of them open in turn, each covering the content underneath. A
 * click is a decision, and it is the same decision on a touchscreen, where
 * hover does not exist at all.
 *
 * ── Both pieces float ──────────────────────────────────────────────────────
 * The rail is a card on the canvas rather than a wall bolted to the window, and
 * the panel is a second card beside it rather than a slab welded to its edge.
 * The gap between them is what says the panel is a thing that came and will go.
 *
 * ── The panel leaves on its own ────────────────────────────────────────────
 * A click on the page, Escape, or choosing a destination. The outside click is
 * heard on the document rather than through a transparent overlay, because an
 * overlay swallows the first click on whatever is under it — you would dismiss
 * the menu and then have to click the button again. On the document that first
 * click does what it was aimed at AND closes the panel, which is what "click
 * anywhere" means to the person doing it.
 */

interface AppRailProps {
  schoolName: string;
  schoolCode: string;
  logoUrl: string | null;
  items: NavItem[];
  year: AcademicYearContext;
  access: AccessContext;
  portalOpen?: boolean;
  onNavigate?: () => void;
}

/**
 * 36px.
 *
 * This was 44 — the smallest square a finger reliably hits — and shrinking it
 * is a deliberate trade, not a tidy-up. The rail is the pointer surface: it is
 * the desktop shell's column, and touch gets `AppDock`, whose squares stay at
 * 44 for exactly the reason this one no longer needs to. What buys the change
 * is height. Eighteen modules at 44 plus their gaps ran past the fold on a
 * laptop, and a menu you have to scroll to reach the bottom of has stopped
 * being a menu you can aim at.
 *
 * 36 is still comfortably above the 24px WCAG 2.2 minimum, and the row's hit
 * area is the whole square rather than the glyph inside it.
 *
 * The gap on the list below went the other way — 4px back up to 8 — and the two
 * are not in tension. Height came from the SQUARES, which is where there was
 * slack; the space BETWEEN them is what stops fifteen chips of one colour
 * reading as a single striped band, and it got scarcer, not less necessary,
 * when the per-module hues went. The column still ends up shorter than it
 * started: 850px at 44+6, 744px at 36+8.
 */
const GLYPH =
  'flex size-9 shrink-0 items-center justify-center rounded-xl transition-all ' +
  'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';

export function AppRail({
  schoolName,
  schoolCode,
  logoUrl,
  items,
  year,
  access,
  portalOpen = false,
  onNavigate,
}: AppRailProps) {
  const pathname = usePathname();
  const [open, setOpen] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const root = useRef<HTMLDivElement>(null);

  /**
   * Open a panel, or shut the one already open.
   *
   * The filter is cleared on every switch. Carrying it across means opening
   * Fees and finding four of its nine pages missing, for a word you typed into
   * a different module a minute ago.
   */
  function toggle(key: string) {
    setQuery('');
    setOpen((current) => (current === key ? null : key));
  }

  useEffect(() => {
    if (!open) return;

    function onPointerDown(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(null);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(null);
    }

    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const settingsGroups = useMemo(
    () =>
      SETTINGS_GROUPS.map((group) => ({
        ...group,
        entries: group.entries.filter((entry) => canView(access, entry.page)),
      })).filter((group) => group.entries.length > 0),
    [access],
  );

  function follow() {
    setOpen(null);
    onNavigate?.();
  }

  const openItem = items.find((item) => item.href === open) ?? null;
  const showSettings = open === 'settings';
  const needle = query.trim().toLowerCase();

  // Sections keep their heading only while they still have a link under it —
  // a filtered panel of empty headings is worse than a short list.
  const sections = (MODULE_SECTIONS[openItem?.href ?? ''] ?? [])
    .map((section) => ({
      ...section,
      links: section.links.filter(
        // `link.self`: the route authorises on the row in front of it, not on
        // a grant this session can be asked about. See `NavLink.self`.
        (link) =>
          (link.self === true || canView(access, link.page)) &&
          link.label.toLowerCase().includes(needle),
      ),
    }))
    .filter((section) => section.links.length > 0);

  const groups = settingsGroups.filter((group) => group.title.toLowerCase().includes(needle));
  const destinations = sections.reduce((total, section) => total + section.links.length, 0);
  const empty = showSettings ? groups.length === 0 : destinations === 0;

  return (
    <div ref={root} className="relative flex h-full">
      {/* ---- The rail ---------------------------------------------------- */}
      <nav
        aria-label="Modules"
        className="glass-panel flex h-full w-[4.75rem] shrink-0 flex-col items-center gap-1 rounded-2xl border border-sidebar-border py-3"
      >
        <RailButton
          label={schoolName}
          href="/dashboard"
          onNavigate={follow}
          className="mb-1 bg-primary-subtle text-primary"
        >
          {logoUrl ? (
            <Image
              src={logoUrl}
              alt=""
              width={26}
              height={26}
              className="size-[1.6rem] rounded-md object-contain"
              unoptimized
            />
          ) : (
            /* Their logo if they have one, the product's mark if they do not —
               a graduation cap is every school and therefore none of them. */
            <MarkTile className="size-[1.6rem] rounded-md" />
          )}
        </RailButton>

        {/* Search every page in every module, and the school's records — see
            `menu-search.tsx`. A panel like any module's, so it opens, closes
            and gives way to another square exactly as they do. */}
        <RailButton
          label="Search"
          expanded={open === 'search'}
          onClick={() => toggle('search')}
          className={cn(
            navTile(undefined, 'primary'),
            'mb-1 hover:brightness-95',
            open === 'search' && 'ring-2 ring-ring ring-offset-2 ring-offset-sidebar',
          )}
        >
          <Image
            src="/nav-3d/search.png"
            alt=""
            width={28}
            height={28}
            className="size-7 object-contain"
            unoptimized
          />
        </RailButton>

        {/* `min-h-0` is what makes this scroll, and it is not optional: a flex
            child's default `min-height: auto` sizes it to its CONTENT, so
            without it the list grows past the rail card instead of scrolling
            inside it and the last modules sit below the rounded edge with no
            way to reach them. Sixteen modules need ~866px; a 768px laptop gives
            the card 744px, so roughly three fall off — which is exactly what
            happened when Payroll was added as the sixteenth.

            The same note is on the panel's ScrollArea below, for the same
            reason. The brand tile stays OUTSIDE this box on purpose, so it
            stays put while the modules move under it. */}
        <ScrollArea className="w-full min-h-0 flex-1">
          <ul className="flex flex-col items-center gap-2 px-3 py-0.5">
            {items.map((item) => {
              const active = isActiveRoute(pathname, item);
              const Icon = item.icon;
              // Settings arrives in `items` from PRIMARY_NAV like any other
              // module. It has no MODULE_SECTIONS entry — its panel is built
              // from SETTINGS_GROUPS — so it is keyed separately and would
              // otherwise be the one module with no way in.
              const isSettings = item.href === '/settings';
              const key = isSettings ? 'settings' : item.href;
              const hasPanel =
                isSettings ? settingsGroups.length > 0 : (MODULE_SECTIONS[item.href] ?? []).length > 0;
              const expanded = open === key;

              // Current and open are two different states and both are worth
              // seeing: the ring says "this panel is showing", the raised
              // shadow says "this is the page you are on".
              const tile = cn(
                navTile(item.href, item.tone),
                'hover:brightness-95',
                active && 'shadow-md',
                expanded && 'ring-2 ring-ring ring-offset-2 ring-offset-sidebar',
              );

              return (
                <li key={item.href} className="relative">
                  <NavBadge href={item.href} />
                  {hasPanel ? (
                    <RailButton
                      label={item.label}
                      expanded={expanded}
                      current={active}
                      onClick={() => toggle(key)}
                      className={tile}
                    >
                      <NavIcon
                        icon={Icon}
                        href={item.href}
                        trigger="self"
                        className="size-5"
                      />
                    </RailButton>
                  ) : (
                    <RailButton
                      label={item.label}
                      href={item.href}
                      current={active}
                      onNavigate={follow}
                      className={tile}
                    >
                      <NavIcon
                        icon={Icon}
                        href={item.href}
                        trigger="self"
                        className="size-5"
                      />
                    </RailButton>
                  )}
                </li>
              );
            })}
          </ul>
        </ScrollArea>
      </nav>

      {/* ---- The panel, floating beside it -------------------------------
          Why it starts 2.75rem down: the app header is 56px tall, sticky and
          at z-40. The panel used to open at the top of the rail, which put its
          own heading underneath that bar — a strip of colour behind
          translucent chrome, unreadable. The rail's card already begins 12px
          below the viewport, so 56 − 12 = 44px clears the header exactly, and
          the panel now floats over the CONTENT, which is the only thing it was
          ever meant to cover. */}
      {(openItem || showSettings) && (
        // The surface is opaque, and that is a legibility fix rather than a
        // taste one: at 50% over a blur, the dashboard underneath came through
        // as grey smudges sitting directly on top of the group descriptions —
        // a menu that looks dirty and reads worse. Same colour, no bleed. The
        // `backdrop-blur` went with it: nothing shows through an opaque box, so
        // it was buying a compositing layer and no pixels.
        <div className="absolute top-11 left-[calc(4.75rem+0.625rem)] z-30 flex h-[calc(100%-2.75rem)] w-[17rem] flex-col overflow-hidden rounded-2xl border border-info/30 bg-info-subtle shadow-xl">
          {/* The heading carries the module's own glyph and tint. The panel is
              a second surface arriving over the page, and repeating the mark
              from the square you just pressed is what ties it back to the
              thing you pressed. */}
          {/* A shade deeper than the body it sits on — the same relationship the
              translucent version had, now expressed as a tint over an opaque
              surface rather than as a difference in how much page shows
              through. */}
          <div className="flex shrink-0 items-center gap-2.5 border-b border-info/25 bg-info/10 px-3.5 py-3">
            <span
              className={cn(
                'flex size-9 shrink-0 items-center justify-center rounded-lg',
                showSettings
                  ? navTile('/settings', 'neutral')
                  : navTile(openItem?.href, openItem?.tone),
              )}
              aria-hidden
            >
              {showSettings ? (
                <NavIcon icon={Settings2} href="/settings" className="size-4.5" />
              ) : (
                openItem && (
                  <NavIcon icon={openItem.icon} href={openItem.href} className="size-4.5" />
                )
              )}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold tracking-tight">
                {showSettings ? 'Settings' : openItem?.label}
              </span>
              {/* Not the school name. It is already on screen, and a panel that
                  repeats its neighbour is two labels competing to identify the
                  same thing. How big the thing you opened is, is useful. */}
              <span className="block truncate text-xs text-muted-foreground">
                {showSettings
                  ? `${groups.length} of ${settingsGroups.length} groups`
                  : `${destinations} ${destinations === 1 ? 'page' : 'pages'}`}
              </span>
            </span>
          </div>

          {/* Only where there is enough to hunt through. A filter over four
              rows is a control that costs more attention than it saves. */}
          {(showSettings ? settingsGroups.length : destinations + (needle ? 1 : 0)) > 6 && (
            <div className="shrink-0 border-b border-info/25 px-3 py-2">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search this menu"
                  aria-label={`Search ${showSettings ? 'settings' : (openItem?.label ?? 'menu')}`}
                  className="h-8 w-full rounded-lg border border-info/30 bg-sidebar pr-2 pl-8 text-sm placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                />
              </div>
            </div>
          )}

          {/* min-h-0 is what makes this scroll: without it the flex child sizes
              to its content and the panel grows past the viewport instead. */}
          <ScrollArea className="min-h-0 flex-1">
            <div className="space-y-4 px-2 py-3">
              {/* Two different empties. A filter that found nothing is the
                  common one; a panel whose every destination this role may not
                  open is the other, and it used to read `Nothing here matches
                  “”` — a search result for a search nobody had run. */}
              {empty && (
                <p className="px-3 py-6 text-center text-sm text-muted-foreground">
                  {needle
                    ? `Nothing here matches “${query.trim()}”.`
                    : 'Nothing here you can open.'}
                </p>
              )}

              {showSettings
                ? // One row per group opening its own page, not a nest of
                  // thirty-four. A menu has no room for the sentence each
                  // setting needs; the group page has.
                  //
                  // Its own list, with its own spacing. The `space-y-4` on the
                  // box outside is the gap between a module's SECTIONS, and
                  // settings has no sections — so every row was inheriting a
                  // 16px gap meant to separate headed groups, which stretched
                  // fourteen two-line rows to 960px and left four of them below
                  // the fold on a 900px screen. Rows sit `space-y-0.5` apart
                  // here exactly as they do under a module's heading.
                  (
                    <ul className="space-y-0.5">
                      {groups.map((group) => (
                        <li key={group.slug}>
                          <PanelLink
                            href={`/settings/${group.slug}`}
                            label={group.title}
                            detail={group.description}
                            icon={group.icon}
                            tone={group.tone}
                            active={pathname === `/settings/${group.slug}`}
                            onNavigate={follow}
                          />
                        </li>
                      ))}
                    </ul>
                  )
                : sections.map((section) => (
                    <RailSection 
                      key={section.title} 
                      section={section} 
                      tone={openItem?.tone} 
                      pathname={pathname} 
                      onNavigate={follow} 
                    />
                  ))}
            </div>
          </ScrollArea>

          {/* In the module it belongs to, and only while admission is genuinely
              open — a card advertising a portal that turns visitors away is
              worse than no card. */}
          {portalOpen && openItem?.href === '/admission' && (
            <div className="shrink-0 border-t border-info/25 p-3">
              <div className="rounded-xl bg-primary-subtle p-3.5">
                <p className="text-[11px] font-medium tracking-wide text-primary-subtle-foreground uppercase">
                  Admissions open
                </p>
                <p className="mt-0.5 flex items-center gap-2 text-sm font-semibold tracking-tight text-primary-subtle-foreground">
                  <School className="size-4 shrink-0" aria-hidden />
                  {year.selected?.name ?? 'This session'}
                </p>
                <Link
                  href="/admission-login"
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2.5 flex h-8 items-center justify-center gap-1.5 rounded-lg bg-primary text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  View admission portal
                  <ArrowRight className="size-3.5" aria-hidden />
                </Link>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Placed like a module's panel — see the note above it for why it
          starts 2.75rem down — and a little wider, because a record row carries
          a number beside its name. */}
      {open === 'search' && (
        <MenuSearch
          items={items}
          access={access}
          onNavigate={follow}
          className="absolute top-11 left-[calc(4.75rem+0.625rem)] z-30 h-[calc(100%-2.75rem)] w-[20rem]"
        />
      )}

      <span className="sr-only">{schoolCode}</span>
    </div>
  );
}

/**
 * One square on the rail.
 *
 * The tooltip is not decoration: with the labels gone it is the only thing
 * naming the destination for a sighted user, and the `sr-only` text is the only
 * thing naming it for everyone else. Both, on every square.
 */
function RailButton({
  label,
  href,
  onClick,
  onNavigate,
  current,
  expanded,
  className,
  children,
}: {
  label: string;
  href?: string;
  onClick?: () => void;
  onNavigate?: () => void;
  current?: boolean;
  expanded?: boolean;
  className?: string;
  children: ReactNode;
}) {
  /* Hooks cannot be conditional and this square is sometimes a button, so the
     handler is built either way and spread only onto the anchor. */
  const hover = useHoverPrefetch(href ?? '');

  const content = (
    <>
      {children}
      <span className="sr-only">{label}</span>
    </>
  );

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {href ? (
          <Link
            href={href}
            {...hover}
            onClick={onNavigate}
            aria-current={current ? 'page' : undefined}
            className={cn(GLYPH, className)}
          >
            {content}
          </Link>
        ) : (
          <button
            type="button"
            suppressHydrationWarning
            onClick={onClick}
            aria-expanded={expanded}
            aria-current={current ? 'page' : undefined}
            className={cn(GLYPH, className)}
          >
            {content}
          </button>
        )}
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

function PanelLink({
  href,
  label,
  detail,
  icon: Icon,
  tone,
  active,
  onNavigate,
}: {
  href: string;
  label: string;
  detail?: string;
  /**
   * Optional by design — see `NavLink.icon`. A section either marks every row
   * or marks none, so the indent below is applied only when a glyph is there
   * to fill it and an unmarked list keeps its old flush-left alignment.
   */
  icon?: LucideIcon;
  /**
   * What the glyph is coloured with. A row states its own only where the
   * colour carries meaning; otherwise this is the MODULE's tone, handed down
   * by the panel, so a submenu reads as one colour with a few marked rows.
   */
  tone?: NavTone;
  active: boolean;
  onNavigate?: () => void;
}) {
  return (
    <Link
      href={href}
      {...useHoverPrefetch(href)}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'group block rounded-lg px-3 py-2 text-sm transition-colors',
        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        // The same dark hover the expanded menu uses. This panel IS the menu
        // while the rail is collapsed, and a row that highlighted one way in one
        // state and another way in the other would read as two different lists.
        active
          ? 'bg-primary font-medium text-primary-foreground'
          : 'text-foreground hover:bg-sidebar-hover hover:text-sidebar-hover-foreground',
      )}
    >
      <span className="flex items-center gap-2.5">
        {Icon && (
          <NavIcon
            icon={Icon}
            href={href}
            trigger="inline"
            className={cn(
              'size-4 shrink-0',
              // Coloured by what the row IS — see `TONE_INK`. On the selected
              // row the colour is dropped for the row's own ink: a tone colour
              // on the dark selected ground is either invisible or a second
              // mark competing with the label beside it.
              active ? 'text-primary-foreground' : TONE_INK[tone ?? 'primary'],
            )}
          />
        )}
        <span className="block truncate">{label}</span>
        <NavBadge href={href} className="static ml-auto shrink-0 ring-0" />
      </span>
      {detail && (
        <span
          className={cn(
            'block truncate text-xs',
            Icon && 'pl-[26px]',
            active
              ? 'text-primary-foreground/75'
              : 'text-muted-foreground group-hover:text-sidebar-hover-foreground/75',
          )}
        >
          {detail}
        </span>
      )}
    </Link>
  );
}

function RailSection({
  section,
  tone,
  pathname,
  onNavigate,
}: {
  section: NavSection;
  /** The module's tone, worn by every row that does not state its own. */
  tone?: NavTone;
  pathname: string;
  onNavigate?: () => void;
}) {
  const hasActiveLeaf = section.links.some((link) => 
    link.exact
      ? pathname === link.href
      : pathname === link.href || pathname.startsWith(`${link.href}/`) || (link.match ?? []).some((m) => pathname.startsWith(m))
  );
  const [open, setOpen] = useState(
    section.collapsible ? (hasActiveLeaf ? true : !section.defaultCollapsed) : true
  );

  // If a section becomes active (e.g. from global search), make sure it opens
  if (hasActiveLeaf && !open && section.collapsible) {
    setOpen(true);
  }

  return (
    <div>
      {section.collapsible ? (
        <button
          type="button"
          onClick={() => setOpen(!open)}
          className="flex w-full items-center justify-between px-2 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
        >
          {section.title}
          <ChevronDown
            className={cn('size-3.5 transition-transform duration-150', !open && '-rotate-90')}
            aria-hidden
          />
        </button>
      ) : (
        <p className="px-2 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
          {section.title}
        </p>
      )}
      
      {open && (
        <ul className="space-y-0.5 mb-2">
          {section.links.map((link) => (
            <li key={link.href}>
              <PanelLink
                href={link.href}
                label={link.label}
                icon={link.icon}
                tone={link.tone ?? tone}
                active={
                  link.exact
                    ? pathname === link.href
                    : pathname === link.href ||
                      pathname.startsWith(`${link.href}/`) ||
                      (link.match ?? []).some((m) => pathname.startsWith(m))
                }
                onNavigate={onNavigate}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
