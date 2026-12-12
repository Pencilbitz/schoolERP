/**
 * The reader's own shortcuts — the two halves, and where each lives.
 *
 * Shapes and encoding only, and no `next/headers`: the tally is written by a
 * client component and the panel is rendered on the server, so both halves
 * import from here.
 *
 * ── Favourites: pinned, and the server owns them ──────────────────────────
 * `erp_qfav` is httpOnly and written only by a server action. It is a list of
 * paths somebody deliberately chose, and nothing in the page has any business
 * reading or rewriting it.
 *
 * ── Frequently used: counted, and the CLIENT owns them ────────────────────
 * `erp_qfreq` is deliberately NOT httpOnly, which is the one surprising
 * decision here and worth stating plainly.
 *
 * The panel has to be server-rendered — it is above the fold on the landing
 * page, and a client-rendered shortcut list would flash empty on every
 * navigation. So the server has to be able to read the tally, which means a
 * cookie rather than local storage.
 *
 * Writing it is the problem. A tally is bumped on EVERY page view, and the only
 * way for the server to write a cookie is a server action — a POST per
 * navigation, on every screen in the application, to record a number nobody is
 * waiting for. That is a real cost for a convenience feature.
 *
 * So the client writes it directly. What is exposed by dropping `httpOnly` is a
 * list of paths this person has visited, readable by scripts running on this
 * page as this person — which is to say, their own browsing of their own
 * application. Nothing here is a credential, nothing identifies anybody else,
 * and the same information is already in `sessionStorage` for the back arrow.
 *
 * The cookie rides on every request, so it is capped hard: see `TALLY_LIMIT`.
 */

export const FAVOURITES_COOKIE = 'erp_qfav';
export const TALLY_COOKIE = 'erp_qfreq';

/**
 * How many destinations the tally remembers.
 *
 * Twelve, because the cookie is sent with every request to every route and the
 * panel only ever shows six. The cap is enforced on write (drop the least-used)
 * and again on read, so a hand-edited cookie cannot grow the header.
 */
export const TALLY_LIMIT = 12;

/** How many favourites somebody may pin. A shortcut list of thirty is a menu. */
export const FAVOURITE_LIMIT = 8;

/** A path is only ever recorded as a path — no query, no fragment. */
export function linkKey(href: string): string {
  const path = href.split(/[?#]/)[0];
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
}

/* -------------------------------------------------------------------------- */
/* Favourites                                                                  */
/* -------------------------------------------------------------------------- */

export function serialiseFavourites(paths: string[]): string {
  return paths.slice(0, FAVOURITE_LIMIT).join('~');
}

export function parseFavourites(raw: string | undefined | null): string[] {
  if (!raw) return [];
  const out: string[] = [];
  for (const token of raw.split('~')) {
    const key = linkKey(token.trim());
    // A path, nothing clever. The cookie is user-editable, so anything that is
    // not an in-app absolute path is dropped rather than rendered as a link.
    if (!key.startsWith('/') || key.includes('//') || out.includes(key)) continue;
    out.push(key);
    if (out.length >= FAVOURITE_LIMIT) break;
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* The tally                                                                   */
/* -------------------------------------------------------------------------- */

export interface TallyEntry {
  path: string;
  count: number;
}

/** `path:count` pairs, tilde separated. Compact because it rides every request. */
export function serialiseTally(entries: TallyEntry[]): string {
  return entries
    .slice(0, TALLY_LIMIT)
    .map((entry) => `${entry.path}:${entry.count}`)
    .join('~');
}

export function parseTally(raw: string | undefined | null): TallyEntry[] {
  if (!raw) return [];
  const out: TallyEntry[] = [];

  for (const token of raw.split('~')) {
    const at = token.lastIndexOf(':');
    if (at < 1) continue;
    const path = linkKey(token.slice(0, at));
    const count = Number(token.slice(at + 1));
    if (!path.startsWith('/') || !Number.isFinite(count) || count <= 0) continue;
    if (out.some((entry) => entry.path === path)) continue;
    out.push({ path, count: Math.min(9999, Math.floor(count)) });
  }

  return out.sort((a, b) => b.count - a.count).slice(0, TALLY_LIMIT);
}

/** The tally with one more visit on it, re-sorted and re-capped. */
export function bumpTally(entries: TallyEntry[], path: string): TallyEntry[] {
  const key = linkKey(path);
  const next = entries.map((entry) => ({ ...entry }));
  const hit = next.find((entry) => entry.path === key);

  if (hit) hit.count += 1;
  else next.push({ path: key, count: 1 });

  return next.sort((a, b) => b.count - a.count).slice(0, TALLY_LIMIT);
}
