'use client';

import {
  ArrowRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  School,
  Search,
  type AppIcon,
} from '@/components/icon-set';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type ReactElement } from 'react';

import { ScrollArea } from '@/components/ui/scroll-area';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { isActiveRoute } from '@/components/layout/app-sidebar';
import { useHoverPrefetch } from '@/components/layout/hover-prefetch';
import { MenuSearch } from '@/components/layout/menu-search';
import { MarkTile } from '@/features/auth/brand-mark';
import { NavDot } from '@/features/communication/nav-badges';
import type { AcademicYearContext } from '@/lib/academic-year';
import { canView, type AccessContext } from '@/lib/auth/permissions';
import { MODULE_SECTIONS, type NavItem, type NavLink, type NavSection } from '@/lib/navigation';
import { RAIL_COOKIE } from '@/lib/navigation-prefs';
import { cn } from '@/lib/utils';

/**
 * The side menu: one white card, two widths (redesigned 2026-12-12).
 *
 * ── Collapsed: icons ───────────────────────────────────────────────────────
 * A narrow column of plain stroke icons — no coloured tiles. The page you are
 * on wears a soft lilac square; everything else is ink on white until hovered.
 * A module with pages opens a panel beside the column on click (never on hover:
 * crossing the column on the way to the page would flick panels open in turn).
 * The panel leaves on its own — a click anywhere, Escape, or a destination.
 *
 * ── Expanded: labels ───────────────────────────────────────────────────────
 * The same list with names, and a module's pages unfold underneath it in place
 * rather than in a panel — there is room for them now, and a tree keeps the
 * module you are in visible while you move between its pages. The module you
 * are on opens on its own.
 *
 * ── The bottom group ───────────────────────────────────────────────────────
 * Help Desk and Chat sit at the foot, as plain links: they are where you go
 * for help and for messages, not modules you work in all day. Settings and
 * your profile are not in the menu at all: Settings is a button in the top
 * bar, and your profile is in the account menu at its right end.
 *
 * ── Which width ───────────────────────────────────────────────────────────
 * The toggle at the bottom. The choice is kept in the `RAIL_COOKIE` cookie so
 * the server lays the page out at the right width on first paint; the page's
 * left inset follows a `data-rail` attribute on the canvas, which this
 * component updates when the toggle is pressed.
 */

interface AppRailProps {
  schoolName: string;
  schoolCode: string;
  logoUrl: string | null;
  items: NavItem[];
  year: AcademicYearContext;
  access: AccessContext;
  portalOpen?: boolean;
  /** From the `RAIL_COOKIE` cookie, read by the layout. */
  defaultExpanded?: boolean;
  onNavigate?: () => void;
}

/** Help and messages: the foot of the menu. */
const BOTTOM_HREFS = ['/helpdesk', '/chat'];

/** Shown in the top bar instead (see app-header.tsx), so left out here. */
const TOP_BAR_HREFS = ['/settings'];

/*
 * Widths, written out in full so Tailwind sees each class verbatim. The layout
 * mirrors them in its left inset (4.25rem and 15.5rem): the rail is joined to
 * the window edge and the header, so nothing is added to them.
 */
const WIDTH_COLLAPSED = 'w-[4.25rem]';
const WIDTH_EXPANDED = 'w-[15.5rem]';
const PANEL_LEFT_COLLAPSED = 'left-[4.25rem]';
const PANEL_LEFT_EXPANDED = 'left-[15.5rem]';

const FOCUS = 'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';

function linkActive(pathname: string, link: NavLink): boolean {
  if (link.exact) return pathname === link.href;
  return (
    pathname === link.href ||
    pathname.startsWith(`${link.href}/`) ||
    (link.match ?? []).some((m) => pathname.startsWith(m))
  );
}

export function AppRail({
  schoolName,
  schoolCode,
  logoUrl,
  items,
  year,
  access,
  portalOpen = false,
  defaultExpanded = false,
  onNavigate,
}: AppRailProps) {
  const pathname = usePathname();
  const [expanded, setExpanded] = useState(defaultExpanded);
  /** The panel open beside the collapsed column: a module's href, or 'search'. */
  const [open, setOpen] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const root = useRef<HTMLDivElement>(null);

  // The module you are in unfolds in the expanded tree, on load and whenever
  // you arrive in a different one — adjusted during render rather than in an
  // effect, so there is no frame with the wrong branch shut.
  const activeHref = items.find((item) => isActiveRoute(pathname, item))?.href;
  const [unfolded, setUnfolded] = useState<Set<string>>(
    () => new Set(activeHref ? [activeHref] : []),
  );
  const [seenActive, setSeenActive] = useState(activeHref);
  if (activeHref !== seenActive) {
    setSeenActive(activeHref);
    if (activeHref && !unfolded.has(activeHref)) {
      setUnfolded((current) => new Set(current).add(activeHref));
    }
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

  /** Open a panel, or shut the one already open. The filter never carries over. */
  function toggle(key: string) {
    setQuery('');
    setOpen((current) => (current === key ? null : key));
  }

  function unfold(href: string) {
    setUnfolded((current) => {
      const next = new Set(current);
      if (next.has(href)) next.delete(href);
      else next.add(href);
      return next;
    });
  }

  function follow() {
    setOpen(null);
    onNavigate?.();
  }

  function setWidth(next: boolean) {
    setExpanded(next);
    setOpen(null);
    setQuery('');
    document.cookie = `${RAIL_COOKIE}=${next ? 'open' : 'closed'}; path=/; max-age=31536000; samesite=lax`;
    const canvas = root.current?.closest<HTMLElement>('[data-rail]');
    if (canvas) canvas.dataset.rail = next ? 'open' : 'closed';
  }

  /** A module's sections, cut to what this person may open (and the filter). */
  function sectionsOf(href: string, needle = ''): NavSection[] {
    return (MODULE_SECTIONS[href] ?? [])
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
  }

  const mainItems = items.filter(
    (item) => !BOTTOM_HREFS.includes(item.href) && !TOP_BAR_HREFS.includes(item.href),
  );
  const bottomItems = BOTTOM_HREFS.flatMap((href) => items.filter((item) => item.href === href));

  const openItem = mainItems.find((item) => item.href === open) ?? null;
  const needle = query.trim().toLowerCase();
  const panelSections = openItem ? sectionsOf(openItem.href, needle) : [];
  const destinations = panelSections.reduce((total, section) => total + section.links.length, 0);

  function renderItem(item: NavItem, asLink = false) {
    const active = isActiveRoute(pathname, item);
    const sections = asLink ? [] : sectionsOf(item.href);
    const parent = sections.length > 0;
    const isOpen = parent && (expanded ? unfolded.has(item.href) : open === item.href);

    return (
      <li key={item.href} className={cn(!expanded && 'flex justify-center')}>
        <RailRow
          icon={item.icon}
          label={item.label}
          expanded={expanded}
          active={active}
          open={isOpen}
          parent={parent}
          badgeHref={item.href}
          href={parent ? undefined : item.href}
          onClick={parent ? () => (expanded ? unfold(item.href) : toggle(item.href)) : undefined}
          onNavigate={follow}
        />
        {expanded && isOpen && (
          <SubTree sections={sections} pathname={pathname} onNavigate={follow} />
        )}
      </li>
    );
  }

  const logo = logoUrl ? (
    <Image
      src={logoUrl}
      alt=""
      width={32}
      height={32}
      className="size-8 rounded-lg object-contain"
      unoptimized
    />
  ) : (
    /* Their logo if they have one, the product's mark if they do not. */
    <MarkTile className="size-8 rounded-lg" />
  );

  return (
    <div ref={root} className="relative flex h-full">
      <nav
        aria-label="Main menu"
        className={cn(
          'flex h-full shrink-0 flex-col overflow-hidden border-r border-sidebar-border bg-sidebar pb-4',
          'transition-[width] duration-200 ease-out',
          expanded ? cn(WIDTH_EXPANDED, 'px-3') : cn(WIDTH_COLLAPSED, 'px-2'),
        )}
      >
        {/* ---- Brand ------------------------------------------------------
            VisionBitz (2026-12-15): no rule under it. From `lg` the header
            is the top of a panel inset 12px from the window and 64px tall, so
            the row is 76px with 12px on top: the crest centres on the
            header's own middle. */}
        <div
          className={cn(
            'flex h-14 shrink-0 items-center lg:h-[4.75rem] lg:pt-3',
            expanded ? '-mx-3 px-3' : '-mx-2 justify-center px-2',
          )}
        >
          <Tip label={schoolName} on={!expanded}>
            <Link
              href="/dashboard"
              onClick={follow}
              className={cn(
                'flex shrink-0 items-center gap-2.5 rounded-xl',
                FOCUS,
                expanded ? 'min-w-0 flex-1 px-1.5 py-1' : 'size-10 justify-center',
              )}
            >
              <span className="flex size-8 shrink-0 items-center justify-center">{logo}</span>
              {expanded ? (
                <span className="min-w-0 leading-tight">
                  <span className="block truncate text-[13px] font-semibold text-foreground">
                    {schoolName}
                  </span>
                  <span className="block truncate text-[10.5px] font-medium tracking-[0.12em] text-muted-foreground uppercase">
                    {schoolCode}
                  </span>
                </span>
              ) : (
                <span className="sr-only">{schoolName}</span>
              )}
            </Link>
          </Tip>
        </div>

        {/* ---- Search: every page in every module, and the school's records */}
        <div className={cn('mt-3 shrink-0', !expanded && 'flex justify-center')}>
          <RailRow
            icon={Search}
            label="Quick Search"
            expanded={expanded}
            active={false}
            open={open === 'search'}
            onClick={() => toggle('search')}
          />
        </div>

        {/* ---- Modules ----------------------------------------------------
            `min-h-0` is what makes this scroll: a flex child's default
            `min-height: auto` sizes it to its content, and the last modules
            would sit below the card's rounded edge with no way to reach them.
            The mask fades the last row out rather than slicing it in half
            against the foot; the bottom padding lets the final module scroll
            clear of the fade. */}
        <ScrollArea className="mt-1 min-h-0 w-full flex-1 [mask-image:linear-gradient(to_bottom,black_calc(100%-1.75rem),transparent)]">
          <ul className="flex flex-col gap-1 p-0.5 pb-6">{mainItems.map((item) => renderItem(item))}</ul>
        </ScrollArea>

        {/* ---- The foot: help and messages, then the width toggle --------- */}
        <div className="mt-3 flex shrink-0 flex-col gap-1">
          {bottomItems.length > 0 && (
            <ul className="flex flex-col gap-1 p-0.5">
              {bottomItems.map((item) => renderItem(item, true))}
            </ul>
          )}

          <button
            suppressHydrationWarning
            type="button"
            onClick={() => setWidth(!expanded)}
            aria-label={expanded ? 'Collapse menu' : 'Expand menu'}
            aria-expanded={expanded}
            className={cn(
              'mt-1 flex h-8 w-full items-center justify-center rounded-lg bg-sidebar-accent/50 text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground',
              FOCUS,
            )}
          >
            {expanded ? <ChevronLeft className="size-4" /> : <ChevronRight className="size-4" />}
          </button>
        </div>
      </nav>

      {/* ---- A module's panel, beside the collapsed column ----------------
          Joined to the rail: flush against its right edge and starting under
          the header (z-40) so it never covers it — 56px below `lg`, and from
          `lg` level with the foot of the 64px header in the inset panel,
          rounded on its free side. It floats over the content only. */}
      {!expanded && openItem && (
        <div
          className={cn(
            'absolute top-14 z-30 flex h-[calc(100%-3.5rem)] w-[17rem] flex-col overflow-hidden border-r border-sidebar-border bg-popover shadow-xl lg:top-[4.75rem] lg:h-[calc(100%-5.5rem)] lg:rounded-r-2xl lg:border-r-0',
            PANEL_LEFT_COLLAPSED,
          )}
        >
          <div className="flex shrink-0 items-center gap-2.5 border-b border-sidebar-border px-3.5 py-3">
            <span
              className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-sidebar-accent text-sidebar-accent-foreground"
              aria-hidden
            >
              <openItem.icon className="size-[18px]" />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold tracking-tight">{openItem.label}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {destinations} {destinations === 1 ? 'page' : 'pages'}
              </span>
            </span>
          </div>

          {/* Only where there is enough to hunt through. */}
          {destinations + (needle ? 1 : 0) > 6 && (
            <div className="shrink-0 border-b border-sidebar-border px-3 py-2">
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
                  aria-label={`Search ${openItem.label}`}
                  className={cn(
                    'h-8 w-full rounded-lg border border-sidebar-border bg-background pr-2 pl-8 text-sm placeholder:text-muted-foreground',
                    FOCUS,
                  )}
                />
              </div>
            </div>
          )}

          <ScrollArea className="min-h-0 flex-1">
            <div className="px-2 py-3">
              {destinations === 0 ? (
                <p className="px-3 py-6 text-center text-sm text-muted-foreground">
                  {needle ? `Nothing here matches “${query.trim()}”.` : 'Nothing here you can open.'}
                </p>
              ) : (
                panelSections.map((section) => (
                  <PanelSection
                    key={section.title}
                    section={section}
                    pathname={pathname}
                    onNavigate={follow}
                  />
                ))
              )}
            </div>
          </ScrollArea>

          {/* Only in Admission, and only while the public form is open. */}
          {portalOpen && openItem.href === '/admission' && (
            <div className="shrink-0 border-t border-sidebar-border p-3">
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
                  className={cn(
                    'mt-2.5 flex h-8 items-center justify-center gap-1.5 rounded-lg bg-primary text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/90',
                    FOCUS,
                  )}
                >
                  View admission portal
                  <ArrowRight className="size-3.5" aria-hidden />
                </Link>
              </div>
            </div>
          )}
        </div>
      )}

      {open === 'search' && (
        <MenuSearch
          items={items}
          access={access}
          onNavigate={follow}
          className={cn(
            'absolute top-14 z-30 h-[calc(100%-3.5rem)] w-[20rem] rounded-none border-0 border-r lg:top-[4.75rem] lg:h-[calc(100%-5.5rem)] lg:rounded-r-2xl lg:border-r-0',
            expanded ? PANEL_LEFT_EXPANDED : PANEL_LEFT_COLLAPSED,
          )}
        />
      )}
    </div>
  );
}

/** A tooltip only while the labels are hidden — it is the only name a glyph has then. */
function Tip({ label, on, children }: { label: string; on: boolean; children: ReactElement }) {
  if (!on) return children;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

/** One entry: a square when collapsed, a labelled row when expanded. */
function RailRow({
  icon: Icon,
  label,
  expanded,
  active,
  open,
  parent = false,
  badgeHref,
  href,
  onClick,
  onNavigate,
}: {
  icon: AppIcon;
  label: string;
  expanded: boolean;
  /** The page you are on is in here. */
  active: boolean;
  /** Its panel (collapsed) or its branch (expanded) is showing. */
  open: boolean;
  /** Has pages under it: a button that opens them rather than a link. */
  parent?: boolean;
  badgeHref?: string;
  href?: string;
  onClick?: () => void;
  onNavigate?: () => void;
}) {
  const hover = useHoverPrefetch(href ?? '');
  const lit = active || open;

  const className = cn(
    'group/row relative flex shrink-0 items-center rounded-xl text-[13px] font-medium transition-colors',
    FOCUS,
    expanded ? 'h-10 w-full gap-3 px-3' : 'size-10 justify-center',
    lit
      ? 'bg-sidebar-accent text-sidebar-accent-foreground'
      : 'text-foreground/90 hover:bg-sidebar-accent/60 hover:text-foreground',
  );

  const body = (
    <>
      <Icon
        className={cn(
          'size-[18px] shrink-0',
          lit ? 'text-sidebar-accent-foreground' : 'text-foreground/85 group-hover/row:text-foreground',
        )}
      />
      {expanded ? (
        <>
          <span className="min-w-0 flex-1 truncate text-left">{label}</span>
          {badgeHref && <NavDot href={badgeHref} className="[&>span:first-child]:ring-0" />}
          {parent && (
            <ChevronDown
              className={cn(
                'size-4 shrink-0 text-muted-foreground transition-transform duration-150',
                open && 'rotate-180',
              )}
            />
          )}
        </>
      ) : (
        <>
          {badgeHref && <NavDot href={badgeHref} className="absolute top-2 right-2" />}
          <span className="sr-only">{label}</span>
        </>
      )}
    </>
  );

  const element = href ? (
    <Link
      href={href}
      {...hover}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={className}
    >
      {body}
    </Link>
  ) : (
    <button
      suppressHydrationWarning
      type="button"
      suppressHydrationWarning
      onClick={onClick}
      aria-expanded={parent ? open : undefined}
      aria-current={active ? 'page' : undefined}
      className={className}
    >
      {body}
    </button>
  );

  return (
    <Tip label={label} on={!expanded}>
      {element}
    </Tip>
  );
}

/** A module's pages, unfolded under it in the expanded menu. */
function SubTree({
  sections,
  pathname,
  onNavigate,
}: {
  sections: NavSection[];
  pathname: string;
  onNavigate?: () => void;
}) {
  // Headings only when there is more than one group to tell apart.
  const titled = sections.length > 1;
  return (
    <div className="mt-0.5 mb-1.5 ml-[1.3rem] space-y-1 border-l border-sidebar-border pl-2.5">
      {sections.map((section) => (
        <SubSection
          key={section.title}
          section={section}
          titled={titled}
          pathname={pathname}
          onNavigate={onNavigate}
        />
      ))}
    </div>
  );
}

function SubSection({
  section,
  titled,
  pathname,
  onNavigate,
}: {
  section: NavSection;
  titled: boolean;
  pathname: string;
  onNavigate?: () => void;
}) {
  const hasActive = section.links.some((link) => linkActive(pathname, link));
  const [shut, setShut] = useState(Boolean(section.collapsible && section.defaultCollapsed && !hasActive));
  const visible = !shut || hasActive;

  return (
    <div>
      {titled &&
        (section.collapsible ? (
          <button
            suppressHydrationWarning
            type="button"
            onClick={() => setShut(!shut)}
            aria-expanded={visible}
            className={cn(
              'flex w-full items-center justify-between rounded-md px-2.5 pt-1.5 pb-0.5 text-[10.5px] font-semibold tracking-wide text-muted-foreground uppercase transition-colors hover:text-foreground',
              FOCUS,
            )}
          >
            {section.title}
            <ChevronDown
              className={cn('size-3 transition-transform duration-150', !visible && '-rotate-90')}
              aria-hidden
            />
          </button>
        ) : (
          <p className="px-2.5 pt-1.5 pb-0.5 text-[10.5px] font-semibold tracking-wide text-muted-foreground uppercase">
            {section.title}
          </p>
        ))}
      {visible && (
        <ul className="space-y-0.5">
          {section.links.map((link) => (
            <li key={link.href}>
              <SubLink
                href={link.href}
                label={link.label}
                active={linkActive(pathname, link)}
                onNavigate={onNavigate}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One page: in the expanded tree, and in the collapsed column's panel. */
function SubLink({
  href,
  label,
  active,
  onNavigate,
}: {
  href: string;
  label: string;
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
        'flex h-8 items-center gap-2 rounded-lg px-2.5 text-[13px] transition-colors',
        FOCUS,
        active
          ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'
          : 'text-foreground/85 hover:bg-sidebar-accent/60 hover:text-foreground',
      )}
    >
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <NavDot href={href} className="[&>span:first-child]:ring-0" />
    </Link>
  );
}

/** A section of the collapsed column's panel: a heading, then its pages. */
function PanelSection({
  section,
  pathname,
  onNavigate,
}: {
  section: NavSection;
  pathname: string;
  onNavigate?: () => void;
}) {
  const hasActive = section.links.some((link) => linkActive(pathname, link));
  const [shut, setShut] = useState(Boolean(section.collapsible && section.defaultCollapsed && !hasActive));
  const visible = !shut || hasActive;

  return (
    <div className="mb-3 last:mb-0">
      {section.collapsible ? (
        <button
          suppressHydrationWarning
          type="button"
          onClick={() => setShut(!shut)}
          aria-expanded={visible}
          className={cn(
            'flex w-full items-center justify-between rounded-sm px-2.5 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase transition-colors hover:text-foreground',
            FOCUS,
          )}
        >
          {section.title}
          <ChevronDown
            className={cn('size-3.5 transition-transform duration-150', !visible && '-rotate-90')}
            aria-hidden
          />
        </button>
      ) : (
        <p className="px-2.5 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
          {section.title}
        </p>
      )}
      {visible && (
        <ul className="space-y-0.5">
          {section.links.map((link) => (
            <li key={link.href}>
              <SubLink
                href={link.href}
                label={link.label}
                active={linkActive(pathname, link)}
                onNavigate={onNavigate}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
