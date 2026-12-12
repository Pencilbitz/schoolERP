/**
 * What makes a list of stops a route.
 *
 * ── Why this is not in `actions.ts` ────────────────────────────────────────
 * Four things need these two rules and they run in different places: the two
 * server actions that save a whole stop list, the single-stop save, and the two
 * dialogs that ought to say "you need one more stop" before somebody presses
 * Save rather than after. A `'use server'` module cannot export a plain
 * function (only async ones survive the boundary), and a rule the browser
 * cannot see is a rule the browser cannot warn about. So it lives here, pure,
 * and everything imports it.
 *
 * The database backs both rules up where it can — 0292 puts a unique index on
 * (route, active stop name), because a rule that only exists in TypeScript is a
 * rule that stops being true the first time anything writes another way.
 */

/**
 * The fewest stops a route may be saved with.
 *
 * A route is a run between places, and two points is a transfer, not a run: it
 * has no middle, so there is nothing for a stop-based fare to be a fare *of*
 * and nothing for a child to be picked up at between school and home. Three is
 * where a route starts behaving like one.
 *
 * A count of ACTIVE stops. A retired stop is off the run and does not keep a
 * route above the line — see `is_active` on `transport_stops`.
 */
export const MIN_STOPS_PER_ROUTE = 3;

/**
 * A stop name as it is compared, not as it is shown.
 *
 * Case and spacing are how two stops end up "different": somebody types
 * `Bus Stand`, somebody else types `bus  stand`, and the route now has two
 * stops that every human reading the list calls one stop. The stored name keeps
 * whatever they typed; only the comparison is flattened.
 */
export function stopNameKey(name: string | null | undefined): string {
  return (name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

/** The name as it is stored: trimmed, inner runs collapsed, case untouched. */
export function tidyStopName(name: string | null | undefined): string {
  return (name ?? '').trim().replace(/\s+/g, ' ');
}

export interface StopDraftLike {
  name?: string | null;
}

export type StopListVerdict<T> = { rows: T[] } | { error: string };

/**
 * Read a submitted stop list, or say what is wrong with it.
 *
 * Blank rows are dropped rather than refused — every one of these editors keeps
 * an empty row at the bottom for typing into, and refusing a list because of it
 * would make the form impossible to submit.
 *
 * Order matters in the message: the duplicate is named before the count,
 * because a person who typed the same stop twice and is one short needs to fix
 * the typo first — telling them to add a stop when they have already typed four
 * reads as nonsense.
 */
export function readStopList<T extends StopDraftLike>(stops: T[]): StopListVerdict<T> {
  const rows = stops
    .map((stop) => ({ ...stop, name: tidyStopName(stop.name) }))
    .filter((stop) => stop.name.length > 0);

  const seen = new Map<string, string>();
  for (const row of rows) {
    const key = stopNameKey(row.name);
    const first = seen.get(key);
    if (first !== undefined) {
      return {
        error:
          `Two stops on this route are both called “${first}”. ` +
          `A child is billed for the stop they board at, so the name has to say which one.`,
      };
    }
    seen.set(key, row.name);
  }

  if (rows.length < MIN_STOPS_PER_ROUTE) {
    const short = MIN_STOPS_PER_ROUTE - rows.length;
    return {
      error:
        `A route needs at least ${MIN_STOPS_PER_ROUTE} stops — this one has ` +
        `${rows.length === 0 ? 'none' : rows.length}. ` +
        `Add ${short} more before saving.`,
    };
  }

  return { rows };
}

/**
 * What to say when the database refuses a stop name.
 *
 * `saveStop` and the batch save both write names, and both can hit 0292's index
 * — the batch one only transiently, when two stops swap names and the first
 * write lands before the second has freed the name. `23505` on its own is not
 * something a person can act on, and the sequence-number message that used to
 * be shown for every 23505 is now a lie half the time.
 */
export function duplicateStopNameMessage(name?: string | null): string {
  const shown = tidyStopName(name);
  return shown
    ? `This route already has a stop called “${shown}”. Give it a different name, or rename the other one first.`
    : 'This route already has a stop with that name. Give it a different name, or rename the other one first.';
}

/** Does a Postgres error come from 0292's stop-name index? */
export function isStopNameClash(error: { code?: string; message?: string } | null): boolean {
  if (!error || error.code !== '23505') return false;
  return (error.message ?? '').includes('transport_stops_route_name_key');
}
