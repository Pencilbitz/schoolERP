/**
 * The bus and crew a route runs with, read across its trips.
 *
 * ── Why this needs reading at all ─────────────────────────────────────────
 * The crew lives on the TRIP (`transport_service_assignments`), because the
 * morning run and the run home can be a different bus. Most routes are not:
 * one bus and one driver do both. The yard list therefore has to answer
 * "who runs this route" from up to two trips that may or may not agree, and
 * say which — a card that showed the morning crew for a route whose afternoon
 * bus is a different one would be wrong half the day.
 *
 * Plain module, no `'use server'`: the list page reads it on the server and the
 * cards and the assign dialog read it in the browser.
 */

export type TripKind = 'pickup' | 'drop';

export interface CrewSet {
  vehicleId: string | null;
  driverId: string | null;
  attendantId: string | null;
}

export interface RouteCrewState {
  /** The trips the route runs, from its direction. */
  runs: TripKind[];
  /**
   * Each running trip's standing crew. Absent or null: the trip has not been
   * set up, or nobody is on it.
   */
  trips: Partial<Record<TripKind, CrewSet | null>>;
  /**
   * The route row's own bus and crew. Parents, the load view (seats free) and
   * the staff app read this one, so the assign dialog keeps it in step.
   */
  route: CrewSet;
}

export type CrewReading =
  /**
   * `from: 'route'` — no trip has a crew, and this is the route row's own bus
   * and driver: set before the route's trips were, or never carried onto them.
   */
  | { kind: 'common'; crew: CrewSet; from: 'trips' | 'route' }
  | { kind: 'split'; byTrip: { kind: TripKind; crew: CrewSet | null }[] }
  | { kind: 'none' };

export const EMPTY_CREW: CrewSet = { vehicleId: null, driverId: null, attendantId: null };

export const TRIP_LABEL: Record<TripKind, string> = {
  pickup: 'Pick-up',
  drop: 'Drop',
};

export function tripsRun(direction: 'pickup' | 'drop' | 'both'): TripKind[] {
  if (direction === 'pickup') return ['pickup'];
  if (direction === 'drop') return ['drop'];
  return ['pickup', 'drop'];
}

export function hasCrew(crew: CrewSet | null | undefined): crew is CrewSet {
  return Boolean(crew && (crew.vehicleId || crew.driverId || crew.attendantId));
}

/** Null and an all-empty crew are the same thing: nobody. */
export function sameCrew(a: CrewSet | null | undefined, b: CrewSet | null | undefined): boolean {
  const left = a ?? EMPTY_CREW;
  const right = b ?? EMPTY_CREW;
  return (
    (left.vehicleId ?? null) === (right.vehicleId ?? null) &&
    (left.driverId ?? null) === (right.driverId ?? null) &&
    (left.attendantId ?? null) === (right.attendantId ?? null)
  );
}

/**
 * One crew for the whole route, a different one per trip, or nobody.
 *
 * The trips win over the route row whenever any trip has a crew, because the
 * trip is what the day actually runs on. The route row is the fallback for a
 * route whose trips were never set up — its bus was chosen before trips
 * existed, and it is still what parents see.
 */
export function readCrew(state: RouteCrewState): CrewReading {
  const byTrip = state.runs.map((kind) => ({ kind, crew: state.trips[kind] ?? null }));

  if (byTrip.some((trip) => hasCrew(trip.crew))) {
    const first = byTrip[0].crew;
    return byTrip.every((trip) => sameCrew(trip.crew, first))
      ? { kind: 'common', crew: first as CrewSet, from: 'trips' }
      : { kind: 'split', byTrip };
  }

  return hasCrew(state.route)
    ? { kind: 'common', crew: state.route, from: 'route' }
    : { kind: 'none' };
}

/** What the assign dialog opens with: the crew already there, if any. */
export function crewToOffer(state: RouteCrewState): CrewSet {
  const reading = readCrew(state);
  if (reading.kind === 'common') return reading.crew;
  if (reading.kind === 'split') {
    return reading.byTrip.find((trip) => hasCrew(trip.crew))?.crew ?? EMPTY_CREW;
  }
  return EMPTY_CREW;
}
