'use client';

import Link from 'next/link';
import { ChevronRight } from '@/components/icon-set';

import { useHoverPrefetchProps } from '@/components/layout/hover-prefetch';
import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';

import { isActiveRoute } from '@/components/layout/app-sidebar';
import { NavIcon, navTile } from '@/components/layout/nav-icon';
import { NavBadge } from '@/features/communication/nav-badges';
import { PARENT_NAV } from '@/app/(parent)/parent-nav';
import { PARENT_ICONS } from '@/app/(parent)/parent-icons';
import type { ParentPageKey } from '@/lib/auth/parent-permissions';
import { cn } from '@/lib/utils';
import styles from './parent-portal.module.css';

/**
 * The launcher — the row of app icons under the greeting on `/parent`.
 *
 * ── Why the portal navigates like a phone now ──────────────────────────────
 * The portal used to wear the staff shell's furniture: a 4.75rem rail of
 * unlabelled glyphs down the left, collapsing into a hamburger sheet below
 * `lg`. That is the right object for a clerk who lives in the product all day
 * and has a hundred screens to reach. A family has twelve, opens the thing on a
 * phone, once a week, to answer one question — and for them a menu they have to
 * open first is a door in front of a door.
 *
 * So the menu is not chrome here any more — it is app icons at the top of the
 * page, the way a phone's home screen puts them. Two sizes of the same set:
 * `ParentLauncher` is the big labelled grid on `/parent`, and `ParentAppStrip`
 * is the compact scrolling row that stays under the header on every other page,
 * so no destination is ever more than one tap away. Neither has to be opened.
 *
 * A bottom tab bar was tried here and removed: it covered the last row of every
 * page it floated over, and with the icons already at the top it was a second
 * copy of a menu that was never hidden in the first place.
 *
 * ── A card, not a bare glyph ───────────────────────────────────────────────
 * Each destination is a white card with a tinted icon square on it rather than
 * an icon floating on the canvas. On a page whose whole body is cards, bare
 * glyphs read as decoration on the background rather than as the twelve things
 * you can tap; the card is what makes the row a set of TARGETS. It also gives
 * the hover a surface to lift, which a floating icon has nowhere to do.
 *
 * The glyph itself is `NavIcon` + `navTile`, imported rather than imitated, so a
 * portal icon is the same rendered object on the same chip as the staff menu's.
 * `href` is what resolves the render (see `NAV_GLYPH_3D`); without it every tile
 * silently falls back to its Lucide stroke.
 */
const COMMON_TASKS = ['/parent/fees', '/parent/attendance', '/parent/results', '/parent/notices'];

export function ParentLauncher({ allowed }: { allowed: ParentPageKey[] }) {
  // Above the early return: a hook cannot sit behind a condition.
  const hover = useHoverPrefetchProps();
  const permitted = new Set<string>(allowed);
  const items = PARENT_NAV.filter(
    // No tile for the screen the launcher is ON. A phone's home screen carries
    // no Home icon either, and the header's back arrow is the way out of
    // anywhere else.
    (item) => permitted.has(item.key) && item.href !== '/parent',
  );

  if (items.length === 0) return null;
  const ordered = [
    ...COMMON_TASKS.flatMap((href) => items.filter((item) => item.href === href)),
    ...items.filter((item) => !COMMON_TASKS.includes(item.href)),
  ];

  return (
    <nav
      aria-label="Parent portal pages"
      className="grid grid-cols-6 gap-2 sm:grid-cols-8 sm:gap-3"
    >
      {ordered.map((item) => {
        const Icon = PARENT_ICONS[item.icon];
        const common = COMMON_TASKS.includes(item.href);

        return (
          <Link
            key={item.href}
            href={item.href}
            {...hover(item.href)}
            title={common ? undefined : item.hint}
            className={cn(
              'surface-card flex min-w-0 items-center gap-2 p-2.5 transition-colors hover:border-primary/40 hover:bg-primary-subtle/40 sm:p-3',
              'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
              common
                ? 'col-span-3 justify-start bg-linear-to-br from-primary/8 to-transparent sm:col-span-2'
                : 'col-span-2 flex-col text-center lg:col-span-1',
            )}
          >
            <span
              className={cn(
                'relative flex size-9 shrink-0 items-center justify-center rounded-xl sm:size-11',
                navTile(item.href, item.tone),
              )}
            >
              <NavBadge href={item.href} />
              <NavIcon icon={Icon} href={item.href} trigger="self" />
            </span>
            <span className="min-w-0">
              <span className={cn('block break-words leading-snug font-semibold', common ? 'text-sm sm:text-base' : 'text-xs sm:text-sm')}>
                {item.label}
              </span>
              {common && <span className="mt-0.5 hidden text-xs leading-snug text-muted-foreground sm:block">{item.hint}</span>}
            </span>
            {common && <ChevronRight className="ml-auto hidden size-4 shrink-0 text-muted-foreground sm:block" aria-hidden />}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * The same destinations, compact, under the header of every page that is not
 * `/parent`.
 *
 * ── Why the inner pages get a strip and not the grid ───────────────────────
 * The launcher is a DESTINATION — you go to the home screen to choose. This is
 * a tab bar: you are already reading something and the menu has to be present
 * without being the subject. So the tiles lose their cards and their size, the
 * row scrolls instead of wrapping, and the current page is ringed — which is the
 * second thing it does, after navigating: a page inside a portal has to say
 * which page it is.
 *
 * It is sticky under the header rather than scrolling away with the content,
 * because the alternative is scrolling to the top of a long register to get
 * anywhere else.
 */
export function ParentAppStrip({ allowed }: { allowed: ParentPageKey[] }) {
  const hover = useHoverPrefetchProps();
  const pathname = usePathname();
  const permitted = new Set<string>(allowed);
  const items = PARENT_NAV.filter((item) => permitted.has(item.key));

  const scroller = useRef<HTMLDivElement | null>(null);
  const current = useRef<HTMLDivElement | null>(null);

  /**
   * Centre the current app.
   *
   * By hand rather than with `scrollIntoView`, which walks every scrollable
   * ancestor — including the page — so opening the thirteenth destination would
   * scroll the CONTENT away to bring its icon into view. Setting `scrollLeft`
   * moves the one box that should move. `offsetLeft` is measured against the
   * nearest positioned ancestor, which is why the scroller carries `relative`.
   */
  useEffect(() => {
    const box = scroller.current;
    const el = current.current;
    if (!box || !el) return;
    box.scrollLeft = el.offsetLeft - box.clientWidth / 2 + el.clientWidth / 2;
  }, [pathname]);

  // The home screen has the launcher; a strip of the same icons above it would
  // be the menu twice.
  if (pathname === '/parent' || items.length === 0) return null;

  return (
    <div
      className={cn(
        'sticky top-14 z-30 border-b border-header-border bg-header/80 backdrop-blur-xl backdrop-saturate-150',
        'shadow-[0_1px_2px_-1px_var(--header-border)]',
      )}
    >
      <div
        ref={scroller}
        className={cn(
          // Same padding as the page's content column, so the first tile sits
          // over the page's left margin instead of a few pixels outside it.
          styles.frame,
          'relative overflow-x-auto overscroll-x-contain py-1.5 sm:py-2',
          // A scrollbar under a row of tabs reads as a defect, not an
          // affordance — the row is swiped, and on a desktop all thirteen fit
          // and it does not scroll at all.
          '[-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
        )}
      >
        <nav aria-label="Portal" className="flex w-max items-start gap-1">
          {items.map((item) => {
            const Icon = PARENT_ICONS[item.icon];
            const active = isActiveRoute(pathname, item);

            return (
              <div key={item.href} ref={active ? current : undefined}>
                <Link
                  href={item.href}
                  {...hover(item.href)}
                  title={item.hint}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'group flex w-[4.25rem] shrink-0 flex-col items-center gap-1 rounded-xl px-1 py-0.5 hover:bg-primary-subtle/55',
                    active && 'bg-primary-subtle/70',
                    'focus-visible:outline-none',
                  )}
                >
                  <span
                    className={cn(
                      'relative flex size-10 items-center justify-center rounded-xl transition-all',
                      'group-focus-visible:ring-2 group-focus-visible:ring-ring group-active:scale-95',
                      navTile(item.href, item.tone),
                      active && 'ring-1 ring-primary/50',
                    )}
                  >
                    <NavBadge href={item.href} className="-right-1 -top-1" />
                    <NavIcon icon={Icon} href={item.href} trigger="self" />
                  </span>
                  <span
                    className={cn(
                      'w-full text-center text-[11px] leading-tight font-medium',
                      active ? 'text-primary' : 'text-muted-foreground',
                    )}
                  >
                    {item.label}
                  </span>
                </Link>
              </div>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
