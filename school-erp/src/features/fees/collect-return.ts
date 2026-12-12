/**
 * The way back to the roll.
 *
 * ── The round trip this exists for ──────────────────────────────────────────
 * `/fees/collect` puts every filter in the URL, and says why at the top of its
 * own file: a clerk works a class at a time, and after every receipt the
 * browser comes back to the list. In the URL the class survives that return.
 *
 * Except it did not. The counter's three ways back — the `Collect` crumb,
 * `Cancel` on the lines step, and `Collect another fee` on the receipt — were
 * all a bare `/fees/collect`, which is the unfiltered whole school. So the one
 * thing the URL state was built to protect was thrown away by the links that
 * complete the trip, and a clerk working II-A re-picked the class, the section
 * and the balance chip after every single payment. At a window taking a
 * thousand payments a day that is the most repeated gesture in the module.
 *
 * The roll travels as one packed parameter on the counter's own URL, and comes
 * back out here.
 *
 * ── Why it is rebuilt key by key and not just appended ──────────────────────
 * `?back=` arrives from the address bar, which anyone may type into, and it
 * ends up as an `href`. Concatenating it would let a crafted value carry a
 * second `?`, a fragment, or — with a protocol-relative `//host` — a link off
 * the site altogether. Only the keys the list actually reads are copied out,
 * each one re-encoded, so the worst a hostile value can do is filter a roll
 * oddly. The destination is a constant in this file and never comes from input.
 *
 * ── Why `page` does not travel ──────────────────────────────────────────────
 * It does not. A clerk on page three of a roll takes a payment, and the
 * child they just settled leaves the "With dues" view — so the page they came
 * from is not the page they should return to, and page three of a list that is
 * now two pages long is empty. Coming back to the first page of the same
 * filters is the roll as it now stands, which is what they are working from.
 */

/**
 * The list's own filters, and nothing else.
 *
 * `page` is absent by the note above. `size` is kept: how many rows a clerk
 * likes to see is a preference for the whole morning, not for one screenful.
 */
const ROLL_KEYS = ['q', 'session', 'class', 'section', 'status', 'dues', 'size'] as const;

/**
 * How long a packed roll may be before it is ignored.
 *
 * Not a safety measure — the allowlist below is what makes the value safe to
 * use as a link. This only stops an absurd `q` from being carried into every
 * row's `href` on the roll.
 */
const MAX_ROLL = 300;

/**
 * Where the roll lives on a counter URL.
 *
 * `back` rather than anything fee-specific, because it is the shell's own
 * convention: `BackLink` — the arrow at the top left of every screen in the
 * product — reads the same parameter and returns to the parent with it applied.
 * That is what makes all four ways out of the counter agree; before it, the
 * crumb and the buttons kept the class and the arrow silently dropped it.
 */
export const RETURN_PARAM = 'back';

/** The list itself. The one place this path is written. */
export const LIST = '/fees/collect';

/**
 * Pack the list's current filters for the trip to the counter.
 *
 * Returns an empty string when nothing is filtered, so an unfiltered list adds
 * no parameter at all and the counter's URL stays as short as it was.
 */
export function packRoll(params: Record<string, string | undefined>): string {
  const out = new URLSearchParams();
  for (const key of ROLL_KEYS) {
    const value = params[key];
    if (value) out.set(key, value);
  }
  return out.toString();
}

/** The counter's URL for one student, carrying the roll they were found in. */
export function counterHref(studentId: string, roll: string): string {
  return roll
    ? `${LIST}/${studentId}?${RETURN_PARAM}=${encodeURIComponent(roll)}`
    : `${LIST}/${studentId}`;
}

/**
 * The way back to the list, from whatever the counter's URL carried.
 *
 * Always a path on this site — see the note above. A value that is absent,
 * oversized, or carries none of the list's keys is simply the unfiltered list,
 * which is where the link went before this existed.
 *
 * It re-enters through `packRoll` rather than repeating its loop: the allowlist
 * is what the whole safety argument above rests on, and an allowlist written
 * twice is one that can be widened in one place and not the other.
 */
export function rollBackHref(raw: string | undefined): string {
  if (!raw || raw.length > MAX_ROLL) return LIST;

  const query = packRoll(Object.fromEntries(new URLSearchParams(raw)));
  return query ? `${LIST}?${query}` : LIST;
}
