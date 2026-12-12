import 'server-only';

import { getAcademicYear } from '@/lib/academic-year';
import { fullName } from '@/lib/format';
import { schoolToday } from '@/lib/school-time';
import { selectAll, selectAllIn } from '@/lib/supabase/select-all';
import { createClient } from '@/lib/supabase/server';
import type { TransportDirection } from '@/types/database';
import { shiftIsoDate } from './documents';
import { TRIP_WINDOW_DAYS } from './vehicle-360-constants';
import {
  latestOdometer,
  measureFuel,
  pickRuns,
  sortTrips,
  type CrewRow,
  type FuelRow,
  type ServiceRef,
} from './vehicle-360-math';
import { inStudentYear, inTransportYear } from './year-scope';

/**
 * Everything the school knows about ONE bus, read in one go for its 360° page:
 * who sits in it, which runs it makes and how today's went, what it has burned,
 * what the workshop has done to it, and who drives it.
 *
 * ── Which runs are this bus's ─────────────────────────────────────────────
 * A route names a default bus (`transport_routes.vehicle_id`), but the crew of
 * each run lives on `transport_service_assignments`, and the morning and the
 * afternoon are routinely a different bus. So a run is this bus's when the crew
 * row in force today names this bus — a dated substitution first, as the trip
 * API reads it — OR when that row names no bus and its route's default is this
 * bus. The second half matters: a route set up with a bus but whose trips page
 * was never opened has services with no crew row at all, and that bus still
 * drives them. The rule itself is `pickRuns` in `vehicle-360-math.ts`, tested.
 *
 * ── Why seats are counted per run and not per route ───────────────────────
 * A child on a "pickup only" pass rides in the morning and not home. Counting
 * every pass on the route as one number (which `vw_transport_route_load` does,
 * for the fleet-wide view) overstates the afternoon and the morning alike when
 * the passes are split. Per run is what the bus actually carries at once.
 *
 * ── Year ──────────────────────────────────────────────────────────────────
 * Routes, services and riders are this academic year's (0551 and the student
 * year scope). Fuel, workshop visits and trips are the bus's own history and
 * are not — a refill from March is still a refill of this bus.
 */

export type Shift = 'morning' | 'afternoon' | 'evening';
export type TripStatus = 'scheduled' | 'started' | 'completed' | 'cancelled';

export interface CrewMember {
  id: string;
  name: string;
  phone: string | null;
  licenceNo: string | null;
  licenceExpiry: string | null;
  isAttendant: boolean;
  emergencyContact: string | null;
}

export interface BusRoute {
  id: string;
  name: string;
  code: string | null;
  direction: TransportDirection;
  isActive: boolean;
  /** This bus is the route's default vehicle (not only a run's). */
  isDefaultBus: boolean;
  driverId: string | null;
  attendantId: string | null;
  totalDistanceKm: number | null;
  stopCount: number;
}

export interface BusRun {
  serviceId: string;
  routeId: string;
  name: string;
  shift: Shift;
  applicableDays: string[];
  isActive: boolean;
  driverId: string | null;
  attendantId: string | null;
  /** The crew row the bus came from; null when inherited from the route. */
  since: string | null;
  isSubstitution: boolean;
  substitutionReason: string | null;
}

export interface BusRider {
  /** The pass id — unique per row even when a child holds two. */
  id: string;
  kind: 'student' | 'staff';
  personId: string;
  name: string;
  /** Class and section for a child; designation for staff. */
  detail: string | null;
  admissionNo: string | null;
  rollNo: number | null;
  routeId: string;
  stopId: string;
  stopName: string;
  stopSequence: number;
  pickupTime: string | null;
  dropTime: string | null;
  direction: TransportDirection;
  since: string;
}

export interface BusTrip {
  id: string;
  /** Null for a trip marked on a route with no service set up — 0663. */
  serviceId: string | null;
  serviceName: string | null;
  shift: Shift | null;
  routeName: string | null;
  tripDate: string;
  startTime: string | null;
  endTime: string | null;
  status: TripStatus;
  driverId: string | null;
  boarded: number;
  deboarded: number;
}

export interface BusFuelFill {
  id: string;
  fuelingDate: string;
  billNo: string | null;
  odometer: number | null;
  litres: number;
  cost: number;
  station: string;
  notDocumented: boolean;
  hasReceipt: boolean;
  /** km per litre since the previous fill, as the fuel ledger measures it. */
  mileage: number | null;
  distance: number | null;
}

export interface BusServiceVisit {
  id: string;
  logNo: string | null;
  serviceDate: string;
  odometer: number | null;
  serviceType: string;
  cost: number;
  station: string;
  description: string | null;
  hasInvoice: boolean;
}

export interface Vehicle360Snapshot {
  today: string;
  /** Lower-case weekday of `today` on the school's calendar, e.g. "monday". */
  todayWeekday: string;
  yearLabel: string | null;
  routes: BusRoute[];
  runs: BusRun[];
  riders: BusRider[];
  crew: CrewMember[];
  trips: BusTrip[];
  fuel: BusFuelFill[];
  service: BusServiceVisit[];
  /** The highest odometer reading on record, and where it came from. */
  odometer: { km: number; date: string; source: 'fuel' | 'service' } | null;
  /** Reads that failed. Shown, so an empty tab is never mistaken for "none". */
  errors: string[];
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

function weekdayOf(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return WEEKDAYS[new Date(y, (m ?? 1) - 1, d ?? 1).getDay()];
}

function message(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export async function loadVehicle360(vehicleId: string): Promise<Vehicle360Snapshot> {
  const supabase = await createClient();
  const year = await getAcademicYear();
  const yearId = year.selected?.id ?? null;
  const today = schoolToday();
  const tripSince = shiftIsoDate(today, -(TRIP_WINDOW_DAYS - 1));
  const errors: string[] = [];

  // ── 1. What hangs directly off the bus ──────────────────────────────────
  const [routesRes, ownAssignRes, fuelRows, serviceRes, tripsRes] = await Promise.all([
    inTransportYear(
      supabase
        .from('transport_routes')
        .select('id, name, code, direction, is_active, driver_id, attendant_id, total_distance_km')
        .eq('vehicle_id', vehicleId),
      yearId,
    ),
    // Every crew row that puts this bus on a run today — a dated substitution
    // included, which carries an end date and is the row that wins while it
    // lasts. Which of them actually holds is `pickRuns`'s question.
    supabase
      .from('transport_service_assignments')
      .select('service_id')
      .eq('vehicle_id', vehicleId)
      .lte('effective_from', today)
      .or(`effective_to.is.null,effective_to.gte.${today}`),
    // Every fill: mileage is measured against the previous fill over the whole
    // history, the same way the fuel ledger does it.
    selectAll(
      () =>
        supabase
          .from('transport_fuel_logs')
          .select(
            'id, fueling_date, bill_no, odometer_reading, fuel_quantity, fuel_cost, refill_station, not_documented, receipt_url',
          )
          .eq('vehicle_id', vehicleId),
      { label: 'transport_fuel_logs/vehicle-360' },
    ).catch((error: unknown) => {
      errors.push(`Fuel log: ${message(error, 'could not be read')}`);
      return [];
    }),
    supabase
      .from('transport_service_logs')
      .select(
        'id, log_no, service_date, odometer_reading, service_type, cost, service_station, description, document_url, created_at',
      )
      .eq('vehicle_id', vehicleId)
      .order('service_date', { ascending: false })
      .order('created_at', { ascending: false }),
    supabase
      .from('transport_trips')
      .select('id, service_id, route_id, kind, driver_id, trip_date, start_time, end_time, status')
      .eq('vehicle_id', vehicleId)
      .gte('trip_date', tripSince)
      .order('trip_date', { ascending: false }),
  ]);

  if (routesRes.error) errors.push(`Routes: ${routesRes.error.message}`);
  if (ownAssignRes.error) errors.push(`Trip crew: ${ownAssignRes.error.message}`);
  if (serviceRes.error) errors.push(`Service log: ${serviceRes.error.message}`);
  if (tripsRes.error) errors.push(`Trips: ${tripsRes.error.message}`);

  const defaultRoutes = routesRes.data ?? [];
  const ownAssignments = ownAssignRes.data ?? [];
  const tripRows = tripsRes.data ?? [];

  // ── 2. The services: those on the bus's routes, those it is crewed on, and
  //       those its trips ran (for naming history, so not year-filtered). ──────
  const defaultRouteIds = defaultRoutes.map((r) => r.id);
  const namedServiceIds = [
    ...new Set([
      ...ownAssignments.map((a) => a.service_id),
      // 0663: a trip marked on a route with no service set up has none.
      ...tripRows.flatMap((t) => (t.service_id ? [t.service_id] : [])),
    ]),
  ];

  const [byRouteRes, byIdRes] = await Promise.all([
    defaultRouteIds.length
      ? inTransportYear(
          supabase
            .from('transport_services')
            .select('id, route_id, name, shift, applicable_days, is_active, academic_session_id')
            .in('route_id', defaultRouteIds),
          yearId,
        )
      : Promise.resolve({ data: [], error: null }),
    namedServiceIds.length
      ? supabase
          .from('transport_services')
          .select('id, route_id, name, shift, applicable_days, is_active, academic_session_id')
          .in('id', namedServiceIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (byRouteRes.error) errors.push(`Runs: ${byRouteRes.error.message}`);
  if (byIdRes.error) errors.push(`Runs: ${byIdRes.error.message}`);

  const serviceById = new Map<string, ServiceRef>();
  for (const row of [...(byRouteRes.data ?? []), ...(byIdRes.data ?? [])] as ServiceRef[]) {
    serviceById.set(row.id, row);
  }

  // ── 3. This bus's runs. Every crew row of every candidate service is read —
  //       every bus's — because a run on this bus's own route that has been
  //       handed to another bus is that bus's, and only the other bus's row
  //       says so. ─────────────────────────────────────────────────────────────
  const ownServiceIds = new Set(ownAssignments.map((a) => a.service_id));
  const candidates = [...serviceById.values()].filter(
    (s) => ownServiceIds.has(s.id) || defaultRouteIds.includes(s.route_id),
  );
  const { data: crewRows, error: crewError } = candidates.length
    ? await supabase
        .from('transport_service_assignments')
        .select(
          'service_id, vehicle_id, driver_id, attendant_id, effective_from, effective_to, is_substitution, substitution_reason',
        )
        .in('service_id', candidates.map((s) => s.id))
        .lte('effective_from', today)
        .or(`effective_to.is.null,effective_to.gte.${today}`)
    : { data: [], error: null };
  if (crewError) errors.push(`Trip crew: ${crewError.message}`);

  const defaultRouteById = new Map(defaultRoutes.map((r) => [r.id, r]));
  const runs = pickRuns({
    vehicleId,
    candidates,
    crew: (crewRows ?? []) as CrewRow[],
    defaultRoutes,
    yearId,
    day: today,
  });

  // ── 4. The routes the bus serves: its default routes, and the routes of the
  //       runs it was lent to. ─────────────────────────────────────────────────
  const extraRouteIds = [
    ...new Set(runs.map((r) => r.routeId).filter((id) => !defaultRouteById.has(id))),
  ];
  // Trips can name routes from outside the year; those are fetched for their
  // name only.
  const tripRouteIds = [
    ...new Set(
      tripRows
        .map((t) => t.route_id ?? (t.service_id ? serviceById.get(t.service_id)?.route_id : undefined))
        .filter((id): id is string => Boolean(id) && !defaultRouteById.has(id as string)),
    ),
  ].filter((id) => !extraRouteIds.includes(id));

  const [extraRoutesRes, tripRoutesRes] = await Promise.all([
    extraRouteIds.length
      ? inTransportYear(
          supabase
            .from('transport_routes')
            .select('id, name, code, direction, is_active, driver_id, attendant_id, total_distance_km')
            .in('id', extraRouteIds),
          yearId,
        )
      : Promise.resolve({ data: [], error: null }),
    tripRouteIds.length
      ? supabase.from('transport_routes').select('id, name, code').in('id', tripRouteIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (extraRoutesRes.error) errors.push(`Routes: ${extraRoutesRes.error.message}`);

  const servedRouteRows = [...defaultRoutes, ...(extraRoutesRes.data ?? [])];
  const servedRouteIds = servedRouteRows.map((r) => r.id);
  const routeNameById = new Map<string, string>();
  for (const r of [...servedRouteRows, ...(tripRoutesRes.data ?? [])]) {
    routeNameById.set(r.id, r.code ? `${r.name} (${r.code})` : r.name);
  }

  // ── 5. Stops, and who holds a pass to one of them ─────────────────────────
  const { data: stopRows, error: stopsError } = servedRouteIds.length
    ? await supabase
        .from('transport_stops')
        .select('id, route_id, name, sequence_no, pickup_time, drop_time, is_active')
        .in('route_id', servedRouteIds)
        .order('sequence_no')
    : { data: [], error: null };
  if (stopsError) errors.push(`Stops: ${stopsError.message}`);

  const stops = stopRows ?? [];
  const stopById = new Map(stops.map((s) => [s.id, s]));
  const stopIds = stops.map((s) => s.id);

  type PassRow = {
    id: string;
    student_id: string;
    stop_id: string;
    direction: TransportDirection;
    starts_on: string;
  };
  type StaffPassRow = {
    id: string;
    staff_id: string;
    stop_id: string;
    direction: TransportDirection;
    starts_on: string;
  };

  const [studentPasses, staffPasses] = await Promise.all([
    selectAllIn<PassRow>(
      stopIds,
      (chunk) =>
        supabase
          .from('transport_assignments')
          .select('id, student_id, stop_id, direction, starts_on')
          .in('stop_id', chunk)
          .is('ends_on', null),
      { label: 'transport_assignments/vehicle-360' },
    ).catch((error: unknown) => {
      errors.push(`Riders: ${message(error, 'could not be read')}`);
      return [] as PassRow[];
    }),
    selectAllIn<StaffPassRow>(
      stopIds,
      (chunk) =>
        supabase
          .from('transport_staff_assignments')
          .select('id, staff_id, stop_id, direction, starts_on')
          .in('stop_id', chunk)
          .is('ends_on', null),
      { label: 'transport_staff_assignments/vehicle-360' },
    ).catch((error: unknown) => {
      errors.push(`Staff riders: ${message(error, 'could not be read')}`);
      return [] as StaffPassRow[];
    }),
  ]);

  // ── 6. Names: the children (this year's rows only), the staff riders, the
  //       crew, and the boarding scans of the trips in the window. ────────────
  const studentIds = [...new Set(studentPasses.map((p) => p.student_id))];
  const driverIds = [
    ...new Set(
      [
        ...servedRouteRows.flatMap((r) => [r.driver_id, r.attendant_id]),
        ...runs.flatMap((r) => [r.driverId, r.attendantId]),
        ...tripRows.map((t) => t.driver_id),
      ].filter((id): id is string => Boolean(id)),
    ),
  ];
  const tripIds = tripRows.map((t) => t.id);

  type StudentNameRow = {
    id: string;
    first_name: string;
    last_name: string | null;
    admission_no: string | null;
    roll_no: number | null;
    class_name: string | null;
    section: string | null;
  };
  type ScanRow = { trip_id: string; student_id: string; event_type: 'board' | 'deboard' | 'absent' };

  const [students, driversRes, scans] = await Promise.all([
    selectAllIn<StudentNameRow>(
      studentIds,
      (chunk) =>
        inStudentYear(
          supabase
            .from('students')
            .select('id, first_name, last_name, admission_no, roll_no, class_name, section')
            .in('id', chunk),
          yearId,
        ),
      { label: 'students/vehicle-360' },
    ).catch((error: unknown) => {
      errors.push(`Rider names: ${message(error, 'could not be read')}`);
      return [] as StudentNameRow[];
    }),
    driverIds.length
      ? supabase
          .from('transport_drivers')
          .select('id, staff_id, licence_no, licence_expiry, is_attendant, emergency_contact')
          .in('id', driverIds)
      : Promise.resolve({ data: [], error: null }),
    selectAllIn<ScanRow>(
      tripIds,
      (chunk) =>
        supabase
          .from('transport_attendance')
          .select('id, trip_id, student_id, event_type')
          // 0663 adds `absent` marks; they are not scans.
          .in('event_type', ['board', 'deboard'])
          .in('trip_id', chunk),
      { label: 'transport_attendance/vehicle-360' },
    ).catch((error: unknown) => {
      errors.push(`Boarding scans: ${message(error, 'could not be read')}`);
      return [] as ScanRow[];
    }),
  ]);
  if (driversRes.error) errors.push(`Crew: ${driversRes.error.message}`);

  const drivers = driversRes.data ?? [];
  const staffIds = [
    ...new Set([...staffPasses.map((p) => p.staff_id), ...drivers.map((d) => d.staff_id)]),
  ];
  const { data: staffRows, error: staffError } = staffIds.length
    ? await supabase
        .from('staff')
        .select('id, first_name, last_name, phone, designation, status')
        .in('id', staffIds)
    : { data: [], error: null };
  if (staffError) errors.push(`Staff names: ${staffError.message}`);

  const staffById = new Map((staffRows ?? []).map((s) => [s.id, s]));
  const studentById = new Map(students.map((s) => [s.id, s]));

  // ── 7. Assemble ───────────────────────────────────────────────────────────
  const riders: BusRider[] = [];
  for (const pass of studentPasses) {
    // Last year's children keep their open passes; they are not on this bus.
    const student = studentById.get(pass.student_id);
    const stop = stopById.get(pass.stop_id);
    if (!student || !stop) continue;
    riders.push({
      id: pass.id,
      kind: 'student',
      personId: student.id,
      name: fullName(student.first_name, student.last_name),
      detail: [student.class_name, student.section].filter(Boolean).join(' - ') || null,
      admissionNo: student.admission_no,
      rollNo: student.roll_no,
      routeId: stop.route_id,
      stopId: stop.id,
      stopName: stop.name,
      stopSequence: stop.sequence_no,
      pickupTime: stop.pickup_time,
      dropTime: stop.drop_time,
      direction: pass.direction,
      since: pass.starts_on,
    });
  }
  for (const pass of staffPasses) {
    const member = staffById.get(pass.staff_id);
    const stop = stopById.get(pass.stop_id);
    // A member who has left does not occupy a seat, open pass or not.
    if (!member || member.status !== 'active' || !stop) continue;
    riders.push({
      id: pass.id,
      kind: 'staff',
      personId: member.id,
      name: fullName(member.first_name, member.last_name),
      detail: member.designation,
      admissionNo: null,
      rollNo: null,
      routeId: stop.route_id,
      stopId: stop.id,
      stopName: stop.name,
      stopSequence: stop.sequence_no,
      pickupTime: stop.pickup_time,
      dropTime: stop.drop_time,
      direction: pass.direction,
      since: pass.starts_on,
    });
  }
  riders.sort(
    (a, b) =>
      a.stopSequence - b.stopSequence ||
      (a.kind === b.kind ? 0 : a.kind === 'student' ? -1 : 1) ||
      a.name.localeCompare(b.name),
  );

  const crew: CrewMember[] = drivers.map((d) => {
    const member = staffById.get(d.staff_id);
    return {
      id: d.id,
      name: member ? fullName(member.first_name, member.last_name) : 'Staff record removed',
      phone: member?.phone ?? null,
      licenceNo: d.licence_no,
      licenceExpiry: d.licence_expiry,
      isAttendant: d.is_attendant,
      emergencyContact: d.emergency_contact,
    };
  });

  const stopCount = new Map<string, number>();
  for (const stop of stops) {
    if (stop.is_active) stopCount.set(stop.route_id, (stopCount.get(stop.route_id) ?? 0) + 1);
  }
  const routes: BusRoute[] = servedRouteRows.map((r) => ({
    id: r.id,
    name: r.name,
    code: r.code,
    direction: r.direction,
    isActive: r.is_active,
    isDefaultBus: defaultRouteById.has(r.id),
    driverId: r.driver_id,
    attendantId: r.attendant_id,
    totalDistanceKm: r.total_distance_km,
    stopCount: stopCount.get(r.id) ?? 0,
  }));

  // Boarded = distinct children with a board scan; same for deboard.
  const boardedBy = new Map<string, Set<string>>();
  const deboardedBy = new Map<string, Set<string>>();
  for (const scan of scans) {
    if (scan.event_type === 'absent') continue;
    const target = scan.event_type === 'board' ? boardedBy : deboardedBy;
    let set = target.get(scan.trip_id);
    if (!set) target.set(scan.trip_id, (set = new Set()));
    set.add(scan.student_id);
  }

  const trips: BusTrip[] = sortTrips(tripRows.map((t): BusTrip => {
    const service = t.service_id ? serviceById.get(t.service_id) : undefined;
    const routeId = t.route_id ?? service?.route_id ?? null;
    return {
      id: t.id,
      serviceId: t.service_id,
      serviceName: service?.name ?? null,
      shift: service?.shift ?? (t.kind === 'pickup' ? 'morning' : t.kind === 'drop' ? 'afternoon' : null),
      routeName: routeId ? (routeNameById.get(routeId) ?? null) : null,
      tripDate: t.trip_date,
      startTime: t.start_time,
      endTime: t.end_time,
      status: t.status as TripStatus,
      driverId: t.driver_id,
      boarded: boardedBy.get(t.id)?.size ?? 0,
      deboarded: deboardedBy.get(t.id)?.size ?? 0,
    };
  }));

  // Mileage exactly as the fuel ledger works it out — see `measureFuel`.
  const fuel = measureFuel(fuelRows as FuelRow[]);

  const service: BusServiceVisit[] = (serviceRes.data ?? []).map((row) => ({
    id: row.id,
    logNo: row.log_no,
    serviceDate: row.service_date,
    odometer: row.odometer_reading === null ? null : Number(row.odometer_reading),
    serviceType: row.service_type,
    cost: Number(row.cost) || 0,
    station: row.service_station,
    description: row.description,
    hasInvoice: Boolean(row.document_url),
  }));

  const odometer = latestOdometer(fuel, service);

  return {
    today,
    todayWeekday: weekdayOf(today),
    yearLabel: year.selected?.name ?? null,
    routes,
    runs,
    riders,
    crew,
    trips,
    fuel,
    service,
    odometer,
    errors,
  };
}
