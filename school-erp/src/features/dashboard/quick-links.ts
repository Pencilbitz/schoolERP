import { cookies } from 'next/headers';

import { can, type AccessContext } from '@/lib/auth/permissions';
import { MODULE_SECTIONS, PRIMARY_NAV, type NavLink } from '@/lib/navigation';
import {
  FAVOURITES_COOKIE,
  TALLY_COOKIE,
  linkKey,
  parseFavourites,
  parseTally,
} from '@/lib/quick-links';

/**
 * The reader's shortcuts, resolved against the menu they are allowed to see.
 *
 * ── Why a destination has to be IN the menu to appear here ────────────────
 * The tally records paths, and a path on its own cannot be drawn: a shortcut
 * needs a name, an icon and — crucially — a grant to check. All three live in
 * `PRIMARY_NAV` / `MODULE_SECTIONS`, so a recorded path is only ever shown if
 * the menu can identify it.
 *
 * That also closes the gate. The tally cookie is client-written and therefore
 * untrusted; a hand-edited one naming `/settings/roles` gets exactly as far as
 * the reader's own `roles` grant allows, because the link is looked up in the
 * catalogue and then passed through `can()` like any other destination. An
 * unrecognised path is dropped silently.
 */

export interface QuickLink {
  href: string;
  label: string;
  /** The module this destination sits under — "Fee Counter · Collect Fee". */
  section?: string;
  icon?: NavLink['icon'];
}

/** Every destination the menu knows about, keyed by path. */
function catalogue(): Map<string, { link: NavLink; section?: string }> {
  const out = new Map<string, { link: NavLink; section?: string }>();

  for (const item of PRIMARY_NAV) {
    out.set(linkKey(item.href), {
      link: { href: item.href, label: item.label, page: item.page, icon: item.icon },
    });
  }

  for (const sections of Object.values(MODULE_SECTIONS)) {
    for (const section of sections) {
      for (const link of section.links) {
        const key = linkKey(link.href);
        // The primary row wins: `/fees` is both a module and a submenu entry,
        // and "Fee Counter" is the name somebody looking for it would use.
        if (!out.has(key)) out.set(key, { link, section: section.title });
      }
    }
  }

  return out;
}

export interface QuickLinks {
  frequent: QuickLink[];
  favourites: QuickLink[];
  /** Everything this reader could pin, for the picker. */
  available: QuickLink[];
}

/** How many frequently-used rows the panel shows. More is a second menu. */
const FREQUENT_SHOWN = 6;

export async function loadQuickLinks(ctx: AccessContext): Promise<QuickLinks> {
  const store = await cookies();
  const known = catalogue();

  const allowed = (key: string): QuickLink | null => {
    const entry = known.get(key);
    if (!entry) return null;
    if (!can(ctx, entry.link.page)) return null;
    return {
      href: entry.link.href,
      label: entry.link.label,
      section: entry.section,
      icon: entry.link.icon,
    };
  };

  const favourites = parseFavourites(store.get(FAVOURITES_COOKIE)?.value)
    .map(allowed)
    .filter((link): link is QuickLink => link !== null);

  const pinned = new Set(favourites.map((link) => linkKey(link.href)));

  const frequent = parseTally(store.get(TALLY_COOKIE)?.value)
    .map((entry) => entry.path)
    // A pinned link is already on screen; listing it twice wastes half the
    // panel on one destination.
    .filter((path) => !pinned.has(path))
    .map(allowed)
    .filter((link): link is QuickLink => link !== null)
    .slice(0, FREQUENT_SHOWN);

  const available = [...known.keys()]
    .map(allowed)
    .filter((link): link is QuickLink => link !== null);

  return { frequent, favourites, available };
}
