import {
  NAV_GROUPS,
  type NavGroupId,
  type NavItem,
} from '@/lib/navigation';

/**
 * How a person wants this app's menu drawn, and which modules are in it.
 *
 * ── Why this is a column and not a cookie ──────────────────────────────────
 * The dashboard's widget arrangement lives in a cookie, and the reasoning
 * written on `lib/dashboard-layout.ts` is sound for it: a view preference is
 * worth nothing to anyone but the person who set it, and a round trip to read
 * one is a round trip the page did not need.
 *
 * The menu is the case that reasoning does not cover. It is the same menu on
 * every screen in the product rather than one dashboard's furniture, somebody
 * who has spent an afternoon deciding what belongs in it has done real work,
 * and a school office where the same person uses the front desk machine in the
 * morning and their own laptop after lunch would lose that work every time
 * they moved. So it follows the person.
 *
 * It costs nothing to read. `nav_prefs` is a column on `profiles`, and
 * `getSession()` already selects the whole profile row once per request — the
 * layout reads this out of a row it was holding anyway, with no second query
 * and no second await.
 *
 * ── Nothing here grants anything ───────────────────────────────────────────
 * These are hrefs a user typed into their own preference row, and RLS lets
 * them write it. So the resolution below only ever REORDERS, HIDES and REGROUPS
 * a list it was handed — the list the layout already filtered through
 * `canView`. A module missing from that list cannot be put back by naming it
 * here, which is the property that makes an unvalidated user-writable JSON
 * column safe to read.
 */

/**
 * The three shapes the menu can take.
 *
 * `rail`  — the floating column of glyphs down the left, with a flyout panel.
 * `dock`  — a macOS-style dock along the bottom, magnifying under the pointer.
 * `grid`  — no permanent chrome: a MENU button opens a full page of tiles,
 *           stacked under their group headings.
 */
export const NAV_MODES = ['rail', 'dock', 'grid'] as const;

export type NavMode = (typeof NAV_MODES)[number];

export const NAV_MODE_LABELS: Record<NavMode, string> = {
  rail: 'Side menu',
  dock: 'Mac dock',
  grid: 'Groups grid',
};

export const NAV_MODE_BLURBS: Record<NavMode, string> = {
  rail: 'A column of glyphs down the left. Click one to open its pages beside it.',
  dock: 'A dock along the bottom that magnifies under the pointer. Nothing at the edges.',
  grid: 'A MENU button opens the whole product as tiles, filed under their headings.',
};

export interface NavPrefs {
  mode: NavMode;
  /** Module hrefs switched off. Never applied if it would empty the menu. */
  hidden: string[];
  /** Module hrefs in the order this person put them. May be partial. */
  order: string[];
  /** Module href → the group they filed it under, overriding `NavItem.group`. */
  groups: Record<string, NavGroupId>;
}

export const DEFAULT_NAV_PREFS: NavPrefs = { mode: 'rail', hidden: [], order: [], groups: {} };

const GROUP_IDS = new Set<string>(NAV_GROUPS.map((group) => group.id));

function isNavMode(value: unknown): value is NavMode {
  return typeof value === 'string' && (NAV_MODES as readonly string[]).includes(value);
}

/** Distinct strings only — the same href twice would render the module twice. */
function hrefList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (typeof entry === 'string' && entry.startsWith('/') && entry.length <= 64) seen.add(entry);
  }
  return [...seen];
}

/**
 * Reads the column into a shape the rest of the code can trust.
 *
 * Every field is checked rather than cast, because the row is writable by the
 * person it belongs to: a hand-edited `nav_prefs` should give somebody the
 * default menu, not a layout crash on every route in the product.
 */
export function parseNavPrefs(raw: unknown): NavPrefs {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return DEFAULT_NAV_PREFS;
  const value = raw as Record<string, unknown>;

  const groups: Record<string, NavGroupId> = {};
  const rawGroups = value.groups;
  if (rawGroups && typeof rawGroups === 'object' && !Array.isArray(rawGroups)) {
    for (const [href, group] of Object.entries(rawGroups as Record<string, unknown>)) {
      if (href.startsWith('/') && typeof group === 'string' && GROUP_IDS.has(group)) {
        groups[href] = group as NavGroupId;
      }
    }
  }

  return {
    mode: isNavMode(value.mode) ? value.mode : DEFAULT_NAV_PREFS.mode,
    hidden: hrefList(value.hidden),
    order: hrefList(value.order),
    groups,
  };
}

export interface ResolvedNavGroup {
  id: NavGroupId;
  title: string;
  blurb: string;
  items: NavItem[];
}

export interface ResolvedNav {
  mode: NavMode;
  /** What the menu shows, in this person's order. */
  items: NavItem[];
  /** What they switched off — the customizer lists these so they can come back. */
  hidden: NavItem[];
  /** `items` again, filed under headings. Empty groups are dropped. */
  groups: ResolvedNavGroup[];
}

/**
 * The modules in this person's order — hidden ones included.
 *
 * Shared with the editor, which has to list what somebody switched OFF in the
 * place they left it, not shuffled to the bottom. Two implementations of one
 * ordering rule is how a menu ends up disagreeing with the screen that arranges
 * it.
 *
 * Modules the saved order has never seen keep their `PRIMARY_NAV` position at
 * the end rather than being dropped, so a module added in a later release
 * appears for people who have already arranged their menu instead of being
 * invisible to exactly the people who care most. `rank.size` as the fallback
 * key puts them after the arranged ones without disturbing their relative
 * order — `sort` is stable in every engine this runs on.
 */
export function orderNavItems(items: NavItem[], order: string[]): NavItem[] {
  const rank = new Map(order.map((href, index) => [href, index]));
  return [...items].sort(
    (a, b) => (rank.get(a.href) ?? rank.size) - (rank.get(b.href) ?? rank.size),
  );
}

/**
 * The saved arrangement, reconciled with the modules this person can actually
 * open.
 *
 * Three things have to survive here, and all three are the reason this is not
 * just `order.map(find)`:
 *
 *   * A module added in a later release is in `items` and in nobody's saved
 *     order. It appends, visible, in its `PRIMARY_NAV` position rather than at
 *     the very end, so a new module lands where it was designed to sit instead
 *     of behind Settings.
 *   * A module the person has lost the grant for is in the saved order and not
 *     in `items`. It is dropped silently — and left in the stored order, so
 *     that if the grant comes back the arrangement does too.
 *   * Hiding everything is not a state the menu can be in. Somebody who
 *     switches off every module has made the product unnavigable from a screen
 *     whose own way out is in the menu, so the floor is enforced here rather
 *     than trusted to the editor: an empty result means the hidden list is
 *     ignored entirely.
 */
export function resolveNav(items: NavItem[], prefs: NavPrefs): ResolvedNav {
  const ordered = orderNavItems(items, prefs.order);

  const hiddenSet = new Set(prefs.hidden);
  let visible = ordered.filter((item) => !hiddenSet.has(item.href));
  let hidden = ordered.filter((item) => hiddenSet.has(item.href));

  if (visible.length === 0) {
    visible = ordered;
    hidden = [];
  }

  const groups = NAV_GROUPS.map((group) => ({
    ...group,
    items: visible.filter((item) => (prefs.groups[item.href] ?? item.group) === group.id),
  })).filter((group) => group.items.length > 0);

  return { mode: prefs.mode, items: visible, hidden, groups };
}

/**
 * The cookie that remembers whether the side menu is expanded (`open`) or
 * collapsed to icons. A cookie rather than a field in `nav_prefs`: it is a
 * per-screen choice — wide on the office desktop, narrow on a laptop — and the
 * layout reads it on the server so the first paint already has the right width.
 * Here, not in `app-rail.tsx`, because a server component cannot read a plain
 * value out of a `'use client'` module.
 */
export const RAIL_COOKIE = 'app-rail';
