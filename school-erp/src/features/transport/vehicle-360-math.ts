/**
 * The arithmetic of the bus 360 page, kept free of React and of Supabase so it
 * can be tested on its own: which runs are this bus's, how full each run is,
 * what today holds for each run, and what the fuel and workshop ledgers add up
 * to. The loader (`vehicle-360.ts`) and the tabs both call into here.
 */
import type {
  BusFuelFill,
  BusRider,
  BusRoute,
  BusRun,
  BusServiceVisit,
  BusTrip,
  Shift,
  TripStatus,
} from './vehicle-360';

const SHIFT_ORDER: Record<Shift, number> = { morning: 0, afternoon: 1, evening: 2 };

/* -------------------------------------------------------------------------- */
/* Which runs are this bus's                                                   */
/* -------------------------------------------------------------------------- */

export interface ServiceRef {
  id: string;
  route_id: string;
  name: string;
  shift: Shift;
  applicable_days: string[] | null;
  is_active: boolean;
  academic_session_id: string | null;
}

export interface CrewRow {
  service_id: string;
  vehicle_id: string | null;
  driver_id: string | null;
  attendant_id: string | null;
  effective_from: string;
  effective_to: string | null;
  is_substitution: boolean;
  substitution_reason: string | null;
}

export interface RouteRef {
  id: string;
  driver_id: string | null;
  attendant_id: string | null;
}

/**
 * The crew row in force for a service on `day`, read the way the trip API
 * reads it when it starts a trip: in effect that day, a substitution before
 * the standing row, and the newest standing row before an older one.
 */
export function crewInForce(rows: CrewRow[], serviceId: string, day: string): CrewRow | null {
  return (
    rows
      .filter(
        (row) =>
          row.service_id === serviceId &&
          row.effective_from <= day &&
          (row.effective_to === null || row.effective_to >= day),
      )
      .sort(
        (a, b) =>
          Number(b.is_substitution) - Number(a.is_substitution) ||
          b.effective_from.localeCompare(a.effective_from),
      )[0] ?? null
  );
}

/**
 * The runs this bus makes, as of `day`.
 *
 * A run is this bus's when the crew row in force names this bus, or when the
 * row in force names no bus (or there is none) and the route's default bus is
 * this one. A run handed to another bus is that bus's, even on this bus's own
 * route — and a substitute bus standing in for a week owns the run that week.
 *
 * @param candidates    every service that might be this bus's: those on its
 *                      default routes, and those any crew row puts it on
 * @param crew          the crew rows of the candidates, every bus's
 * @param defaultRoutes this year's routes whose default vehicle is this bus
 */
export function pickRuns({
  vehicleId,
  candidates,
  crew,
  defaultRoutes,
  yearId,
  day,
}: {
  vehicleId: string;
  candidates: ServiceRef[];
  crew: CrewRow[];
  defaultRoutes: RouteRef[];
  yearId: string | null;
  day: string;
}): BusRun[] {
  const routeById = new Map(defaultRoutes.map((r) => [r.id, r]));
  const runs: BusRun[] = [];
  const seen = new Set<string>();

  for (const service of candidates) {
    if (seen.has(service.id) || service.academic_session_id !== yearId) continue;
    seen.add(service.id);

    const row = crewInForce(crew, service.id, day);
    const route = routeById.get(service.route_id) ?? null;
    const mine = row?.vehicle_id ? row.vehicle_id === vehicleId : route !== null;
    if (!mine) continue;

    runs.push({
      serviceId: service.id,
      routeId: service.route_id,
      name: service.name,
      shift: service.shift,
      applicableDays: service.applicable_days ?? [],
      isActive: service.is_active,
      driverId: row?.driver_id ?? route?.driver_id ?? null,
      attendantId: row?.attendant_id ?? route?.attendant_id ?? null,
      since: row?.vehicle_id ? row.effective_from : null,
      isSubstitution: row?.is_substitution ?? false,
      substitutionReason: row?.substitution_reason ?? null,
    });
  }

  return runs.sort(
    (a, b) => SHIFT_ORDER[a.shift] - SHIFT_ORDER[b.shift] || a.name.localeCompare(b.name),
  );
}

/** Newest first, and within a day the later run first. */
export function sortTrips<T extends { tripDate: string; shift: Shift | null }>(trips: T[]): T[] {
  return [...trips].sort(
    (a, b) =>
      b.tripDate.localeCompare(a.tripDate) ||
      (a.shift && b.shift ? SHIFT_ORDER[b.shift] - SHIFT_ORDER[a.shift] : 0),
  );
}

/* -------------------------------------------------------------------------- */
/* Seats                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * One trip's worth of seats: a route run in one direction.
 *
 * A morning run carries the passes that ride in (pick-up or both ways); an
 * afternoon or evening run carries the ones that ride home (drop or both).
 * Counting every pass on the route as one number overstates both runs the
 * moment some passes are one-way.
 */
export interface SeatLoad {
  key: string;
  routeId: string;
  routeName: string;
  kind: 'in' | 'home';
  label: string;
  riders: BusRider[];
}

export function seatLoads(routes: BusRoute[], runs: BusRun[], riders: BusRider[]): SeatLoad[] {
  const loads: SeatLoad[] = [];
  for (const route of routes) {
    const routeName = route.code ? `${route.name} (${route.code})` : route.name;
    const routeRuns = runs.filter((run) => run.routeId === route.id);

    // Only the runs this bus makes — a bus lent for the morning does not carry
    // the afternoon's riders. A route with no trips set up falls back to its
    // own direction.
    const kinds = new Set<'in' | 'home'>(
      routeRuns.length > 0
        ? routeRuns.map((run) => (run.shift === 'morning' ? 'in' : 'home'))
        : route.direction === 'pickup'
          ? ['in']
          : route.direction === 'drop'
            ? ['home']
            : ['in', 'home'],
    );

    for (const kind of (['in', 'home'] as const).filter((k) => kinds.has(k))) {
      const oneWay = kind === 'in' ? 'pickup' : 'drop';
      loads.push({
        key: `${route.id}:${kind}`,
        routeId: route.id,
        routeName,
        kind,
        label: kind === 'in' ? 'To school' : 'Home',
        riders: riders.filter(
          (r) => r.routeId === route.id && (r.direction === 'both' || r.direction === oneWay),
        ),
      });
    }
  }
  return loads;
}

/* -------------------------------------------------------------------------- */
/* Today                                                                       */
/* -------------------------------------------------------------------------- */

export type RunState = TripStatus | 'not_started' | 'not_today' | 'switched_off';

export interface RunToday {
  run: BusRun;
  trips: BusTrip[];
  state: RunState;
}

const TRIP_RANK: Record<TripStatus, number> = { started: 3, completed: 2, scheduled: 1, cancelled: 0 };

/**
 * What today holds for each run. The most advanced trip wins: a run restarted
 * after a cancelled attempt is on the road, not cancelled.
 */
export function runsToday(
  runs: BusRun[],
  trips: BusTrip[],
  today: string,
  weekday: string,
): RunToday[] {
  return runs.map((run) => {
    const todays = trips
      .filter((t) => t.tripDate === today && t.serviceId === run.serviceId)
      .sort((a, b) => TRIP_RANK[b.status] - TRIP_RANK[a.status]);
    let state: RunState;
    if (todays[0]) state = todays[0].status;
    else if (!run.isActive) state = 'switched_off';
    else if (run.applicableDays.length > 0 && !run.applicableDays.includes(weekday)) state = 'not_today';
    else state = 'not_started';
    return { run, trips: todays, state };
  });
}

/* -------------------------------------------------------------------------- */
/* Fuel                                                                        */
/* -------------------------------------------------------------------------- */

export interface FuelRow {
  id: string;
  fueling_date: string;
  bill_no: string | null;
  odometer_reading: number | string | null;
  fuel_quantity: number | string;
  fuel_cost: number | string;
  refill_station: string;
  not_documented: boolean;
  receipt_url: string | null;
}

/**
 * Every fill, newest first, with its mileage measured exactly as the fuel
 * ledger measures it: the distance since the previous fill over the previous
 * fill's litres, across the bus's whole history. A reading that went backwards
 * measures nothing rather than a negative mileage.
 */
export function measureFuel(rows: FuelRow[]): BusFuelFill[] {
  const chronological = [...rows].sort(
    (a, b) =>
      a.fueling_date.localeCompare(b.fueling_date) ||
      Number(a.odometer_reading ?? 0) - Number(b.odometer_reading ?? 0),
  );
  return chronological
    .map((current, index) => {
      const previous = index > 0 ? chronological[index - 1] : null;
      let mileage: number | null = null;
      let distance: number | null = null;
      if (
        current.odometer_reading !== null &&
        previous &&
        previous.odometer_reading !== null &&
        Number(previous.fuel_quantity) > 0
      ) {
        const travelled = Number(current.odometer_reading) - Number(previous.odometer_reading);
        if (travelled > 0) {
          distance = travelled;
          mileage = travelled / Number(previous.fuel_quantity);
        }
      }
      return {
        id: current.id,
        fuelingDate: current.fueling_date,
        billNo: current.bill_no,
        odometer: current.odometer_reading === null ? null : Number(current.odometer_reading),
        litres: Number(current.fuel_quantity) || 0,
        cost: Number(current.fuel_cost) || 0,
        station: current.refill_station,
        notDocumented: current.not_documented,
        hasReceipt: Boolean(current.receipt_url),
        mileage,
        distance,
      };
    })
    .reverse();
}

export interface FuelSummary {
  monthSpend: number;
  monthLitres: number;
  monthFills: number;
  /** Distance over litres burned, across every measured fill. */
  mileage: number | null;
  ratePerLitre: number | null;
  costPerKm: number | null;
  totalSpend: number;
  totalLitres: number;
  last: BusFuelFill | null;
}

/** `fuel` newest first, as `measureFuel` returns it. */
export function summariseFuel(fuel: BusFuelFill[], today: string): FuelSummary {
  const month = today.slice(0, 7);
  let monthSpend = 0;
  let monthLitres = 0;
  let monthFills = 0;
  let totalSpend = 0;
  let totalLitres = 0;
  let distance = 0;
  let burned = 0;
  for (const fill of fuel) {
    totalSpend += fill.cost;
    totalLitres += fill.litres;
    if (fill.fuelingDate.startsWith(month)) {
      monthSpend += fill.cost;
      monthLitres += fill.litres;
      monthFills += 1;
    }
    if (fill.mileage !== null && fill.distance !== null) {
      distance += fill.distance;
      burned += fill.distance / fill.mileage;
    }
  }
  const mileage = burned > 0 ? distance / burned : null;
  const ratePerLitre = totalLitres > 0 ? totalSpend / totalLitres : null;
  return {
    monthSpend,
    monthLitres,
    monthFills,
    mileage,
    ratePerLitre,
    costPerKm: mileage && ratePerLitre ? ratePerLitre / mileage : null,
    totalSpend,
    totalLitres,
    last: fuel[0] ?? null,
  };
}

/* -------------------------------------------------------------------------- */
/* Workshop                                                                    */
/* -------------------------------------------------------------------------- */

/** Whole days from `from` to `to`, both `YYYY-MM-DD`, on the local calendar. */
export function daysBetween(from: string, to: string): number {
  const parse = (iso: string) => {
    const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
    return new Date(y, (m ?? 1) - 1, d ?? 1).getTime();
  };
  return Math.round((parse(to) - parse(from)) / 86_400_000);
}

/** The highest reading on record, from the fuel or the workshop ledger. */
export function latestOdometer(
  fuel: BusFuelFill[],
  service: BusServiceVisit[],
): { km: number; date: string; source: 'fuel' | 'service' } | null {
  let best: { km: number; date: string; source: 'fuel' | 'service' } | null = null;
  for (const fill of fuel) {
    if (fill.odometer !== null && (!best || fill.odometer > best.km)) {
      best = { km: fill.odometer, date: fill.fuelingDate, source: 'fuel' };
    }
  }
  for (const visit of service) {
    if (visit.odometer !== null && (!best || visit.odometer > best.km)) {
      best = { km: visit.odometer, date: visit.serviceDate, source: 'service' };
    }
  }
  return best;
}

export interface ServiceSummary {
  last: BusServiceVisit | null;
  daysSinceLast: number | null;
  kmSinceLast: number | null;
  yearSpend: number;
  yearVisits: number;
  totalSpend: number;
}

/** `service` newest first. */
export function summariseService(
  service: BusServiceVisit[],
  today: string,
  odometerKm: number | null,
): ServiceSummary {
  const last = service[0] ?? null;
  const yearAgo = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
  let yearSpend = 0;
  let yearVisits = 0;
  let totalSpend = 0;
  for (const visit of service) {
    totalSpend += visit.cost;
    if (visit.serviceDate > yearAgo) {
      yearSpend += visit.cost;
      yearVisits += 1;
    }
  }
  // The last visit that recorded a reading, so one logged without a reading
  // does not make the distance unknowable.
  const lastWithReading = service.find((v) => v.odometer !== null) ?? null;
  return {
    last,
    daysSinceLast: last ? daysBetween(last.serviceDate, today) : null,
    kmSinceLast:
      lastWithReading?.odometer != null && odometerKm !== null
        ? Math.max(odometerKm - lastWithReading.odometer, 0)
        : null,
    yearSpend,
    yearVisits,
    totalSpend,
  };
}
