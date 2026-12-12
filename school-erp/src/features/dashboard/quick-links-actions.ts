'use server';

import { cookies } from 'next/headers';

import { getSession } from '@/lib/auth/session';
import { can } from '@/lib/auth/permissions';
import { MODULE_SECTIONS, PRIMARY_NAV } from '@/lib/navigation';
import {
  FAVOURITES_COOKIE,
  FAVOURITE_LIMIT,
  linkKey,
  parseFavourites,
  serialiseFavourites,
} from '@/lib/quick-links';

const YEAR = 60 * 60 * 24 * 365;

/**
 * The grant a menu destination answers to, or null if the menu has never heard
 * of it. Kept here rather than imported from `quick-links.ts` so this
 * `'use server'` module exports nothing but async functions (G2.1).
 */
function pageFor(path: string): string | null {
  const key = linkKey(path);
  for (const item of PRIMARY_NAV) if (linkKey(item.href) === key) return item.page;
  for (const sections of Object.values(MODULE_SECTIONS)) {
    for (const section of sections) {
      for (const link of section.links) if (linkKey(link.href) === key) return link.page;
    }
  }
  return null;
}

/**
 * Pins or unpins a shortcut.
 *
 * ── Why this one IS gated, when the layout action is not ──────────────────
 * `saveDashboardLayout` is ungated because a widget name reveals nothing and
 * every widget it can name is separately gated where it renders. This is
 * different in one way that matters: it accepts an arbitrary PATH, and the
 * panel renders whatever is pinned as a link with a label on it. Unchecked, a
 * crafted call could put a row reading "Roles & Permissions" on the dashboard
 * of somebody who may not open it — a door that refuses them, advertised as if
 * it were theirs.
 *
 * So the path must be a destination the menu knows AND one this reader's grants
 * allow. `loadQuickLinks` filters again on read, which is what makes a cookie
 * edited by hand harmless; this is what stops one being written in the first
 * place.
 */
export async function toggleFavouriteLink(href: string): Promise<void> {
  const session = await getSession();
  if (!session) return;

  const key = linkKey(href);
  const page = pageFor(key);
  if (!page) return;

  const ctx = { role: session.role, permissions: session.permissions };
  if (!can(ctx, page as Parameters<typeof can>[1])) return;

  const store = await cookies();
  const current = parseFavourites(store.get(FAVOURITES_COOKIE)?.value);

  const next = current.includes(key)
    ? current.filter((path) => path !== key)
    : [...current, key].slice(0, FAVOURITE_LIMIT);

  if (next.length === 0) {
    store.delete(FAVOURITES_COOKIE);
    return;
  }

  store.set(FAVOURITES_COOKIE, serialiseFavourites(next), {
    path: '/',
    maxAge: YEAR,
    sameSite: 'lax',
    httpOnly: true,
  });
}
