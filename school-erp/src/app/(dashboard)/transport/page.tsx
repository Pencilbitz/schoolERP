import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { fullName } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import { getAcademicYear } from '@/lib/academic-year';
import { inTransportYear } from '@/features/transport/year-scope';
import { tripsRun, type CrewSet, type RouteCrewState } from '@/features/transport/route-crew';
import { selectAllIn } from '@/lib/supabase/select-all';
import { RoutesManager } from './routes-manager';

export const metadata: Metadata = { title: 'Transport Yard' };

/**
 * The routes, read from `vw_transport_route_load` rather than assembled here.
 *
 * The view already joins the bus, the driver and the two counts, and it is
 * `security_invoker`, so the caller's own permissions decide what comes back.
 * Rebuilding that in the page would be a second implementation of the same
 * arithmetic for the reports to disagree with.
 *
 * Narrowed to the academic year the shell is on — 0551. A route is run for one
 * year, and a school preparing next year sees an empty yard here until it
 * builds one or copies last year's across; that is what `CopyRoutesDialog` in
 * `routes-manager` is for.
 *
 * The bus and crew on each card are read from the route's TRIPS as well as
 * the route row, because the trips are what the day runs on and the two can
 * differ — see `features/transport/route-crew`. A card can assign one crew to
 * both trips from here (`assignRouteCrew`).
 */
export default async function TransportPage() {
  const session = await requirePage('transport');
  const supabase = await createClient();
  const year = await getAcademicYear();

  const yearId = year.selected?.id ?? null;

  /*
   * The vehicles and drivers are read whole, retired ones included: the
   * dropdowns offer only the active ones, but a trip can still have a bus that
   * has since been retired on it, and the card has to be able to name it.
   */
  const [
    { data: routes },
    { data: routeCrew },
    { data: vehicles },
    { data: drivers },
    { data: services },
  ] = await Promise.all([
    inTransportYear(supabase.from('vw_transport_route_load').select('*'), yearId).order(
      'route_name',
    ),
    // The view carries the bus but not the driver's or attendant's id.
    inTransportYear(
      supabase.from('transport_routes').select('id, vehicle_id, driver_id, attendant_id'),
      yearId,
    ),
    supabase
      .from('transport_vehicles')
      .select('id, registration_no, name, capacity, is_active')
      .order('registration_no'),
    supabase.from('transport_drivers').select('id, staff_id, is_attendant, is_active'),
    inTransportYear(supabase.from('transport_services').select('id, route_id, shift'), yearId),
  ]);

  const serviceIds = (services ?? []).map((row) => row.id);
  const staffIds = [...new Set((drivers ?? []).map((row) => row.staff_id))];

  const [{ data: staff }, standing] = await Promise.all([
    staffIds.length
      ? supabase.from('staff').select('id, first_name, last_name').in('id', staffIds)
      : Promise.resolve({ data: [] as { id: string; first_name: string; last_name: string | null }[] }),
    // The crew each trip runs with today — the row with no end date, as the
    // trips screen reads it.
    selectAllIn<{
      service_id: string;
      vehicle_id: string | null;
      driver_id: string | null;
      attendant_id: string | null;
      effective_from: string;
    }>(
      serviceIds,
      (chunk) =>
        supabase
          .from('transport_service_assignments')
          .select('service_id, vehicle_id, driver_id, attendant_id, effective_from')
          .in('service_id', chunk)
          .is('effective_to', null),
      { label: 'transport_service_assignments/yard' },
    ),
  ]);

  const staffName = new Map(
    (staff ?? []).map((row) => [row.id, fullName(row.first_name, row.last_name)]),
  );
  const driverName = (staffId: string) =>
    staffName.get(staffId) ?? 'Staff record removed';

  /* ---- each route's crew, by trip and on the route row ----------------- */
  const latestByService = new Map<string, CrewSet>();
  for (const row of [...standing].sort((a, b) => b.effective_from.localeCompare(a.effective_from))) {
    if (latestByService.has(row.service_id)) continue;
    latestByService.set(row.service_id, {
      vehicleId: row.vehicle_id,
      driverId: row.driver_id,
      attendantId: row.attendant_id,
    });
  }

  const routeRow = new Map((routeCrew ?? []).map((row) => [row.id, row]));

  const crew: Record<string, RouteCrewState> = {};
  for (const route of routes ?? []) {
    const own = routeRow.get(route.route_id);
    const tripCrew = (shift: 'morning' | 'afternoon') => {
      const service = (services ?? []).find(
        (row) => row.route_id === route.route_id && row.shift === shift,
      );
      return service ? (latestByService.get(service.id) ?? null) : null;
    };
    crew[route.route_id] = {
      runs: tripsRun(route.direction),
      trips: { pickup: tripCrew('morning'), drop: tripCrew('afternoon') },
      route: {
        vehicleId: own?.vehicle_id ?? null,
        driverId: own?.driver_id ?? null,
        attendantId: own?.attendant_id ?? null,
      },
    };
  }

  const activeDrivers = (drivers ?? []).filter((row) => row.is_active);

  return (
    <>
      <PageHeader
        title="Transport Yard"
        description="Routes, the buses that run them, and who rides from where."
        breadcrumbs={[{ label: 'Transport' }]}
      />

      <RoutesManager
        routes={routes ?? []}
        crew={crew}
        crewNames={{
          vehicles: Object.fromEntries(
            (vehicles ?? []).map((row) => [row.id, row.registration_no || row.name || 'Bus']),
          ),
          people: Object.fromEntries(
            (drivers ?? []).map((row) => [row.id, driverName(row.staff_id)]),
          ),
        }}
        vehicleOptions={(vehicles ?? [])
          .filter((row) => row.is_active)
          .map((row) => ({
            value: row.id,
            label: [
              [row.registration_no, row.name].filter(Boolean).join(' · '),
              row.capacity === null ? 'capacity not recorded' : `${row.capacity} seats`,
            ].join(' — '),
            capacity: row.capacity,
          }))}
        driverOptions={activeDrivers
          .filter((row) => !row.is_attendant)
          .map((row) => ({ value: row.id, label: driverName(row.staff_id) }))}
        attendantOptions={activeDrivers
          .filter((row) => row.is_attendant)
          .map((row) => ({ value: row.id, label: driverName(row.staff_id) }))}
        canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'transport')}
        // Every year but this one: there is nothing to copy from itself.
        copyYears={year.years
          .filter((row) => row.id !== year.selected?.id)
          .map((row) => ({ id: row.id, name: row.name }))}
        currentYearName={year.selected?.name ?? 'this year'}
      />
    </>
  );
}
