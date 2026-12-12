import type { LucideIcon } from '@/components/icons';
import { MODULE_SECTIONS, PRIMARY_NAV, type NavItem, type NavTone } from '@/lib/navigation';
import { pathOf, type PreviousPage } from '@/lib/nav-trail';
import { backLabel, backTarget, humanise, matchRoute, pageLabel } from '@/lib/route-parent';

/**
 * The path a page sits on, and the one step back along it.
 *
 * ── Why the arrow now follows the path ─────────────────────────────────────
 * The arrow used to follow the trail alone: the last different page this tab
 * was on. That is right for a record and wrong for a screen. A clerk who opens
 * Fee Counter › All Receipts from the dashboard's rail and presses back is not
 * asking to leave fees: they want the Fee Counter, the module they are
 * standing in. Following the trail threw them out to the dashboard, which is
 * the place they had to climb back IN from to get anywhere.
 *
 * So a screen goes one step up the path drawn beside the arrow: All Receipts
 * goes back to the Fee Counter, and only the Fee Counter goes back to the
 * dashboard. The arrow and the trail beside it now say the same thing, which
 * is what lets somebody predict the arrow without pressing it.
 *
 * ── Where the trail still decides ──────────────────────────────────────────
 * A RECORD — one student, one receipt, one exam — has no single place it is
 * opened from. The same child is reached from the roll, the fee counter, a
 * report and a search result, and the place they came from is where they want
 * to return. So a record keeps the trail, with one exception: it never returns
 * straight to the shell's index. A record opened from a dashboard tile goes
 * back up its own path, and the house in the trail is one click away for
 * anybody who did want the dashboard.
 *
 * Wherever the trail names the same page the path does, its recorded address
 * is used rather than the bare path: it still carries the list's filters, and
 * the browser can pop to it with its scroll position intact.
 */

const segmentsOf = (path: string) => path.split('/').filter(Boolean);
const normalise = (path: string) => (path.length > 1 ? path.replace(/\/+$/, '') : path);
const within = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

/**
 * The top-level module a path belongs to: the row the menu lights for it.
 *
 * `covers` counts, so a purchase order (/purchases/…) belongs to the Inventory
 * Store exactly as the menu says it does. The dashboard is the shell's index,
 * not a module, and is never an answer.
 */
export function moduleFor(pathname: string): NavItem | null {
  const path = normalise(pathname);
  let best: NavItem | null = null;
  let bestLength = -1;
  for (const item of PRIMARY_NAV) {
    if (item.href === '/dashboard') continue;
    for (const prefix of [item.href, ...(item.covers ?? [])]) {
      if (within(path, prefix) && prefix.length > bestLength) {
        best = item;
        bestLength = prefix.length;
      }
    }
  }
  return best;
}

/** The glyph and colour a submenu gives each destination, keyed by its path. */
const LINK_META: Map<string, { icon?: LucideIcon; tone?: NavTone }> = (() => {
  const meta = new Map<string, { icon?: LucideIcon; tone?: NavTone }>();
  for (const sections of Object.values(MODULE_SECTIONS)) {
    for (const section of sections) {
      for (const link of section.links) {
        const path = pathOf(link.href);
        if (!meta.has(path)) meta.set(path, { icon: link.icon, tone: link.tone });
      }
    }
  }
  return meta;
})();

export interface TrailCrumb {
  /** The crumb's address. Present on every crumb, so a page's own crumbs can be matched to it. */
  href: string;
  /**
   * What to call it, or null for a record the route table cannot name. The
   * page fills those in from its own header (`PageHeader`'s breadcrumbs or
   * title), because only the page knows the student is called Aarav.
   */
  label: string | null;
  kind: 'home' | 'module' | 'page';
  /** The page being looked at. */
  current: boolean;
  /** Can be clicked: a real page, and not this one. */
  linked: boolean;
  module?: NavItem;
  icon?: LucideIcon;
  tone?: NavTone;
}

/** Does the route serving this address have a dynamic segment in it? */
export function isRecord(pathname: string): boolean {
  return matchRoute(normalise(pathname))?.includes('[') ?? false;
}

/**
 * The path to `pathname` from the shell's index, one crumb per level.
 *
 * Built from the address and the route table, never from the page, so every
 * screen in the product has one, including the sixty-odd that draw their own
 * header instead of `PageHeader`.
 *
 * A level with no page of its own (/academics, /transport/routes) is kept as
 * text rather than dropped: it still says where you are, it just cannot be
 * clicked. A level that is a record (the [id] in /students/[id]/edit) comes
 * back unnamed for the page to fill in.
 */
export function trailFor(pathname: string, home = '/dashboard'): TrailCrumb[] {
  const path = normalise(pathname);
  const atHome = path === home || path === '/';
  const crumbs: TrailCrumb[] = [
    { href: home, label: pageLabel(home) ?? 'Home', kind: 'home', current: atHome, linked: !atHome },
  ];
  if (atHome) return crumbs;

  const segments = segmentsOf(path);
  const start = within(path, home) ? segmentsOf(home).length : 0;
  const owner = moduleFor(path);

  // Which of the address's segments are values rather than names: read off the
  // pattern that serves the whole address, so a record in the middle of a path
  // is recognised even where no page sits at that level.
  const pattern = segmentsOf(matchRoute(path) ?? '');
  const catchAll = pattern.findIndex((segment) => segment.startsWith('[...') || segment.startsWith('[[...'));
  const isValue = (index: number) =>
    (catchAll !== -1 && index >= catchAll) || (pattern[index]?.startsWith('[') ?? false);

  // A module that absorbed another URL tree (/purchases under the Inventory
  // Store) is not in the address at all, so it goes in front of it.
  if (owner && !within(path, owner.href)) {
    crumbs.push({
      href: owner.href,
      label: owner.label,
      kind: 'module',
      module: owner,
      current: false,
      linked: true,
    });
  }

  for (let depth = start + 1; depth <= segments.length; depth += 1) {
    const href = `/${segments.slice(0, depth).join('/')}`;
    const current = depth === segments.length;
    const served = matchRoute(href) !== null;

    if (owner && href === owner.href) {
      crumbs.push({ href, label: owner.label, kind: 'module', module: owner, current, linked: !current && served });
      continue;
    }

    const meta = LINK_META.get(href);
    crumbs.push({
      href,
      label: isValue(depth - 1) ? null : served ? pageLabel(href) : humanise(segments[depth - 1] ?? ''),
      kind: 'page',
      current,
      linked: !current && served,
      icon: meta?.icon,
      tone: meta?.tone,
    });
  }

  return crumbs;
}

export interface BackStep {
  href: string;
  label: string;
  /** The browser's own previous entry IS this page, so it can be popped. */
  immediate: boolean;
}

/**
 * Where the back arrow on `pathname` goes, or null on the shell's index.
 *
 * `carried` is the page's `?back=` value: the query its parent list was in,
 * which a screen may hand forward so the arrow restores it when there is no
 * trail to read it from (see `features/fees/collect-return.ts`).
 */
export function resolveBack(
  pathname: string,
  home: string,
  previous: PreviousPage | null,
  carried: string | null = null,
): BackStep | null {
  const path = normalise(pathname);
  const target = backTarget(path, home);
  if (!target) return null;

  const previousPath = previous ? pathOf(previous.href) : null;

  // The trail and the path agree. Same page, but the recorded address still
  // has its filters and the browser can pop to it.
  if (previous && previousPath === target.href) {
    return { href: previous.href, label: target.label, immediate: previous.immediate };
  }

  // A record returns to wherever it was opened from, unless that was the
  // shell's index: the arrow never jumps a whole module in one press.
  if (previous && previousPath && previousPath !== home && isRecord(path)) {
    return { href: previous.href, label: backLabel(previousPath), immediate: previous.immediate };
  }

  // A value off the address bar, so it is re-encoded rather than pasted on:
  // a raw append could smuggle a second `?` or a `#` into the destination.
  const restored = carried ? new URLSearchParams(carried).toString() : '';
  return {
    href: restored ? `${target.href}?${restored}` : target.href,
    label: target.label,
    immediate: false,
  };
}
