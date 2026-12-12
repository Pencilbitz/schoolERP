/**
 * Where the person actually came from, one tab at a time.
 *
 * ── Why this exists next to `route-parent.ts` ──────────────────────────────
 * That file answers "what is above this page" from the address alone, which is
 * a stable answer and the right one when nobody knows anything else. It is not
 * what a back arrow means to the person clicking it: arriving at a student from
 * the fee counter and being returned to the student LIST is the arrow deciding
 * it knows better than they do. This file records the trail so the arrow can
 * return them to the screen they were actually on, and `route-parent` stays as
 * the floor under it — a fresh tab, a pasted link, a mail link have no trail,
 * and the hierarchy is what those get.
 *
 * ── Why not `history.back()` on its own ────────────────────────────────────
 * Because a history entry is not a page. Filters, pagers and tab strips in this
 * app navigate with `router.push`, so one visit to `/fees/collect` can be six
 * entries deep before anybody leaves it, and a one-step `back()` from the
 * counter lands on the same roll with the previous filter — an arrow that
 * visibly does nothing. The trail records the same thing the browser does, but
 * keyed by PAGE, so the walk can skip the entries that never changed which page
 * you were on.
 *
 * ── How an entry is identified ─────────────────────────────────────────────
 * Each history entry is stamped with an id inside `history.state`. On a route
 * change the stamp answers the one question the Next router will not: is this a
 * new page pushed on top of the last one, or a step back into one already
 * visited? An unstamped state means new (mint an id, remember the parent);
 * a stamp we have seen means a back/forward (move the cursor, append nothing).
 * The trail is therefore a chain from the tab's first page to here, and survives
 * a reload because `history.state` does.
 *
 * `replaceState` is indistinguishable from `pushState` here — both arrive as an
 * unstamped state — so a replace appends an entry the browser does not have.
 * That is why the walk skips same-page entries rather than counting steps, and
 * why `immediate` (below) is the only thing allowed to trigger a real
 * `history.back()`.
 *
 * Everything above the store at the bottom is pure, because `scripts/ci/
 * back-navigation.mjs` walks these cases without a browser.
 */

export interface NavEntry {
  id: number;
  /** Path and query, as it sat in the address bar. */
  url: string;
  /** The entry this one was opened from, or null for the tab's first page. */
  parent: number | null;
}

export interface NavTrail {
  entries: Record<number, NavEntry>;
  cursor: number | null;
  nextId: number;
  /**
   * Was the current entry PUSHED onto the one before it, rather than stepped
   * back into? Only then is the browser's own previous entry the same page this
   * trail calls the previous one — see `immediate` in `previousPage`.
   */
  pushed: boolean;
}

export const EMPTY_TRAIL: NavTrail = { entries: {}, cursor: null, nextId: 1, pushed: false };

/** The page part of a recorded url — the query is state, not a destination. */
export function pathOf(url: string): string {
  const path = url.split('?')[0]?.split('#')[0] ?? '';
  return path || '/';
}

/**
 * How much trail to keep. A tab left open all day would otherwise grow an
 * unbounded chain in `sessionStorage`; past a few dozen pages back, nobody is
 * returning by arrow anyway. Dropping the ROOT end rather than the near end is
 * what makes the cap invisible: the walk starts at the cursor.
 */
const MAX_TRAIL = 60;

/** The chain from the cursor back to the tab's first page, nearest first. */
export function chain(trail: NavTrail): NavEntry[] {
  const out: NavEntry[] = [];
  let id = trail.cursor;
  while (id !== null && out.length <= MAX_TRAIL) {
    const entry = trail.entries[id];
    if (!entry) break;
    out.push(entry);
    id = entry.parent;
  }
  return out;
}

/** Keep the chain and nothing else — a forward branch is history, not trail. */
function prune(trail: NavTrail): NavTrail {
  const kept = chain(trail).slice(0, MAX_TRAIL);
  const entries: Record<number, NavEntry> = {};
  for (const entry of kept) entries[entry.id] = entry;
  // The oldest kept entry is now a root: without this its parent id dangles and
  // the walk would stop one page early with no way to tell why.
  const oldest = kept[kept.length - 1];
  if (oldest && oldest.parent !== null) entries[oldest.id] = { ...oldest, parent: null };
  return { ...trail, entries };
}

/**
 * Record arriving at `url`.
 *
 * `stamped` is the id found in `history.state`, or null when there is none.
 * Returns the new trail and, when an entry was minted, the id the caller must
 * write back into `history.state` — the store does that; a test does not have to.
 */
export function visit(
  trail: NavTrail,
  url: string,
  stamped: number | null,
): { trail: NavTrail; stamp: number | null } {
  // A stamp we already know: a back, a forward, or a reload of this same entry.
  // The cursor moves and nothing is appended, which is what keeps stepping back
  // and forth through the same three pages from growing the trail.
  if (stamped !== null && trail.entries[stamped]) {
    return { trail: { ...trail, cursor: stamped, pushed: false }, stamp: null };
  }

  // Arriving at a page that is ALREADY behind you is a return to it, not a step
  // deeper — even though the router pushed and the entry is unstamped.
  //
  // This is the shape of nearly every save in this app: a form finishes, calls
  // `router.push` at its own list, and the person is back where they started
  // two pages ago. Appending that as a new page made the list's arrow point
  // DOWN into the record they had just left, and pressing it again came back to
  // the list — an arrow that ping-ponged between two screens and could never
  // climb out to the hub they actually came from. Filters, pagers and tab
  // strips arrive here too, and the same rule keeps them from growing the trail
  // at all rather than leaving same-page entries for the walk to skip.
  //
  // The match is on the PAGE, so the recorded address is refreshed to the one
  // now in the bar: come back to a list with a different filter and that filter
  // is what the arrow should later restore. `chain` is nearest-first, so a page
  // visited twice resolves to the nearer of the two.
  const path = pathOf(url);
  const returned = chain(trail).find((entry) => pathOf(entry.url) === path);
  if (returned) {
    return {
      trail: {
        ...trail,
        entries: { ...trail.entries, [returned.id]: { ...returned, url } },
        cursor: returned.id,
        // The browser's previous entry is the page we have just left, which is
        // not the page this trail now calls previous — so no `history.back()`.
        pushed: false,
      },
      // The new history entry carries the id of the entry it returned to, so a
      // reload or a later pop resolves to the same place.
      stamp: returned.id,
    };
  }

  const id = trail.nextId;
  const entry: NavEntry = { id, url, parent: trail.cursor };
  return {
    trail: prune({
      entries: { ...trail.entries, [id]: entry },
      cursor: id,
      nextId: id + 1,
      pushed: true,
    }),
    stamp: id,
  };
}

export interface PreviousPage {
  /** Path and query of the page to return to. */
  href: string;
  /**
   * True when the browser's own previous entry IS this page, so the arrow can
   * use `history.back()` and get scroll restoration for free. False after a
   * filter push, a replace, or a step back — those still return to the right
   * page, but by navigating to it rather than by popping.
   */
  immediate: boolean;
}

/**
 * The last page that was not this one.
 *
 * `currentPath` rather than the cursor's own url, because the cursor may be a
 * filter push away from where the address bar now is, and because a caller
 * already has the pathname the router gave it.
 */
export function previousPage(trail: NavTrail, currentPath: string): PreviousPage | null {
  const walked = chain(trail);
  const cursor = walked[0];
  if (!cursor) return null;

  for (let index = 1; index < walked.length; index += 1) {
    const entry = walked[index];
    if (pathOf(entry.url) === currentPath) continue;
    return { href: entry.url, immediate: trail.pushed && index === 1 };
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* The browser store                                                          */
/* -------------------------------------------------------------------------- */

const STAMP = '__srTrail';
const STORAGE_KEY = 'sr:nav-trail';

let trail: NavTrail = EMPTY_TRAIL;
let loaded = false;
const listeners = new Set<() => void>();

/**
 * `sessionStorage` and not `localStorage`: a trail belongs to one tab. Two tabs
 * open on two different records must not hand each other their back arrows.
 *
 * Every access is guarded — Safari in private mode throws on read, and a
 * browser that will not remember where somebody has been is not a reason for a
 * page to fail to render. The arrow simply falls back to the hierarchy.
 */
function load(): NavTrail {
  if (loaded) return trail;
  loaded = true;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (raw) trail = { ...EMPTY_TRAIL, ...(JSON.parse(raw) as NavTrail) };
  } catch {
    /* no storage, no trail */
  }
  return trail;
}

function save(next: NavTrail) {
  trail = next;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* the in-memory trail still works for this page's lifetime */
  }
  for (const listener of listeners) listener();
}

/** Called once per route change, from the recorder in each shell. */
export function recordVisit(url: string) {
  if (typeof window === 'undefined') return;

  const state = (window.history.state ?? null) as Record<string, unknown> | null;
  const stampedValue = state?.[STAMP];
  const stamped = typeof stampedValue === 'number' ? stampedValue : null;

  const result = visit(load(), url, stamped);
  if (result.stamp !== null) {
    try {
      // Spread, never replace: the router keeps its own tree in here, and a
      // state object that loses it takes the app's own back/forward with it.
      window.history.replaceState({ ...(state ?? {}), [STAMP]: result.stamp }, '');
    } catch {
      /* the trail is still usable, just not across a reload */
    }
  }
  save(result.trail);
}

export function subscribeToTrail(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function readTrail(): NavTrail {
  if (typeof window === 'undefined') return EMPTY_TRAIL;
  return load();
}

/** The server render, and the first client render that must match it. */
export function serverTrail(): NavTrail {
  return EMPTY_TRAIL;
}
