'use client';

import {
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
  type MotionValue,
} from 'framer-motion';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { isActiveRoute } from '@/components/layout/app-sidebar';
import { MenuSearch } from '@/components/layout/menu-search';
import { navTile, NavIcon } from '@/components/layout/nav-icon';
import { NavBadge } from '@/features/communication/nav-badges';
import {
  ModuleMenu,
  moduleDestinations,
  type ModuleDestinationGroup,
} from '@/components/layout/module-menu';
import type { AcademicYearContext } from '@/lib/academic-year';
import type { AccessContext } from '@/lib/auth/permissions';
import type { NavItem } from '@/lib/navigation';
import { useHoverPrefetch } from '@/components/layout/hover-prefetch';
import { cn } from '@/lib/utils';

/**
 * The menu as a dock along the bottom, in the manner of the one every person
 * using this product already has under their other windows.
 *
 * ── What it is for ────────────────────────────────────────────────────────
 * The rail costs 5.5rem of every screen for as long as the app is open. On a
 * 1366×768 laptop — the machine actually on a school office desk — that is 6%
 * of the width permanently spent on navigation, next to tables that want every
 * pixel: a fee register with nine columns, a timetable grid, a mark sheet.
 * The dock gives that width back and takes ~4rem of height it can share with
 * the page, because a page scrolls vertically and does not scroll sideways.
 *
 * ── The magnification is not the joke it looks like ───────────────────────
 * Targets in a dock are small, and a small target at the very bottom edge of
 * the screen is a hard one to hit. The magnification restores the aiming area
 * exactly where the pointer already is — this is Fitts's law being paid off,
 * which is why the Mac has done it for twenty-five years and why it goes away
 * entirely under `prefers-reduced-motion`, where a bar that swells under the
 * cursor is not charming but nauseating.
 *
 * ── It shows the second level, like the rail does ─────────────────────────
 * Pressing a module opens its pages above the dock rather than jumping
 * straight in. This is not decoration either: for most of this product the
 * menu panel is the ONLY route to those pages — `/fees/waivers/approve` is on
 * no dashboard and in no breadcrumb — so a menu shape that dropped it would
 * quietly cost a person eleven fee screens for choosing a different look.
 * Modules with nothing inside them navigate on the first press.
 */

interface AppDockProps {
  items: NavItem[];
  year: AcademicYearContext;
  access: AccessContext;
  onNavigate?: () => void;
}

/** Resting and magnified square, in pixels. */
const BASE = 44;
const PEAK = 68;
/** How far either side of a glyph the pointer still lifts it. */
const REACH = 130;
/** The `open` key for the search panel; module panels are keyed by href, which always starts with "/". */
const SEARCH = 'search';

export function AppDock({ items, year, access, onNavigate }: AppDockProps) {
  const pathname = usePathname();
  const [open, setOpen] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const still = useReducedMotion();

  /**
   * Where the pointer is, in viewport x. `Infinity` means "not over the dock",
   * which resolves to the resting size for every glyph without a second flag
   * to keep in step.
   */
  const pointerX = useMotionValue(Number.POSITIVE_INFINITY);

  /** Each module's pages, resolved once — the permission filter is not free. */
  const menus = useMemo(() => {
    const map = new Map<string, ModuleDestinationGroup[]>();
    for (const item of items) map.set(item.href, moduleDestinations(item, access));
    return map;
  }, [items, access]);

  /* The panel leaves on a click anywhere else, on Escape, and on arrival. The
     listener is on the document rather than behind a transparent overlay,
     because an overlay swallows the first click on whatever is under it — you
     would dismiss the menu and then have to press your target again. */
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

  function follow() {
    setOpen(null);
    onNavigate?.();
  }

  const openItem = items.find((item) => item.href === open) ?? null;
  const openGroups = openItem ? (menus.get(openItem.href) ?? []) : [];

  return (
    <div
      ref={root}
      className="pointer-events-none fixed inset-x-0 bottom-0 z-30 hidden justify-center pb-3 lg:flex"
    >
      <div className="pointer-events-auto relative flex max-w-[min(96vw,72rem)] flex-col items-center">
        {/* The pages of the module that was pressed, above the dock and
            centred on it. Bounded and scrollable because Settings and Fees
            both carry more rows than a floating card should ever be tall. */}
        {openItem && openGroups.length > 0 && (
          <div className="absolute bottom-full left-1/2 mb-2 w-[19rem] -translate-x-1/2 overflow-hidden rounded-2xl border border-border bg-popover shadow-xl">
            <ModuleMenu
              item={openItem}
              groups={openGroups}
              pathname={pathname}
              onNavigate={follow}
            />
          </div>
        )}

        {/* The same search the rail opens — see `menu-search.tsx` — in the same
            place as a module's pages. A fixed height, so the card does not grow
            and shrink above the dock as results come and go. */}
        {open === SEARCH && (
          <MenuSearch
            items={items}
            access={access}
            onNavigate={follow}
            className="absolute bottom-full left-1/2 mb-2 h-[min(30rem,calc(100dvh-8rem))] w-[22rem] -translate-x-1/2"
          />
        )}

        {/* `overflow-x-auto` is the honest answer to fifteen modules on a
            1280px screen: the dock scrolls sideways rather than shrinking its
            glyphs below the size that made them worth aiming at. */}
        <nav
          aria-label="Modules"
          onMouseMove={(event) => !still && pointerX.set(event.clientX)}
          onMouseLeave={() => pointerX.set(Number.POSITIVE_INFINITY)}
          className={cn(
            'flex max-w-full items-end gap-1.5 overflow-x-auto overflow-y-hidden',
            'glass-panel rounded-2xl border border-sidebar-border px-2.5 py-2',
            // The glyphs grow upward out of the bar, so the bar needs headroom
            // that does not move the page under it.
            'min-h-[3.75rem]',
          )}
        >
          {/* First, and set apart by a rule: it is not a module, and the
              rule keeps it from reading as the first of them. */}
          <DockSearchTile
            pointerX={pointerX}
            still={Boolean(still)}
            expanded={open === SEARCH}
            onOpen={() => setOpen((current) => (current === SEARCH ? null : SEARCH))}
          />
          <span className="mb-3 h-8 w-px shrink-0 bg-sidebar-border" aria-hidden />

          {items.map((item) => (
            <DockTile
              key={item.href}
              item={item}
              pointerX={pointerX}
              still={Boolean(still)}
              active={isActiveRoute(pathname, item)}
              expanded={open === item.href}
              readOnly={year.isHistorical && Boolean(item.yearScoped)}
              hasMenu={(menus.get(item.href) ?? []).length > 0}
              onOpen={() => setOpen((current) => (current === item.href ? null : item.href))}
              onNavigate={follow}
            />
          ))}
        </nav>
      </div>
    </div>
  );
}

const TILE =
  'flex w-full items-center justify-center rounded-xl transition-colors ' +
  'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';

/**
 * A glyph's size from how near the pointer is — shared by the module tiles and
 * the search tile, so the one that is not a module still swells like the rest.
 */
function useMagnify(pointerX: MotionValue<number>) {
  const ref = useRef<HTMLDivElement>(null);

  /**
   * Distance from the pointer to this glyph's centre.
   *
   * Measured on every frame rather than cached: the dock scrolls sideways, and
   * a cached centre would leave the magnification an inch away from the glyph
   * it belongs to the moment somebody scrolls it.
   */
  const distance = useTransform(pointerX, (x) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return Number.POSITIVE_INFINITY;
    return x - (box.left + box.width / 2);
  });

  const target = useTransform(distance, [-REACH, 0, REACH], [BASE, PEAK, BASE], {
    clamp: true,
  });
  // Springy rather than linear, so the bar settles instead of tracking the
  // pointer exactly — the tracking version reads as jitter.
  const size = useSpring(target, { mass: 0.08, stiffness: 210, damping: 16 });

  return { ref, size };
}

/**
 * The search square: opens `MenuSearch` above the dock, as a module square
 * opens its pages. The rendered object is the same one the rail's search
 * square wears, sized against the chip as `NavIcon` sizes a module's.
 */
function DockSearchTile({
  pointerX,
  still,
  expanded,
  onOpen,
}: {
  pointerX: MotionValue<number>;
  still: boolean;
  expanded: boolean;
  onOpen: () => void;
}) {
  const { ref, size } = useMagnify(pointerX);

  return (
    <div className="flex shrink-0 flex-col items-center gap-1">
      <Tooltip>
        <TooltipTrigger asChild>
          <motion.div
            ref={ref}
            style={still ? { width: BASE, height: BASE } : { width: size, height: size }}
            className="flex shrink-0 items-end"
          >
            <button
              type="button"
              onClick={onOpen}
              aria-expanded={expanded}
              className={cn(
                TILE,
                'h-full',
                navTile(undefined, 'primary'),
                'hover:brightness-95',
                expanded && 'ring-2 ring-ring ring-offset-2 ring-offset-sidebar',
              )}
            >
              <Image
                src="/nav-3d/search.png"
                alt=""
                width={64}
                height={64}
                className="size-[78%] object-contain"
                draggable={false}
                unoptimized
              />
              <span className="sr-only">Search</span>
            </button>
          </motion.div>
        </TooltipTrigger>
        <TooltipContent side="top">Search pages and records</TooltipContent>
      </Tooltip>

      {/* The same fixed-height dot row as a module tile, so the bottoms line up. */}
      <span className="flex h-1 items-center" aria-hidden />
    </div>
  );
}

/**
 * One glyph in the dock, sized by how near the pointer is.
 *
 * The width is animated rather than the scale so the neighbours are pushed
 * aside by the one being aimed at, which is the whole illusion: a scaled glyph
 * grows over its neighbours and covers the targets either side of the one you
 * are about to press.
 */
function DockTile({
  item,
  pointerX,
  still,
  active,
  expanded,
  readOnly,
  hasMenu,
  onOpen,
  onNavigate,
}: {
  item: NavItem;
  pointerX: MotionValue<number>;
  still: boolean;
  active: boolean;
  expanded: boolean;
  readOnly: boolean;
  hasMenu: boolean;
  onOpen: () => void;
  onNavigate: () => void;
}) {
  const hover = useHoverPrefetch(item.href);
  const { ref, size } = useMagnify(pointerX);

  const tile = cn(
    TILE,
    navTile(item.href, item.tone),
    'hover:brightness-95',
    active && 'shadow-md',
    expanded && 'ring-2 ring-ring ring-offset-2 ring-offset-sidebar',
  );

  const glyph = (
    <NavIcon
      icon={item.icon}
      href={item.href}
      trigger="self"
      className="size-5"
    />
  );

  return (
    <div className="flex shrink-0 flex-col items-center gap-1">
      <Tooltip>
        <TooltipTrigger asChild>
          <motion.div
            ref={ref}
            style={still ? { width: BASE, height: BASE } : { width: size, height: size }}
            className="relative flex shrink-0 items-end"
          >
            <NavBadge href={item.href} />
            {hasMenu ? (
              <button type="button" onClick={onOpen} aria-expanded={expanded} className={cn(tile, 'h-full')}>
                {glyph}
                <span className="sr-only">{item.label}</span>
              </button>
            ) : (
              <Link
                href={item.href}
                {...hover}
                onClick={onNavigate}
                aria-current={active ? 'page' : undefined}
                className={cn(tile, 'h-full')}
              >
                {glyph}
                <span className="sr-only">{item.label}</span>
              </Link>
            )}
          </motion.div>
        </TooltipTrigger>
        <TooltipContent side="top">
          {item.label}
          {readOnly && ' · read only'}
        </TooltipContent>
      </Tooltip>

      {/* The Mac's running-application dot, doing the same job: which one of
          these am I actually in. A fixed-height row so the dot appearing does
          not lift the glyph above it. */}
      <span className="flex h-1 items-center" aria-hidden>
        {active && <span className="size-1 rounded-full bg-foreground/60" />}
      </span>
    </div>
  );
}
