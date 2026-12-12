/**
 * Which stretches of a dashboard the reader has folded shut.
 *
 * ── Why this is separate from `dashboard-layout` ───────────────────────────
 * That file holds one ARRANGEMENT per dashboard — the order, the widths and the
 * switched-off panels of a single grid, keyed by the grid's storage key. A fold
 * is a different kind of preference: it is about a whole BAND, it spans the
 * fixed bands as well as the arrangeable one, and the same reader's folds have
 * to survive moving between `/dashboard` and `/dashboard/admin`. Encoding it as
 * a widget in somebody's grid would have meant inventing a widget that is not a
 * widget, in a cookie whose every other token is.
 *
 * ── Why a cookie, and not local storage ───────────────────────────────────
 * The same reason the widget arrangement and the sidebar's width are cookies:
 * these pages are server-rendered, so a preference the server cannot read
 * paints every band open and then folds them once the browser catches up — on
 * every navigation, not just the first. A band is the tallest thing on the page
 * it hides, so that jump is the whole screen moving.
 *
 * Shapes and encoding only, and no `next/headers`: the toggle is a client
 * component and imports from here, so one server-only import in this file
 * breaks every dashboard. Reading the cookie lives in `features/dashboard/
 * folds.ts` for that reason.
 */

export const DASHBOARD_FOLD_COOKIE = 'erp_dash_fold';

/**
 * A band's name in the cookie. Slugs only — the value is a flat list and the
 * separator has to stay unambiguous, and a key is written by hand at the call
 * site rather than derived from anything a reader can type.
 */
export const FOLD_KEY_PATTERN = /^[a-z0-9-]{1,40}$/;

/**
 * The wire form: folded band keys, tilde separated. Only the FOLDED ones are
 * written — an open band is the default, so a reader who has never touched a
 * fold carries no cookie at all, and a band shipped after they last touched one
 * arrives open rather than inheriting somebody's old decision.
 */
export function serialiseFolds(folded: Iterable<string>): string {
  const seen = new Set<string>();
  for (const key of folded) {
    if (FOLD_KEY_PATTERN.test(key)) seen.add(key);
  }
  return [...seen].join('~');
}

export function parseFolds(raw: string | undefined | null): Set<string> {
  const folded = new Set<string>();
  if (!raw) return folded;

  // The cookie is user-editable, so a token that is not a key is dropped rather
  // than repaired: the cost of a bad token is one band that will not fold, and
  // the cost of trusting it is a cookie that grows every time somebody edits it.
  for (const token of raw.split('~')) {
    if (FOLD_KEY_PATTERN.test(token)) folded.add(token);
  }
  return folded;
}
