import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { RouteDetail, type RouteStop } from '@/features/transport/route-detail';
import { TRANSPORT_DIRECTION_LABELS } from '@/features/transport/schema';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { fullName } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import { inFeeYear } from '@/features/fees/year-scope';
import { inStudentYear, inTransportYear } from '@/features/transport/year-scope';
import { getAcademicYear } from '@/lib/academic-year';

export const metadata: Metadata = { title: 'Route' };

/**
 * One route: its stops in order, and who boards at each.
 *
 * ── Why the rider list is per stop and not per route ──────────────────────
 * The question a transport in-charge asks is "who is waiting at Station Road at
 * 7:20", and the driver asks the same one. A flat list of forty children on a
 * route answers neither. The stop is the unit of the morning, so it is the unit
 * of this screen.
 *
 * ── Why the riders are filtered by year ───────────────────────────────────
 * A `students` row belongs to one academic year and an assignment points at
 * the row, so the open assignments on a stop accumulate every year the school
 * has run. Unfiltered, last year's children stood at the stop under the name
 * "Student" — the name lookup found nothing for them, and the rider count in
 * the header counted them anyway. See `features/transport/year-scope`.
 */
export default async function TransportRoutePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await requirePage('transport');
  const supabase = await createClient();

  const yearId = (await getAcademicYear()).selected?.id ?? null;

  /*
   * By id AND by year — 0551.
   *
   * The id alone would open a route belonging to another year from a stale
   * link, and every figure on the page would then be drawn for the year the
   * shell is on: no riders, an empty stop list, and an "add rider" picker
   * offering this year's children for a bus that does not run for them. A
   * not-found is the honest answer to a link into a year you are not in.
   */
  const { data: route } = await inTransportYear(
    supabase
      .from('transport_routes')
      .select(
        'id, name, code, direction, is_active, vehicle_id, driver_id, total_distance_km, updated_at',
      )
      .eq('id', id),
    yearId,
  ).maybeSingle();

  if (!route) notFound();

  const [{ data: stops }, { data: feeTypes }, { data: load }] = await Promise.all([
    supabase
      .from('transport_stops')
      .select('*')
      .eq('route_id', route.id)
      .order('sequence_no'),
    // The fare slabs: fee heads priced in the ordinary fee structure. Retired
    // heads are left out as well as switched-off ones — a retired head bills
    // nothing, so a route fare pointed at one would charge no family anything.
    inFeeYear(
      supabase.from('fee_types').select('id, name, label').eq('is_active', true).is('archived_at', null),
      yearId,
    ).order('name'),
    supabase.from('vw_transport_route_load').select('*').eq('route_id', route.id).maybeSingle(),
  ]);

  const stopIds = (stops ?? []).map((row) => row.id);

  const { data: riders } = stopIds.length
    ? await supabase
        .from('transport_assignments')
        .select('id, student_id, stop_id, direction, starts_on')
        .in('stop_id', stopIds)
        .is('ends_on', null)
    : { data: [] };

  const studentIds = [...new Set((riders ?? []).map((row) => row.student_id))];
  const riderStudentQuery = inStudentYear(
    supabase
      .from('students')
      .select('id, first_name, last_name, roll_no, class_name')
      .in('id', studentIds),
    yearId,
  );
  const { data: riderStudents } = studentIds.length ? await riderStudentQuery : { data: [] };

  const studentById = new Map((riderStudents ?? []).map((row) => [row.id, row]));
  const yearRiders = (riders ?? []).filter((row) => studentById.has(row.student_id));

  /**
   * Who may be added. Children already riding in BOTH directions are left out,
   * because 0120 refuses a second live assignment and offering the name would
   * be offering an error.
   */
  const { data: allStudents } = await inStudentYear(
    supabase
      .from('students')
      .select('id, first_name, last_name, roll_no, class_name')
      .eq('status', 'active'),
    yearId,
  )
    .order('class_name', { nullsFirst: false })
    .order('roll_no', { nullsFirst: false })
    .order('first_name', { nullsFirst: false })
    .limit(2000);

  const { data: riding } = await supabase
    .from('transport_assignments')
    .select('student_id, direction')
    .is('ends_on', null);

  const ridingBoth = new Set(
    (riding ?? []).filter((row) => row.direction === 'both').map((row) => row.student_id),
  );

  const stopRows: RouteStop[] = (stops ?? []).map((stop) => ({
    id: stop.id,
    name: stop.name,
    landmark: stop.landmark,
    sequenceNo: stop.sequence_no,
    pickupTime: stop.pickup_time,
    dropTime: stop.drop_time,
    feeTypeId: stop.fee_type_id,
    feeTypeName: stop.fee_type_id
      ? ((feeTypes ?? []).find((row) => row.id === stop.fee_type_id)?.label ??
         (feeTypes ?? []).find((row) => row.id === stop.fee_type_id)?.name ??
         null)
      : null,
    isActive: stop.is_active,
    latitude: stop.latitude,
    longitude: stop.longitude,
    riders: yearRiders
      .filter((row) => row.stop_id === stop.id)
      .map((row) => {
        const student = studentById.get(row.student_id);
        return {
          id: row.id,
          studentId: row.student_id,
          name: student ? fullName(student.first_name, student.last_name) : 'Student',
          rollNo: student?.roll_no ?? null,
          className: student?.class_name ?? null,
          direction: row.direction,
          startsOn: row.starts_on,
        };
      })
      .sort((a, b) => (a.rollNo ?? 9999) - (b.rollNo ?? 9999)),
  }));

  return (
    <>
      <PageHeader
        title={route.name}
        description={
          [
            route.code,
            TRANSPORT_DIRECTION_LABELS[route.direction],
            load?.registration_no ?? 'No bus assigned',
            load?.driver_name ?? 'No driver assigned',
            load?.seats_free === null
              ? 'seats not known'
              : `${load?.seats_free} seat${load?.seats_free === 1 ? '' : 's'} free`,
          ]
            .filter(Boolean)
            .join(' · ')
        }
        breadcrumbs={[
          { label: 'Transport Yard', href: '/transport' },
          { label: route.name },
        ]}
      />

      <RouteDetail
        route={route}
        routeLoad={load}
        stops={stopRows}
        feeTypes={(feeTypes ?? []).map((row) => ({
          value: row.id,
          label: row.label ?? row.name,
        }))}
        students={(allStudents ?? [])
          .filter((row) => !ridingBoth.has(row.id))
          .map((row) => ({
            value: row.id,
            label: [
              fullName(row.first_name, row.last_name),
              row.class_name,
              row.roll_no === null ? null : `Roll ${row.roll_no}`,
            ]
              .filter(Boolean)
              .join(' · '),
          }))}
        canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'transport')}
      />
    </>
  );
}

