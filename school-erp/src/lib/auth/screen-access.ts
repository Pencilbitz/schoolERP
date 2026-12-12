import { SCREENS, type ScreenRow } from '@/lib/screens.generated';

/**
 * Screen-level permissions, application side.
 *
 * A module grant answers "may this role reach Fees at all". This answers the
 * question underneath it: "…and which of the eighteen fee screens". Migration
 * 0380 has the storage and the reasoning; this file is the matcher and nothing
 * else.
 *
 * ── Deliberately free of every import except the generated manifest ───────
 * `middleware.ts` calls into here on every request, including the RSC payload
 * behind every `<Link>`. It may not touch a `'use client'` module, so the menu
 * — which carries icons — is flattened into `screens.generated.ts` at author
 * time and that is all this reads. Pure string work over a frozen array: no
 * database, no React, no cookies, and therefore testable on its own, which is
 * what `npm run ci:screens` does.
 */

export type { ScreenRow };

export const ALL_SCREENS = SCREENS;

/**
 * A screen is addressed by its PATH, and by nothing else.
 *
 * `?entity=student` is a preset on one door, not a second door, and
 * `#cancellation-queue` is a place to scroll to on arrival — the server never
 * receives a fragment, so a denial naming one would be a tick that could never
 * refuse anything. Must stay identical to the generator's own `screenKey`;
 * `npm run ci:screens` compares them by regenerating the manifest.
 */
export function screenKey(href: string): string {
  const path = href.split(/[?#]/)[0];
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
}

const BY_HREF = new Map(SCREENS.map((screen) => [screen.href, screen]));

export function screenAt(href: string): ScreenRow | undefined {
  return BY_HREF.get(screenKey(href));
}

/** The destinations one module grant opens, in menu order. */
export function screensForPage(page: string): ScreenRow[] {
  return SCREENS.filter((screen) => screen.page === page);
}

/**
 * Does one denial cover this path?
 *
 * An ordinary screen covers its subtree: denying `/fees/structures` refuses
 * `/fees/structures/<class>` too, because otherwise the restriction is one
 * hand-typed URL deep. A section index covers only itself — `/fees` is the
 * prefix of every fee screen there is, and taking the module is what the module
 * grant is for.
 *
 * A denial naming a path the menu no longer has is read as exact. It is a row
 * left behind by a screen that moved, and the narrow reading cannot refuse
 * something the administrator never pointed at.
 */
export function denialCovers(denied: string, pathname: string): boolean {
  const href = screenKey(denied);
  const path = screenKey(pathname);
  if (path === href) return true;

  const screen = BY_HREF.get(href);
  if (screen?.exact !== false) return false;
  return path.startsWith(`${href}/`);
}

/**
 * The denial that refuses this path, or null.
 *
 * Returns the rule rather than a boolean so the refusal can say which screen
 * was withheld — `/dashboard?denied=<href>` is the same contract `requirePage`
 * already uses for a module.
 */
export function deniedScreenFor(
  pathname: string,
  denied: readonly string[] | null | undefined,
): string | null {
  if (!denied || denied.length === 0) return null;
  for (const rule of denied) {
    if (denialCovers(rule, pathname)) return screenKey(rule);
  }
  return null;
}

/**
 * Is this path one the deny-list is allowed to refuse at all?
 *
 * Two exclusions, both about not locking somebody out of the building.
 *
 * `/dashboard` is where a refusal SENDS people. A denial on it would bounce
 * every request to a path that bounces it again, which is a redirect loop
 * rather than a restriction — so the dashboard is governed by its module grant
 * and by nothing here.
 *
 * Anything that is not a page — API routes, the auth callbacks, the switchers —
 * is not a destination in the menu and has no row to be denied. Matching them
 * on a prefix would refuse a fetch the screen you ARE allowed to open depends
 * on.
 */
export function isDeniable(pathname: string): boolean {
  const path = screenKey(pathname);
  if (path === '/dashboard') return false;
  if (path.startsWith('/api/')) return false;
  if (path.startsWith('/auth/')) return false;
  return true;
}
