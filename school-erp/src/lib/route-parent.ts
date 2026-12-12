import { MODULE_SECTIONS, PRIMARY_NAV } from '@/lib/navigation';
import { ALL_CONSOLE_NAV_ITEMS } from '@/features/platform/navigation';
import { ROUTE_PATTERNS } from '@/lib/routes.generated';

/**
 * Where "back" goes, for every address in the app.
 *
 * Not `history.back()`. The browser's history is where the user has BEEN, which
 * is only sometimes where they want to return to: arrive at a student from a
 * report, edit them, save, and the history stack behind you is the form you just
 * left. This resolves the address one level up the hierarchy instead — the list
 * a record belongs to, the hub a screen sits under — so the arrow means the same
 * thing on every page and lands somewhere that exists.
 *
 * "Somewhere that exists" is the part that needs the manifest. Dropping the last
 * segment is right about 97% of the time and quietly 404s the rest: there is no
 * page at /transport/routes, only /transport and /transport/routes/[id]. So the
 * ancestors are walked from nearest to furthest and the first one the app
 * actually serves wins.
 */

const DYNAMIC = /^\[[^\]]+\]$/;
const CATCH_ALL = /^\[\.{3}[^\]]+\]$/;
const OPTIONAL_CATCH_ALL = /^\[\[\.{3}[^\]]+\]\]$/;

const split = (route: string) => route.split('/').filter(Boolean);

function patternMatches(patternSegments: string[], pathSegments: string[]): boolean {
  for (let index = 0; index < patternSegments.length; index += 1) {
    const segment = patternSegments[index];

    // A catch-all swallows the rest; the optional form also matches nothing,
    // which is why /console/[[...rest]] is the page serving plain /console.
    if (CATCH_ALL.test(segment)) return pathSegments.length > index;
    if (OPTIONAL_CATCH_ALL.test(segment)) return true;

    if (index >= pathSegments.length) return false;
    if (DYNAMIC.test(segment)) continue;
    if (segment !== pathSegments[index]) return false;
  }

  return patternSegments.length === pathSegments.length;
}

const PATTERNS = ROUTE_PATTERNS.map((pattern) => ({ pattern, segments: split(pattern) }));

/** The pattern Next would use to serve this address, or null if nothing does. */
export function matchRoute(pathname: string): string | null {
  const segments = split(pathname);
  // Static beats dynamic — /students/new is its own page, not a student called
  // "new" — so the more literal pattern is preferred where both would match.
  const score = (pattern: string) => split(pattern).filter((s) => !s.startsWith('[')).length;
  let best: string | null = null;
  for (const { pattern, segments: patternSegments } of PATTERNS) {
    if (!patternMatches(patternSegments, segments)) continue;
    if (best === null || score(pattern) > score(best)) best = pattern;
  }
  return best;
}

export function routeExists(pathname: string): boolean {
  return matchRoute(pathname) !== null;
}

/**
 * Every destination either menu names, so the arrow can say where it goes.
 *
 * The console's rail is in here as well as the school's. Without it every
 * `/master/*` back arrow fell through to `humanise()` on the last URL segment,
 * which is how a screen called "Console users" came to offer "Back to
 * Operators" and "Channel partners" offered "Back to Partners" — the old
 * words, surviving in the one place nobody thought to look because they are
 * not written down anywhere as words.
 */
const NAV_LABELS: Record<string, string> = (() => {
  const labels: Record<string, string> = {};
  for (const item of PRIMARY_NAV) labels[item.href] = item.label;
  for (const sections of Object.values(MODULE_SECTIONS)) {
    for (const section of sections) {
      for (const link of section.links) labels[link.href] ??= link.label;
    }
  }
  for (const item of ALL_CONSOLE_NAV_ITEMS) labels[item.href] ??= item.label;
  // The console's own index, which its nav calls "Dashboard" but which every
  // screen inside it goes back UP to.
  labels['/master'] ??= 'the console';
  return labels;
})();

/**
 * The portals' index pages, which the staff menu has no entry for.
 *
 * Without these the arrow reads "Back to Parent" on every family screen and
 * "Back to My" on every student one — `humanise()` doing its best with a URL
 * segment that was never a word. Both portals call their index "Overview", so
 * that is what the way back to it should say.
 */
const PORTAL_LABELS: Record<string, string> = {
  '/parent': 'Overview',
  '/my': 'Overview',
};

const WORDS_KEPT_SHORT: Record<string, string> = {
  id: 'ID',
  grn: 'GRN',
  sms: 'SMS',
  tc: 'TC',
};

/** `purchase-orders` → `Purchase Orders`, for a page the menu never names. */
export function humanise(segment: string): string {
  return segment
    .split('-')
    .map((word) => WORDS_KEPT_SHORT[word] ?? word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

export interface BackTarget {
  href: string;
  label: string;
}

/**
 * What the page at this address is called, or null when it is a record rather
 * than a place — "Back to [id]" says nothing, so a caller that gets null says
 * plain "Back" instead.
 *
 * Split out of `backTarget` because the arrow now has two things to name: the
 * ancestor it falls back to, and the page somebody actually came from, which
 * `nav-trail.ts` supplies as a url rather than as a route.
 */
export function pageLabel(pathname: string): string | null {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  const pattern = matchRoute(path);
  if (!pattern) return null;

  const segments = split(pattern);
  const last = segments[segments.length - 1] ?? '';
  return (
    PORTAL_LABELS[path] ?? NAV_LABELS[path] ?? (last.startsWith('[') ? null : humanise(last))
  );
}

/** `pageLabel`, said the way a back arrow says it. */
export function backLabel(pathname: string): string {
  const name = pageLabel(pathname);
  return name ? `Back to ${name}` : 'Back';
}

/**
 * The parent of `pathname`, or null when there is nothing above it.
 *
 * `home` is the floor: the shell's own index, which every page inside it can
 * fall back to when no ancestor is a real route (there is no /academics page,
 * only screens beneath it). Returning null on the floor itself is what keeps the
 * arrow off the one screen where it would point at nothing.
 */
export function backTarget(pathname: string, home = '/dashboard'): BackTarget | null {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  if (path === home || path === '/') return null;

  const segments = split(path);

  for (let depth = segments.length - 1; depth > 0; depth -= 1) {
    const candidate = `/${segments.slice(0, depth).join('/')}`;
    const pattern = matchRoute(candidate);
    if (!pattern) continue;

    // A parent whose own last segment is dynamic is a record, not a place:
    // "Back to [id]" says nothing, so the arrow travels unlabelled.
    return { href: candidate, label: backLabel(candidate) };
  }

  return {
    href: home,
    label: `Back to ${PORTAL_LABELS[home] ?? NAV_LABELS[home] ?? humanise(split(home)[0] ?? 'home')}`,
  };
}
