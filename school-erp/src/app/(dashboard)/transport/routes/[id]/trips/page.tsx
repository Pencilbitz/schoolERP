import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { RouteTrips, type RouteTrip, type TripStopRow } from '@/features/transport/route-trips';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { formatDate, fullName } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import { getAcademicYear } from '@/lib/academic-year';
import { inTransportYear } from '@/features/transport/year-scope';

export const metadata: Metadata = { title: 'Trips & timings' };

/**
 * The two runs a route makes, each with its own crew and its own clock.
 *
 * A route is a line on a map; a trip is a bus going down it at a time of day.
 * The morning and the afternoon are routinely a different bus and a different
 * driver, so the crew and the times hang off `transport_services` rather than
 * off the route — and the crew is read as the assignment with no end date,
 * because the ended ones are the answer to "who was driving on the 14th".
 */
export default async function RouteTripsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await requirePage('transport');
  const supabase = await createClient();

  // By id and by year — 0551, same reason as the route detail page: a link into
  // a year you are not in is not found rather than silently re-interpreted.
  const { data: route } = await inTransportYear(
    supabase.from('transport_routes').select('id, name, code').eq('id', id),
    (await getAcademicYear()).selected?.id ?? null,
  ).maybeSingle();

  if (!route) notFound();

  const [{ data: stops }, { data: services }, { data: vehicles }, { data: crew }, { data: staff }] =
    await Promise.all([
      supabase
        .from('transport_stops')
        .select('id, name, sequence_no')
        .eq('route_id', route.id)
        .eq('is_active', true)
        .order('sequence_no'),
      supabase
        .from('transport_services')
        .select('id, name, shift, applicable_days, is_active')
        .eq('route_id', route.id),
      supabase
        .from('transport_vehicles')
        .select('id, registration_no, name, capacity')
        .eq('is_active', true)
        .order('registration_no'),
      supabase.from('transport_drivers').select('id, staff_id, is_attendant').eq('is_active', true),
      supabase.from('staff').select('id, first_name, last_name').eq('status', 'active'),
    ]);

  const serviceIds = (services ?? []).map((row) => row.id);

  const [{ data: serviceStops }, { data: assignments }] = serviceIds.length
    ? await Promise.all([
        supabase
          .from('transport_service_stops')
          .select('service_id, stop_id, sequence_no, pickup_time, drop_time')
          .in('service_id', serviceIds)
          .order('sequence_no'),
        supabase
          .from('transport_service_assignments')
          .select('service_id, vehicle_id, driver_id, attendant_id, effective_from')
          .in('service_id', serviceIds)
          .is('effective_to', null)
          .order('effective_from', { ascending: false }),
      ])
    : [{ data: [] }, { data: [] }];

  const staffName = new Map(
    (staff ?? []).map((row) => [row.id, fullName(row.first_name, row.last_name)]),
  );
  const crewName = new Map(
    (crew ?? []).map((row) => [row.id, staffName.get(row.staff_id) ?? 'Staff record removed']),
  );

  const routeStops = stops ?? [];

  /** The trip as it stands, or the blank one this route has not set up yet. */
  const buildTrip = (kind: 'pickup' | 'drop'): RouteTrip => {
    const shift = kind === 'pickup' ? 'morning' : 'afternoon';
    const service = (services ?? []).find((row) => row.shift === shift) ?? null;

    const timeFor = (stopId: string): string => {
      if (!service) return '';
      const row = (serviceStops ?? []).find(
        (entry) => entry.service_id === service.id && entry.stop_id === stopId,
      );
      const value = kind === 'pickup' ? row?.pickup_time : row?.drop_time;
      return value ? value.slice(0, 5) : '';
    };

    // Ordered by the trip's own sequence where it has one, and by the route's
    // otherwise — a drop run may reverse the order the stops are made in.
    const ordered = service
      ? [...routeStops].sort((a, b) => {
          const seq = (stopId: string) =>
            (serviceStops ?? []).find(
              (entry) => entry.service_id === service.id && entry.stop_id === stopId,
            )?.sequence_no ?? 9999;
          return seq(a.id) - seq(b.id) || a.sequence_no - b.sequence_no;
        })
      : routeStops;

    const tripStops: TripStopRow[] = ordered.map((stop) => ({
      stopId: stop.id,
      name: stop.name,
      sequenceNo: stop.sequence_no,
      time: timeFor(stop.id),
    }));

    const standing = service
      ? ((assignments ?? []).find((row) => row.service_id === service.id) ?? null)
      : null;

    return {
      serviceId: service?.id ?? null,
      kind,
      name: service?.name ?? '',
      applicableDays: service?.applicable_days ?? [],
      isActive: service?.is_active ?? true,
      vehicleId: standing?.vehicle_id ?? null,
      driverId: standing?.driver_id ?? null,
      attendantId: standing?.attendant_id ?? null,
      crewSince: standing ? formatDate(standing.effective_from) : null,
      stops: tripStops,
    };
  };

  const crewOptions = (predicate: (row: { is_attendant: boolean }) => boolean) =>
    (crew ?? []).filter(predicate).map((row) => ({
      value: row.id,
      label: crewName.get(row.id) ?? 'Staff record removed',
    }));

  return (
    <>
      <PageHeader
        title={`${route.name} — trips & timings`}
        description="See the driver and stop times for each trip to school and home."
        breadcrumbs={[
          { label: 'Transport Yard', href: '/transport' },
          { label: route.name, href: `/transport/routes/${route.id}` },
          { label: 'Trips & timings' },
        ]}
      />

      <RouteTrips
        routeId={route.id}
        routeName={route.name}
        trips={[buildTrip('pickup'), buildTrip('drop')]}
        vehicles={(vehicles ?? []).map((row) => ({
          value: row.id,
          label: [
            [row.registration_no, row.name].filter(Boolean).join(' · '),
            row.capacity === null ? 'capacity not recorded' : `${row.capacity} seats`,
          ].join(' — '),
        }))}
        drivers={crewOptions((row) => !row.is_attendant)}
        attendants={crewOptions((row) => row.is_attendant)}
        canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'transport')}
      />
    </>
  );
}
