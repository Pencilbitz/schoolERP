import { getAcademicYear } from '@/lib/academic-year';
import { createClient } from '@/lib/supabase/server';
import { selectAll, selectAllIn } from '@/lib/supabase/select-all';
import type { TransportRouteLoadRow } from '@/types/database';

import { loadTransportFeeSnapshot, type TransportMoneySnapshot } from './fee-reports';
import { inStudentYear, inTransportYear } from './year-scope';

/**
 * What the transport dashboard is built from.
 *
 * There is no `transport_dashboard()` RPC, and this does not add one. Every
 * figure below is computed in TypeScript from rows the caller can already see,
 * for the same reason the students and attendance analytics are: a route
 * in-charge whose RLS scope is two routes gets an honest two routes here rather
 * than a school-wide number they are not entitled to.
 *
 * ── Why compliance leads ───────────────────────────────────────────────────
 * A bus with lapsed insurance is not an administrative untidiness — it is a
 * vehicle that must not leave the gate, carrying children, with the school
 * liable. Nothing else on this page outranks it, so expiry is computed first
 * and the page leads on it.
 *
 * `transport_compliance_documents.status` is stored, and stored status goes
 * stale the moment nothing writes to the row — a document that expired
 * yesterday still reads `valid` until something recalculates it. So the bands
 * here are computed from `expiry_date` against today, and the stored column is
 * not consulted.
 *
 * ── Why the money comes from the reports module ────────────────────────────
 * A bus fare is never stored: it is resolved on every read from the child's
 * assignments and the stop pricing grid. This module does not resolve it a
 * second time — it calls `loadTransportFeeSnapshot()`, which runs the same
 * `loadBase()` the six transport fee reports run on. A dashboard that computed
 * fares its own way would disagree with the report the office prints, and
 * nobody could say which of the two was wrong.
 *
 * ── Why so much of this is a "records missing" count ───────────────────────
 * Most of what stops a transport office is not a number being bad — it is a
 * field being empty. A stop with no price bills nobody, a bus with no capacity
 * cannot be shown as full, a service with no driver cannot run tomorrow. Those
 * gaps are counted deliberately and shown as figures, because the screens they
 * live on cannot tell you how many of them there are.
 */

/** A document inside this many days of expiry counts as "expiring soon". */
export const EXPIRY_WARNING_DAYS = 30;

/** How far back the fuel, workshop, trip and scan figures look. */
export const WINDOW_DAYS = 90;

/** How many months the spend and joining trends draw. */
export const TREND_MONTHS = 6;

const DAY = 86_400_000;

/**
 * Today from the LOCAL calendar.
 *
 * `toISOString()` serialises IST midnight as the previous day, so a rider who
 * joined today reads as joining tomorrow and a certificate expiring today
 * reads as already lapsed. See the same helper in `fee-reports.ts`.
 */
const localDate = (value: Date) => value.toLocaleDateString('en-CA');

/** The six papers a bus is asked for, and the three a driver is. */
const VEHICLE_DOCUMENTS = ['rc', 'insurance', 'fitness', 'pollution', 'route_permit', 'road_tax'];
const DRIVER_DOCUMENTS = ['driving_license', 'police_verification', 'medical_fitness'];

const DOCUMENT_LABELS: Record<string, string> = {
  rc: 'Registration certificate',
  insurance: 'Insurance',
  fitness: 'Fitness certificate',
  pollution: 'Pollution certificate',
  route_permit: 'Route permit',
  road_tax: 'Road tax',
  driving_license: 'Driving licence',
  police_verification: 'Police verification',
  medical_fitness: 'Medical fitness',
};

export interface ExpiringDocument {
  id: string;
  /** The bus's registration, or the driver's name. */
  owner: string;
  ownerType: 'vehicle' | 'driver';
  kind: string;
  number: string;
  expiresOn: string;
  /** Negative when it has already lapsed. */
  daysLeft: number;
}

/** One bus, and what it has cost to keep on the road across the window. */
export interface VehicleRunningCost {
  id: string;
  label: string;
  litres: number;
  fills: number;
  fuel: number;
  jobs: number;
  workshop: number;
  total: number;
  /** Kilometres between chained odometer readings — null when none can be paired. */
  km: number | null;
  kmPerLitre: number | null;
  costPerKm: number | null;
}

export interface TransportDashboardAnalytics {
  routes: TransportRouteLoadRow[];
  /** Children with a live assignment — no end date, or one still in the future. */
  riders: number;
  /** Seats on every active vehicle that has a capacity recorded. */
  capacity: number;
  /** Routes carrying more riders than the bus has seats. */
  overloaded: TransportRouteLoadRow[];
  /** Routes with no bus, or a bus with no driver — neither can run tomorrow. */
  unstaffed: TransportRouteLoadRow[];
  vehicles: {
    total: number;
    active: number;
    withGps: number;
    noCapacity: number;
    rented: number;
    airConditioned: number;
  };
  drivers: { total: number; active: number; attendants: number; licenceLapsed: number };
  /** Documents already lapsed, soonest first. */
  expired: ExpiringDocument[];
  /** Documents inside the warning window, soonest first. */
  expiring: ExpiringDocument[];
  /** Buses whose paperwork is complete, partial, or entirely absent. */
  paperwork: {
    complete: number;
    partial: number;
    none: number;
    /** Active drivers without all three of licence, police check and medical. */
    driversIncomplete: number;
    /** How many buses are missing each certificate, worst first. */
    missingByType: { label: string; value: number }[];
  };
  /** Fuel and workshop spend per month across the trend, oldest first. */
  costByMonth: { label: string; fuel: number; workshop: number }[];
  fuel: {
    litres: number;
    cost: number;
    fills: number;
    /** Average paid per litre across the window — the number a rate rise shows in. */
    ratePerLitre: number | null;
    /** Refills with neither a bill number nor a receipt attached. */
    billsMissing: number;
  };
  workshop: {
    cost: number;
    jobs: number;
    byType: { label: string; value: number; hint: string }[];
    recent: {
      id: string;
      title: string;
      meta: string;
      cost: number;
    }[];
  };
  /** Fuel plus workshop per bus, dearest first. */
  running: VehicleRunningCost[];
  /** Distance the fleet covered across the window, from chained odometers. */
  distance: { km: number | null; costPerKm: number | null; kmPerLitre: number | null };
  /** Trips by status across the window. */
  trips: Partial<Record<'scheduled' | 'started' | 'completed' | 'cancelled', number>>;
  /** Timetabled services, and whether anybody is rostered to run them. */
  services: {
    total: number;
    active: number;
    byShift: { name: string; value: number }[];
    noVehicle: number;
    noDriver: number;
    noAttendant: number;
    unrostered: { id: string; title: string; meta: string }[];
  };
  /** Board and deboard scans across the window. */
  scans: { total: number; boarded: number; byMethod: { name: string; value: number }[] };
  /** Missed-pickup alerts nobody has closed. */
  missedPickups: number;
  /** Alerts raised across the window, whatever became of them. */
  alertsRaised: number;
  stops: {
    total: number;
    active: number;
    /** Stops carrying a fee head, so a fare can be raised against them. */
    withHead: number;
    noPickupTime: number;
    noDistance: number;
    noCoordinates: number;
    /** Riders per stop, busiest first. */
    load: { label: string; value: number; hint: string }[];
  };
  /** Where the riders sit in the school, and which way they ride. */
  riderShape: {
    byClass: { label: string; value: number }[];
    byDirection: { name: string; value: number }[];
    /** Live riders who joined, and riders whose ride ended, in the last 30 days. */
    joined: number;
    left: number;
    /** Riders starting each month across the trend. */
    joiningByMonth: { label: string; value: number }[];
  };
  /** Staff who ride the bus themselves — 0294's table. */
  staffRiders: {
    live: number;
    byRoute: { label: string; value: number }[];
    list: { id: string; title: string; meta: string }[];
  };
  /** Fee slabs published, so an assigned rider can actually be billed. */
  feeSlabs: number;
  /**
   * The fare book. Null when it could not be resolved — the money panels say so
   * rather than drawing zeroes, which would read as "nobody owes anything".
   */
  money: TransportMoneySnapshot | null;
}

export async function loadTransportDashboardAnalytics(): Promise<TransportDashboardAnalytics> {
  const supabase = await createClient();

  // Read before the queries are built rather than after: the routes and the
  // trips that run them are narrowed to the year, so the year has to be in hand
  // by the time the batch below is assembled. `getAcademicYear` is `cache()`d,
  // so this is the same read the shell has already done.
  const year = await getAcademicYear();
  const yearId = year.selected?.id ?? null;

  const now = new Date();
  const today = localDate(now);
  const windowSince = localDate(new Date(now.getTime() - WINDOW_DAYS * DAY));
  const thirtyDaysAgo = localDate(new Date(now.getTime() - 30 * DAY));

  // The trend reaches further back than the window so a six-month chart has six
  // months in it. Everything headline is filtered back down to the window.
  const trendStart = new Date(now.getFullYear(), now.getMonth() - (TREND_MONTHS - 1), 1);
  const trendSince = localDate(trendStart);

  const [
    routes,
    assignments,
    staffAssignments,
    vehicles,
    drivers,
    documents,
    fuel,
    serviceLogs,
    trips,
    services,
    crew,
    scans,
    alerts,
    slabs,
    staff,
    stops,
  ] = await Promise.all([
    inTransportYear(
      supabase.from('vw_transport_route_load').select('*'),
      yearId,
    ).order('route_name'),
    /*
     * Every bus pass, not the first thousand — the same read, and the same
     * reasoning, as `loadBase()` in `fee-reports.ts`.
     *
     * Nothing closes a pass when a year ends, so this read carries no filter
     * and the year narrowing is applied to the roll below. That makes its size
     * the school's whole riding history: one row per rider per stop change.
     * Truncated, the riders whose rows did not arrive are absent from the rider
     * count, the stop load, the joiners and the leavers at once — every
     * utilisation figure on the page, each one low by the same invisible amount.
     */
    selectAll<{
      id: string;
      student_id: string;
      stop_id: string;
      direction: string;
      starts_on: string;
      ends_on: string | null;
    }>(
      () =>
        supabase
          .from('transport_assignments')
          .select('id, student_id, stop_id, direction, starts_on, ends_on'),
      { label: 'transport.dashboard.assignments' },
    ),
    supabase
      .from('transport_staff_assignments')
      .select('id, staff_id, stop_id, direction, starts_on, ends_on'),
    supabase
      .from('transport_vehicles')
      .select(
        'id, registration_no, name, capacity, is_active, gps_enabled, category, is_ac, created_at',
      ),
    supabase.from('transport_drivers').select('id, staff_id, is_active, is_attendant, licence_expiry'),
    supabase
      .from('transport_compliance_documents')
      .select('id, owner_type, owner_id, document_type, document_number, expiry_date')
      .order('expiry_date'),
    supabase
      .from('transport_fuel_logs')
      .select('id, vehicle_id, fuel_quantity, fuel_cost, fueling_date, odometer_reading, bill_no, not_documented, receipt_url')
      .gte('fueling_date', trendSince)
      .order('fueling_date'),
    supabase
      .from('transport_service_logs')
      .select('id, vehicle_id, log_no, service_date, service_type, cost, service_station, odometer_reading')
      .gte('service_date', trendSince)
      .order('service_date', { ascending: false }),
    supabase.from('transport_trips').select('status').gte('trip_date', windowSince),
    inTransportYear(
      supabase.from('transport_services').select('id, route_id, name, shift, is_active'),
      yearId,
    ),
    supabase
      .from('transport_service_assignments')
      .select('service_id, vehicle_id, driver_id, attendant_id, effective_from, effective_to'),
    supabase
      .from('transport_attendance')
      .select('event_type, scan_method')
      // 0663 adds `absent` marks to this table; they are not scans.
      .in('event_type', ['board', 'deboard'])
      .gte('scanned_at', `${windowSince}T00:00:00Z`),
    supabase.from('transport_missed_pickup_alerts').select('id, status, alert_sent_at'),
    supabase.from('transport_fee_slabs').select('id'),
    supabase.from('staff').select('id, first_name, last_name'),
    supabase
      .from('transport_stops')
      .select('id, route_id, name, sequence_no, fee_type_id, pickup_time, drop_time, distance_km, latitude, longitude, is_active')
      .order('sequence_no'),
  ]);

  const routeRows = (routes.data ?? []) as TransportRouteLoadRow[];
  const stopRows = stops.data ?? [];
  const vehicleRows = vehicles.data ?? [];
  const driverRows = drivers.data ?? [];
  const staffRiderRows = staffAssignments.data ?? [];
  const fuelRows = fuel.data ?? [];
  const serviceRows = serviceLogs.data ?? [];

  /*
   * ---- Only the selected year's riders -------------------------------------
   *
   * A `students` row belongs to one academic year, so the child promoted into
   * 2027-28 is a DIFFERENT row from the one their 2026-27 assignment points at.
   * Nothing ends a transport assignment when a year does, so without this the
   * dashboard carries last year's roll forward for ever: switch the shell to
   * next year and it still reports the buses full of children who have moved on.
   *
   * The student lookup is hoisted up here rather than left further down where
   * the class breakdown used to do it, because every figure below — riders,
   * stop load, joiners, leavers — has to be drawn from the same filtered set.
   *
   * Staff riders are not filtered: `staff` rows are per school, not per year,
   * so there is no year on that side of the module to filter by.
   *
   * Chunked and paged: `assignedStudentIds` is every rider the school has ever
   * had, so the one query it used to be was both an `in (…)` list too long for
   * the URL and more than 1,000 rows coming back — and a rider missing from
   * `classOf` is dropped from `assignmentRows` two lines below, which is the
   * filter every figure on the page is drawn through.
   */
  const assignedStudentIds = [...new Set(assignments.map((row) => row.student_id))];
  const studentRows = await selectAllIn<{ id: string; class_name: string | null }>(
    assignedStudentIds,
    (chunk) =>
      inStudentYear(supabase.from('students').select('id, class_name').in('id', chunk), yearId),
    { label: 'transport.dashboard.riders' },
  );

  const classOf = new Map(studentRows.map((row) => [row.id, row.class_name]));
  const assignmentRows = assignments.filter((row) => classOf.has(row.student_id));

  const isLive = (row: { starts_on?: string; ends_on: string | null }) =>
    row.ends_on === null || row.ends_on >= today;

  /* ---- Who rides ---------------------------------------------------------- */

  // A live assignment is one that has not ended. A rider whose term finished in
  // March is not on the bus in September, and counting them inflates every
  // utilisation figure on the page.
  const liveAssignments = assignmentRows.filter(isLive);
  const riders = liveAssignments.length;

  const activeVehicles = vehicleRows.filter((row) => row.is_active);
  const capacity = activeVehicles.reduce((sum, row) => sum + (row.capacity ?? 0), 0);

  // `seats_free` is null when the bus has no capacity recorded — unknown, not
  // full — so an overload is only claimed where a capacity exists to exceed.
  const overloaded = routeRows.filter((row) => row.seats_free !== null && row.seats_free < 0);

  /*
   * `vw_transport_route_load` builds the driver's name with
   * `btrim(coalesce(first_name, '') || ' ' || coalesce(last_name, ''))`, so a
   * route with no driver comes back as an EMPTY STRING and never as null. The
   * old `=== null` test therefore never fired: DEMO's only route, which has no
   * driver at all, reported itself as fully crewed.
   */
  const hasDriver = (row: TransportRouteLoadRow) => (row.driver_name ?? '').trim().length > 0;
  const unstaffed = routeRows.filter(
    (row) => row.is_active && (row.vehicle_id === null || !hasDriver(row)),
  );

  /* ---- Names -------------------------------------------------------------- */

  const registration = new Map(
    vehicleRows.map((row) => [
      row.id,
      [row.registration_no, row.name].filter(Boolean).join(' · ') || 'Unnamed vehicle',
    ]),
  );

  const staffName = new Map(
    (staff.data ?? []).map((row) => [
      row.id,
      [row.first_name, row.last_name].filter(Boolean).join(' '),
    ]),
  );
  const driverName = new Map(
    driverRows.map((row) => [row.id, staffName.get(row.staff_id) ?? 'Staff record removed']),
  );

  const stopById = new Map(stopRows.map((row) => [row.id, row]));
  const routeNameById = new Map(routeRows.map((row) => [row.route_id, row.route_name]));
  const routeOfStop = (stopId: string) => {
    const stop = stopById.get(stopId);
    return stop ? (routeNameById.get(stop.route_id) ?? 'Route removed') : 'Stop removed';
  };

  /* ---- Compliance --------------------------------------------------------- */

  const startOfToday = new Date(`${today}T00:00:00Z`).getTime();

  const documentRows = documents.data ?? [];

  const documented: ExpiringDocument[] = documentRows.map((row) => ({
    id: row.id,
    owner:
      row.owner_type === 'vehicle'
        ? (registration.get(row.owner_id) ?? 'Vehicle removed')
        : (driverName.get(row.owner_id) ?? 'Driver removed'),
    ownerType: row.owner_type,
    kind: DOCUMENT_LABELS[row.document_type] ?? row.document_type,
    number: row.document_number,
    expiresOn: row.expiry_date,
    daysLeft: Math.round((new Date(`${row.expiry_date}T00:00:00Z`).getTime() - startOfToday) / DAY),
  }));

  const expired = documented
    .filter((doc) => doc.daysLeft < 0)
    .sort((a, b) => a.daysLeft - b.daysLeft);
  const expiring = documented
    .filter((doc) => doc.daysLeft >= 0 && doc.daysLeft <= EXPIRY_WARNING_DAYS)
    .sort((a, b) => a.daysLeft - b.daysLeft);

  /*
   * Coverage is a different question from expiry, and the more common failure:
   * a certificate that was never uploaded cannot expire, so it never appears in
   * the two lists above and the fleet looks compliant because nothing is known
   * about it.
   */
  const heldByVehicle = new Map<string, Set<string>>();
  for (const row of documentRows) {
    if (row.owner_type !== 'vehicle') continue;
    const held = heldByVehicle.get(row.owner_id) ?? new Set<string>();
    held.add(row.document_type);
    heldByVehicle.set(row.owner_id, held);
  }

  let complete = 0;
  let partial = 0;
  let none = 0;
  const missingCount = new Map<string, number>(VEHICLE_DOCUMENTS.map((type) => [type, 0]));

  for (const vehicle of activeVehicles) {
    const held = heldByVehicle.get(vehicle.id) ?? new Set<string>();
    const missing = VEHICLE_DOCUMENTS.filter((type) => !held.has(type));
    for (const type of missing) missingCount.set(type, (missingCount.get(type) ?? 0) + 1);
    if (missing.length === 0) complete += 1;
    else if (held.size === 0) none += 1;
    else partial += 1;
  }

  const heldByDriver = new Map<string, Set<string>>();
  for (const row of documentRows) {
    if (row.owner_type !== 'driver') continue;
    const held = heldByDriver.get(row.owner_id) ?? new Set<string>();
    held.add(row.document_type);
    heldByDriver.set(row.owner_id, held);
  }

  const driversIncomplete = driverRows.filter((row) => {
    if (!row.is_active) return false;
    const held = heldByDriver.get(row.id) ?? new Set<string>();
    return DRIVER_DOCUMENTS.some((type) => !held.has(type));
  }).length;

  const licenceLapsed = driverRows.filter(
    (row) => row.is_active && row.licence_expiry !== null && row.licence_expiry < today,
  ).length;

  /* ---- What it costs to run ----------------------------------------------- */

  const monthKeys: string[] = [];
  for (let i = TREND_MONTHS - 1; i >= 0; i -= 1) {
    const when = new Date(now.getFullYear(), now.getMonth() - i, 1);
    monthKeys.push(localDate(when).slice(0, 7));
  }

  const monthLabel = (key: string) =>
    new Date(`${key}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });

  const fuelMonths = new Map(monthKeys.map((key) => [key, 0]));
  const workshopMonths = new Map(monthKeys.map((key) => [key, 0]));

  const windowFuel = fuelRows.filter((row) => row.fueling_date >= windowSince);
  const windowWorkshop = serviceRows.filter((row) => row.service_date >= windowSince);

  for (const row of fuelRows) {
    const key = row.fueling_date.slice(0, 7);
    if (fuelMonths.has(key)) fuelMonths.set(key, (fuelMonths.get(key) ?? 0) + Number(row.fuel_cost));
  }
  for (const row of serviceRows) {
    const key = row.service_date.slice(0, 7);
    if (workshopMonths.has(key)) {
      workshopMonths.set(key, (workshopMonths.get(key) ?? 0) + Number(row.cost));
    }
  }

  const costByMonth = monthKeys.map((key) => ({
    label: monthLabel(key),
    fuel: Math.round(fuelMonths.get(key) ?? 0),
    workshop: Math.round(workshopMonths.get(key) ?? 0),
  }));

  const litres = windowFuel.reduce((sum, row) => sum + Number(row.fuel_quantity), 0);
  const fuelCost = windowFuel.reduce((sum, row) => sum + Number(row.fuel_cost), 0);
  const workshopCost = windowWorkshop.reduce((sum, row) => sum + Number(row.cost), 0);

  /*
   * Mileage is tank to tank: the distance between two consecutive odometer
   * readings on the same bus, divided by the fuel bought at the SECOND of them.
   * A fill with no odometer breaks the chain rather than being guessed at, and
   * the first fill of every bus has nothing before it — both are why a bus can
   * have refills on file and still report no mileage.
   */
  const runningByVehicle = new Map<string, VehicleRunningCost>();
  const runningFor = (id: string | null): VehicleRunningCost => {
    const key = id ?? 'unassigned';
    const existing = runningByVehicle.get(key);
    if (existing) return existing;
    const created: VehicleRunningCost = {
      id: key,
      label: (id && registration.get(id)) || 'No bus recorded',
      litres: 0,
      fills: 0,
      fuel: 0,
      jobs: 0,
      workshop: 0,
      total: 0,
      km: null,
      kmPerLitre: null,
      costPerKm: null,
    };
    runningByVehicle.set(key, created);
    return created;
  };

  for (const row of windowFuel) {
    const entry = runningFor(row.vehicle_id);
    entry.fills += 1;
    entry.litres += Number(row.fuel_quantity);
    entry.fuel += Number(row.fuel_cost);
  }
  for (const row of windowWorkshop) {
    const entry = runningFor(row.vehicle_id);
    entry.jobs += 1;
    entry.workshop += Number(row.cost);
  }

  // Kilometres, chained per bus over the fills that fall inside the window so
  // the distance and the money it bought refer to the same span.
  const chainKm = new Map<string, { km: number; litres: number }>();
  const byVehicle = new Map<string, typeof windowFuel>();
  for (const row of windowFuel) {
    if (!row.vehicle_id) continue;
    const list = byVehicle.get(row.vehicle_id) ?? [];
    list.push(row);
    byVehicle.set(row.vehicle_id, list);
  }
  for (const [vehicleId, list] of byVehicle) {
    const ordered = [...list].sort((a, b) => a.fueling_date.localeCompare(b.fueling_date));
    let km = 0;
    let chained = 0;
    for (let i = 1; i < ordered.length; i += 1) {
      const previous = ordered[i - 1].odometer_reading;
      const current = ordered[i].odometer_reading;
      if (previous === null || current === null) continue;
      const run = Number(current) - Number(previous);
      if (run <= 0) continue;
      km += run;
      chained += Number(ordered[i].fuel_quantity);
    }
    if (km > 0) chainKm.set(vehicleId, { km, litres: chained });
  }

  for (const [vehicleId, chain] of chainKm) {
    const entry = runningFor(vehicleId);
    entry.km = Math.round(chain.km);
    entry.kmPerLitre = chain.litres > 0 ? Math.round((chain.km / chain.litres) * 10) / 10 : null;
  }

  const running = [...runningByVehicle.values()]
    .map((entry) => {
      const total = Math.round(entry.fuel + entry.workshop);
      return {
        ...entry,
        litres: Math.round(entry.litres),
        fuel: Math.round(entry.fuel),
        workshop: Math.round(entry.workshop),
        total,
        costPerKm: entry.km && entry.km > 0 ? Math.round((total / entry.km) * 100) / 100 : null,
      };
    })
    .sort((a, b) => b.total - a.total);

  const fleetKm = [...chainKm.values()].reduce((sum, chain) => sum + chain.km, 0);
  const chainedLitres = [...chainKm.values()].reduce((sum, chain) => sum + chain.litres, 0);

  const workshopByType = new Map<string, { value: number; jobs: number }>();
  for (const row of windowWorkshop) {
    const entry = workshopByType.get(row.service_type) ?? { value: 0, jobs: 0 };
    entry.value += Number(row.cost);
    entry.jobs += 1;
    workshopByType.set(row.service_type, entry);
  }

  /* ---- Timetable ---------------------------------------------------------- */

  const serviceRowsAll = services.data ?? [];
  const activeServices = serviceRowsAll.filter((row) => row.is_active);

  const liveCrew = (crew.data ?? []).filter(
    (row) =>
      row.effective_from <= today && (row.effective_to === null || row.effective_to >= today),
  );
  const crewByService = new Map<string, (typeof liveCrew)[number]>();
  for (const row of liveCrew) crewByService.set(row.service_id, row);

  const shiftCounts = new Map<string, number>();
  for (const row of activeServices) {
    shiftCounts.set(row.shift, (shiftCounts.get(row.shift) ?? 0) + 1);
  }

  const unrostered = activeServices
    .filter((row) => {
      const rostered = crewByService.get(row.id);
      return !rostered || !rostered.vehicle_id || !rostered.driver_id;
    })
    .slice(0, 8)
    .map((row) => {
      const rostered = crewByService.get(row.id);
      const missing = !rostered
        ? 'Nobody rostered at all'
        : [!rostered.vehicle_id && 'no bus', !rostered.driver_id && 'no driver']
            .filter(Boolean)
            .join(' and ');
      return {
        id: row.id,
        title: row.name,
        meta: `${routeNameById.get(row.route_id) ?? 'Route removed'} · ${row.shift} · ${missing}`,
      };
    });

  const tripStats: Partial<Record<'scheduled' | 'started' | 'completed' | 'cancelled', number>> = {};
  for (const trip of trips.data ?? []) {
    const status = trip.status as 'scheduled' | 'started' | 'completed' | 'cancelled';
    tripStats[status] = (tripStats[status] ?? 0) + 1;
  }

  const scanRows = scans.data ?? [];
  const scanMethods = new Map<string, number>();
  for (const row of scanRows) {
    scanMethods.set(row.scan_method, (scanMethods.get(row.scan_method) ?? 0) + 1);
  }

  /* ---- Stops -------------------------------------------------------------- */

  const activeStops = stopRows.filter((row) => row.is_active);
  const ridersByStop = new Map<string, number>();
  for (const row of liveAssignments) {
    ridersByStop.set(row.stop_id, (ridersByStop.get(row.stop_id) ?? 0) + 1);
  }

  const stopLoad = [...ridersByStop.entries()]
    .map(([stopId, value]) => {
      const stop = stopById.get(stopId);
      return {
        label: stop?.name ?? 'Stop removed',
        value,
        hint: stop
          ? `${routeNameById.get(stop.route_id) ?? 'Route removed'} · stop ${stop.sequence_no}`
          : 'The stop behind this assignment no longer exists',
      };
    })
    .sort((a, b) => b.value - a.value)
    .slice(0, 10);

  /* ---- The shape of the roll ---------------------------------------------- */

  const classCounts = new Map<string, number>();
  for (const row of liveAssignments) {
    const className = classOf.get(row.student_id) ?? 'Class not recorded';
    classCounts.set(className, (classCounts.get(className) ?? 0) + 1);
  }

  const directionCounts = new Map<string, number>();
  for (const row of liveAssignments) {
    directionCounts.set(row.direction, (directionCounts.get(row.direction) ?? 0) + 1);
  }

  const joiningMonths = new Map(monthKeys.map((key) => [key, 0]));
  for (const row of assignmentRows) {
    const key = row.starts_on.slice(0, 7);
    if (joiningMonths.has(key)) joiningMonths.set(key, (joiningMonths.get(key) ?? 0) + 1);
  }

  const joined = assignmentRows.filter(
    (row) => row.starts_on >= thirtyDaysAgo && row.starts_on <= today,
  ).length;
  const left = assignmentRows.filter(
    (row) => row.ends_on !== null && row.ends_on >= thirtyDaysAgo && row.ends_on <= today,
  ).length;

  /* ---- Staff on the bus ---------------------------------------------------- */

  const liveStaffRiders = staffRiderRows.filter(isLive);
  const staffByRoute = new Map<string, number>();
  for (const row of liveStaffRiders) {
    const route = routeOfStop(row.stop_id);
    staffByRoute.set(route, (staffByRoute.get(route) ?? 0) + 1);
  }

  /* ---- The fare book ------------------------------------------------------ */

  // A money failure must not take the whole page down with it: the fleet's
  // compliance is the reason this dashboard exists, and it is readable without
  // a single rupee resolving.
  let money: TransportMoneySnapshot | null = null;
  try {
    money = await loadTransportFeeSnapshot();
  } catch {
    money = null;
  }

  return {
    routes: routeRows,
    riders,
    capacity,
    overloaded,
    unstaffed,
    vehicles: {
      total: vehicleRows.length,
      active: activeVehicles.length,
      withGps: activeVehicles.filter((row) => row.gps_enabled).length,
      noCapacity: activeVehicles.filter((row) => row.capacity === null).length,
      rented: activeVehicles.filter((row) => row.category === 'rented').length,
      airConditioned: activeVehicles.filter((row) => row.is_ac).length,
    },
    drivers: {
      total: driverRows.length,
      active: driverRows.filter((row) => row.is_active).length,
      attendants: driverRows.filter((row) => row.is_attendant && row.is_active).length,
      licenceLapsed,
    },
    expired,
    expiring,
    paperwork: {
      complete,
      partial,
      none,
      driversIncomplete,
      missingByType: [...missingCount.entries()]
        .filter(([, value]) => value > 0)
        .map(([type, value]) => ({ label: DOCUMENT_LABELS[type] ?? type, value }))
        .sort((a, b) => b.value - a.value),
    },
    costByMonth,
    fuel: {
      litres: Math.round(litres),
      cost: Math.round(fuelCost),
      fills: windowFuel.length,
      ratePerLitre: litres > 0 ? Math.round((fuelCost / litres) * 100) / 100 : null,
      billsMissing: windowFuel.filter(
        (row) => row.not_documented || (!row.bill_no && !row.receipt_url),
      ).length,
    },
    workshop: {
      cost: Math.round(workshopCost),
      jobs: windowWorkshop.length,
      byType: [...workshopByType.entries()]
        .map(([label, entry]) => ({
          label,
          value: Math.round(entry.value),
          hint: `${entry.jobs} ${entry.jobs === 1 ? 'job' : 'jobs'}`,
        }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 10),
      recent: windowWorkshop.slice(0, 8).map((row) => ({
        id: row.id,
        title: `${row.service_type} · ${row.vehicle_id ? (registration.get(row.vehicle_id) ?? 'Vehicle removed') : 'No bus recorded'}`,
        meta: `${row.service_date} · ${row.service_station}${row.log_no ? ` · ${row.log_no}` : ''}`,
        cost: Math.round(Number(row.cost)),
      })),
    },
    running,
    distance: {
      km: fleetKm > 0 ? Math.round(fleetKm) : null,
      costPerKm:
        fleetKm > 0 ? Math.round(((fuelCost + workshopCost) / fleetKm) * 100) / 100 : null,
      kmPerLitre:
        fleetKm > 0 && chainedLitres > 0 ? Math.round((fleetKm / chainedLitres) * 10) / 10 : null,
    },
    trips: tripStats,
    services: {
      total: serviceRowsAll.length,
      active: activeServices.length,
      byShift: [...shiftCounts.entries()].map(([name, value]) => ({ name, value })),
      noVehicle: activeServices.filter((row) => !crewByService.get(row.id)?.vehicle_id).length,
      noDriver: activeServices.filter((row) => !crewByService.get(row.id)?.driver_id).length,
      noAttendant: activeServices.filter((row) => !crewByService.get(row.id)?.attendant_id).length,
      unrostered,
    },
    scans: {
      total: scanRows.length,
      boarded: scanRows.filter((row) => row.event_type === 'board').length,
      byMethod: [...scanMethods.entries()].map(([name, value]) => ({ name, value })),
    },
    missedPickups: (alerts.data ?? []).filter((row) => row.status === 'pending').length,
    alertsRaised: (alerts.data ?? []).filter(
      (row) => row.alert_sent_at.slice(0, 10) >= windowSince,
    ).length,
    stops: {
      total: stopRows.length,
      active: activeStops.length,
      withHead: activeStops.filter((row) => row.fee_type_id !== null).length,
      noPickupTime: activeStops.filter((row) => !row.pickup_time && !row.drop_time).length,
      noDistance: activeStops.filter((row) => row.distance_km === null).length,
      noCoordinates: activeStops.filter((row) => row.latitude === null || row.longitude === null)
        .length,
      load: stopLoad,
    },
    riderShape: {
      byClass: [...classCounts.entries()]
        .map(([label, value]) => ({ label, value }))
        .sort((a, b) => b.value - a.value),
      byDirection: [...directionCounts.entries()].map(([name, value]) => ({ name, value })),
      joined,
      left,
      joiningByMonth: monthKeys.map((key) => ({
        label: monthLabel(key),
        value: joiningMonths.get(key) ?? 0,
      })),
    },
    staffRiders: {
      live: liveStaffRiders.length,
      byRoute: [...staffByRoute.entries()]
        .map(([label, value]) => ({ label, value }))
        .sort((a, b) => b.value - a.value),
      list: liveStaffRiders.slice(0, 8).map((row) => ({
        id: row.id,
        title: staffName.get(row.staff_id) ?? 'Staff record removed',
        meta: `${routeOfStop(row.stop_id)} · ${stopById.get(row.stop_id)?.name ?? 'Stop removed'} · ${row.direction}`,
      })),
    },
    feeSlabs: (slabs.data ?? []).length,
    money,
  };
}
