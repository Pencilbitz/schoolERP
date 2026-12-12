/**
 * The bus register — who was on each run, by day. 0663.
 *
 * A run is one route, one day, pick-up or drop. Everything here goes through
 * the definer functions of 0663, which decide visibility themselves: a
 * transport viewer sees every bus, an editor marks every bus, and a driver or
 * attendant sees and marks only their own (that half is the app's). The page
 * never filters by role on its own, so it cannot disagree with the app.
 *
 * Plain module: read by the page and the upload route on the server, and its
 * types by the client components.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

export type RunKind = 'pickup' | 'drop';
export type RunMark = 'present' | 'absent';
export type TripStatus = 'not_started' | 'scheduled' | 'started' | 'completed' | 'cancelled';

export const RUN_KIND_LABEL: Record<RunKind, string> = {
  pickup: 'Pick-up',
  drop: 'Drop',
};

export const TRIP_STATUS_LABEL: Record<TripStatus, string> = {
  not_started: 'Not started',
  scheduled: 'Not started',
  started: 'On the way',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export interface RunSummary {
  routeId: string;
  routeName: string;
  routeCode: string | null;
  kind: RunKind;
  vehicleNo: string | null;
  driverName: string | null;
  driverPhone: string | null;
  attendantName: string | null;
  attendantPhone: string | null;
  riders: number;
  present: number;
  absent: number;
  tripId: string | null;
  tripStatus: TripStatus;
  startedAt: string | null;
  completedAt: string | null;
  canMark: boolean;
  /** 0664 — the crew the run is going out with, and what a swap replaced. */
  vehicleId: string | null;
  driverId: string | null;
  attendantId: string | null;
  vehicleChanged: boolean;
  driverChanged: boolean;
  attendantChanged: boolean;
  usualVehicleNo: string | null;
  usualDriverName: string | null;
  usualAttendantName: string | null;
  overrideId: string | null;
  overrideReason: string | null;
}

export function isSwapped(run: RunSummary): boolean {
  return run.vehicleChanged || run.driverChanged || run.attendantChanged;
}

/** "Bus TN-39-AB-1234 instead of TN-39-BX-4821", one line per change. */
export function swapLines(run: RunSummary): string[] {
  const lines: string[] = [];
  if (run.vehicleChanged) {
    lines.push(`Bus ${run.vehicleNo ?? 'none'} instead of ${run.usualVehicleNo ?? 'none'}`);
  }
  if (run.driverChanged) {
    lines.push(`Driver ${run.driverName ?? 'none'} instead of ${run.usualDriverName ?? 'none'}`);
  }
  if (run.attendantChanged) {
    lines.push(`Attendant ${run.attendantName ?? 'none'} instead of ${run.usualAttendantName ?? 'none'}`);
  }
  return lines;
}

export interface SwapOption {
  value: string;
  label: string;
}

export interface SwapOptions {
  vehicles: SwapOption[];
  drivers: SwapOption[];
  attendants: SwapOption[];
}

export interface OverrideRow {
  id: string;
  routeId: string;
  routeName: string;
  kind: RunKind;
  runDate: string;
  vehicle: string | null;
  driver: string | null;
  attendant: string | null;
  reason: string | null;
}

export interface RosterRow {
  studentId: string;
  studentName: string;
  admissionNo: string | null;
  classLabel: string | null;
  guardianPhone: string | null;
  stopId: string;
  stopName: string;
  stopSeq: number;
  /** `HH:MM`, or null when the stop has no time for this run. */
  stopTime: string | null;
  status: RunMark | null;
  markedAt: string | null;
  markedMethod: string | null;
}

export function isRunKind(value: unknown): value is RunKind {
  return value === 'pickup' || value === 'drop';
}

const s = (value: unknown) => (value == null ? null : String(value));
const n = (value: unknown) => (typeof value === 'number' ? value : Number(value ?? 0) || 0);
const hhmm = (value: unknown) => (value ? String(value).slice(0, 5) : null);

/**
 * True when the database has not had 0663 yet. The page then says so instead
 * of showing an empty register that reads as "no buses".
 */
export function isMissingRegister(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === 'PGRST202' ||
    error.code === '42883' ||
    /transport_my_runs|transport_run_roster|could not find the function/i.test(error.message ?? '')
  );
}

export async function loadRuns(
  supabase: SupabaseClient,
  date: string,
  sessionId: string | null,
): Promise<{ runs: RunSummary[]; error: { code?: string; message: string } | null }> {
  const { data, error } = await supabase.rpc('transport_my_runs', {
    p_date: date,
    p_session: sessionId,
  });
  if (error) return { runs: [], error };

  const runs = ((data ?? []) as Record<string, unknown>[]).map((row): RunSummary => ({
    routeId: String(row.route_id),
    routeName: String(row.route_name ?? ''),
    routeCode: s(row.route_code),
    kind: (row.kind === 'drop' ? 'drop' : 'pickup') as RunKind,
    vehicleNo: s(row.vehicle_no),
    driverName: s(row.driver_name),
    driverPhone: s(row.driver_phone),
    attendantName: s(row.attendant_name),
    attendantPhone: s(row.attendant_phone),
    riders: n(row.riders),
    present: n(row.present),
    absent: n(row.absent),
    tripId: s(row.trip_id),
    tripStatus: (row.trip_status ?? 'not_started') as TripStatus,
    startedAt: s(row.started_at),
    completedAt: s(row.completed_at),
    canMark: row.can_mark === true,
    vehicleId: s(row.vehicle_id),
    driverId: s(row.driver_id),
    attendantId: s(row.attendant_id),
    vehicleChanged: row.vehicle_changed === true,
    driverChanged: row.driver_changed === true,
    attendantChanged: row.attendant_changed === true,
    usualVehicleNo: s(row.usual_vehicle_no),
    usualDriverName: s(row.usual_driver_name),
    usualAttendantName: s(row.usual_attendant_name),
    overrideId: s(row.override_id),
    overrideReason: s(row.override_reason),
  }));
  return { runs, error: null };
}

export async function loadRoster(
  supabase: SupabaseClient,
  routeId: string,
  kind: RunKind,
  date: string,
): Promise<{ rows: RosterRow[]; error: { code?: string; message: string } | null }> {
  const { data, error } = await supabase.rpc('transport_run_roster', {
    p_route: routeId,
    p_kind: kind,
    p_date: date,
  });
  if (error) return { rows: [], error };

  const rows = ((data ?? []) as Record<string, unknown>[]).map((row): RosterRow => ({
    studentId: String(row.student_id),
    studentName: String(row.student_name ?? ''),
    admissionNo: s(row.admission_no),
    classLabel: s(row.class_label),
    guardianPhone: s(row.guardian_phone),
    stopId: String(row.stop_id),
    stopName: String(row.stop_name ?? ''),
    stopSeq: n(row.stop_seq),
    stopTime: hhmm(row.stop_time),
    status: row.status === 'present' || row.status === 'absent' ? row.status : null,
    markedAt: s(row.marked_at),
    markedMethod: s(row.marked_method),
  }));
  return { rows, error: null };
}

/** Riders grouped by stop, in the order the bus reaches them. */
export function byStop(rows: RosterRow[]) {
  const groups = new Map<string, { stopId: string; stopName: string; stopTime: string | null; rows: RosterRow[] }>();
  for (const row of rows) {
    let group = groups.get(row.stopId);
    if (!group) {
      group = { stopId: row.stopId, stopName: row.stopName, stopTime: row.stopTime, rows: [] };
      groups.set(row.stopId, group);
    }
    group.rows.push(row);
  }
  return [...groups.values()];
}

const personName = (staff: unknown) => {
  const row = (Array.isArray(staff) ? staff[0] : staff) as
    | { first_name?: string | null; last_name?: string | null }
    | null
    | undefined;
  return [row?.first_name, row?.last_name].filter(Boolean).join(' ') || 'Unnamed';
};

/** Active buses and crew, for the swap dialog. Plain RLS reads (transport grant). */
export async function loadSwapOptions(supabase: SupabaseClient): Promise<SwapOptions> {
  const [{ data: vehicles }, { data: crew }] = await Promise.all([
    supabase
      .from('transport_vehicles')
      .select('id, registration_no, name')
      .eq('is_active', true)
      .order('registration_no'),
    supabase
      .from('transport_drivers')
      .select('id, is_attendant, staff:staff(first_name, last_name)')
      .eq('is_active', true),
  ]);

  const people = ((crew ?? []) as { id: string; is_attendant: boolean; staff: unknown }[])
    .map((row) => ({ value: row.id, label: personName(row.staff), attendant: row.is_attendant }))
    .sort((a, b) => a.label.localeCompare(b.label));

  return {
    vehicles: ((vehicles ?? []) as { id: string; registration_no: string; name: string | null }[]).map(
      (row) => ({
        value: row.id,
        label: row.name ? `${row.registration_no} · ${row.name}` : row.registration_no,
      }),
    ),
    // Anyone on the crew list may cover either seat; the usual role leads.
    drivers: [
      ...people.filter((p) => !p.attendant),
      ...people.filter((p) => p.attendant).map((p) => ({ ...p, label: `${p.label} (attendant)` })),
    ].map(({ value, label }) => ({ value, label })),
    attendants: [
      ...people.filter((p) => p.attendant),
      ...people.filter((p) => !p.attendant).map((p) => ({ ...p, label: `${p.label} (driver)` })),
    ].map(({ value, label }) => ({ value, label })),
  };
}

/** Day swaps from a day onward, soonest first. */
export async function loadOverrides(
  supabase: SupabaseClient,
  from: string,
): Promise<{ rows: OverrideRow[]; error: string | null }> {
  const { data, error } = await supabase
    .from('transport_run_overrides')
    .select(
      'id, route_id, kind, run_date, reason, route:transport_routes(name), vehicle:transport_vehicles(registration_no), driver:transport_drivers!transport_run_overrides_driver_id_fkey(staff:staff(first_name, last_name)), attendant:transport_drivers!transport_run_overrides_attendant_id_fkey(staff:staff(first_name, last_name))',
    )
    .gte('run_date', from)
    .order('run_date')
    .limit(500);
  if (error) return { rows: [], error: error.message };

  const one = (value: unknown) => (Array.isArray(value) ? value[0] : value) as Record<string, unknown> | null;
  return {
    rows: ((data ?? []) as Record<string, unknown>[]).map((row) => {
      const driver = one(row.driver);
      const attendant = one(row.attendant);
      return {
        id: String(row.id),
        routeId: String(row.route_id),
        routeName: String(one(row.route)?.name ?? 'Route'),
        kind: (row.kind === 'drop' ? 'drop' : 'pickup') as RunKind,
        runDate: String(row.run_date),
        vehicle: s(one(row.vehicle)?.registration_no),
        driver: driver ? personName(driver.staff) : null,
        attendant: attendant ? personName(attendant.staff) : null,
        reason: s(row.reason),
      };
    }),
    error: null,
  };
}
