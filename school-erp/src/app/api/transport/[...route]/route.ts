import { NextRequest, NextResponse } from 'next/server';
import { likeOperand } from '@/lib/db/filter-text';
import { selectAllBuilt, selectAllIn } from '@/lib/supabase/select-all';
import { createClient } from '@/lib/supabase/server';
import { getSession } from '@/lib/auth/session';
import { can } from '@/lib/auth/permissions';
import { loadTransportFeeReport } from '@/features/transport/fee-reports';
import type { TransportFeeReportId } from '@/features/transport/fee-reports-catalog';
import { inTransportYear } from '@/features/transport/year-scope';
import { getAcademicYear } from '@/lib/academic-year';
import { schoolToday, SCHOOL_OFFSET_MS } from '@/lib/school-time';
import {
  routeSchema,
  stopSchema,
  vehicleSchema,
  driverSchema,
  assignmentSchema,
  endAssignmentSchema
} from '@/features/transport/schema';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function rangesOverlap(
  startsOn: string,
  endsOn: string | null,
  periodStart: string | null,
  periodEnd: string | null,
): boolean {
  if (!periodStart || !periodEnd) return true;
  const start = startsOn;
  const end = endsOn ?? '9999-12-31';
  return start <= periodEnd && end >= periodStart;
}

// A report's underlying table/view can be missing if its migration hasn't
// reached this database yet (see scripts/ci/migration-integrity.mjs) — treat
// that as "no data" rather than a 500 so the report page still renders.
function isMissingTableError(error: any): boolean {
  const msg = error?.message || '';
  return (
    error?.code === '42P01' ||
    error?.code === 'PGRST205' ||
    /does not exist|Could not find the table|schema cache/i.test(msg)
  );
}

/* -------------------------------------------------------------------------- */
/* GET Handlers                                                               */
/* -------------------------------------------------------------------------- */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ route: string[] }> }
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!can({ role: session.role, permissions: session.permissions }, 'transport', 'view')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const { route } = await context.params;
  const { searchParams } = new URL(request.url);
  const supabase = await createClient();

  /*
   * ── The roll of the year the shell is on ──────────────────────────────────
   *
   * A `students` row belongs to one academic year, and nothing ends a transport
   * assignment when a year does, so every rider report below otherwise answers
   * with every child who has ever ridden — last year's roll listed beside this
   * year's under its old class, and counted in every total.
   *
   * Loaded at most once per request and only when something asks for it: the
   * fuel, workshop and compliance reports that share this handler have no
   * rider in them and should not pay for the read. Null means no year is
   * selected at all, and then nothing is filtered — the same call the
   * assignment screens make.
   */
  let rollPromise: Promise<Set<string> | null> | null = null;
  const enrolledThisYear = () => {
    rollPromise ??= (async () => {
      const yearId = (await getAcademicYear()).selected?.id ?? null;
      if (!yearId) return null;
      const rows = await selectAllBuilt<{ id: string }>(
        supabase.from('students').select('id').eq('academic_session_id', yearId),
        { orderBy: 'id', label: 'transport/year-roll' },
      );
      return new Set(rows.map((row) => row.id));
    })();
    return rollPromise;
  };

  /** Rows keyed by `student_id`, less the children who belong to another year. */
  const ridersThisYear = async <T extends { student_id?: string | null }>(rows: T[]): Promise<T[]> => {
    const roll = await enrolledThisYear();
    if (!roll) return rows;
    return rows.filter((row) => row.student_id != null && roll.has(row.student_id));
  };

  /**
   * The year this request is answering about — 0551.
   *
   * `vw_transport_route_load` carries `academic_session_id` and counts its
   * riders inside the route's own year, so a route-load read needs narrowing
   * and nothing more; there is no count left for this handler to restate.
   */
  const yearOf = async () => (await getAcademicYear()).selected?.id ?? null;

  try {
    // 1. Routes
    if (route[0] === 'routes') {
      if (route[1]) {
        const { data, error } = await supabase
          .from('transport_routes')
          .select('*, vehicle:transport_vehicles(*), driver:transport_drivers(*), attendant:transport_drivers(*)')
          .eq('id', route[1])
          .maybeSingle();
        if (error) throw error;
        return NextResponse.json({ success: true, data });
      } else {
        const search = searchParams.get('search') || '';
        const activeOnly = searchParams.get('activeOnly') === 'true';
        let query = inTransportYear(
          supabase.from('vw_transport_route_load').select('*'),
          await yearOf(),
        );
        if (search) {
          query = query.ilike('route_name', `%${search}%`);
        }
        if (activeOnly) {
          query = query.eq('is_active', true);
        }
        const { data, error } = await query;
        if (error) throw error;
        return NextResponse.json({ success: true, data });
      }
    }

    // 2. Stops
    if (route[0] === 'stops') {
      if (route[1]) {
        const { data, error } = await supabase
          .from('transport_stops')
          .select('*, fee_type:fee_types(*)')
          .eq('id', route[1])
          .maybeSingle();
        if (error) throw error;
        return NextResponse.json({ success: true, data });
      } else {
        const routeId = searchParams.get('routeId');
        let query = supabase.from('transport_stops').select('*, fee_type:fee_types(*)').order('sequence_no');
        if (routeId) {
          query = query.eq('route_id', routeId);
        }
        const { data, error } = await query;
        if (error) throw error;
        return NextResponse.json({ success: true, data });
      }
    }

    // 3. Services
    if (route[0] === 'services') {
      if (route[1]) {
        const { data: service, error: sErr } = await supabase
          .from('transport_services')
          .select('*, route:transport_routes(*)')
          .eq('id', route[1])
          .maybeSingle();
        if (sErr) throw sErr;
        if (!service) return NextResponse.json({ error: 'Service not found' }, { status: 404 });

        const { data: stops, error: stErr } = await supabase
          .from('transport_service_stops')
          .select('*, stop:transport_stops(*)')
          .eq('service_id', route[1])
          .order('sequence_no');
        if (stErr) throw stErr;

        return NextResponse.json({ success: true, data: { ...service, stops } });
      } else {
        const routeId = searchParams.get('routeId');
        let query = inTransportYear(
          supabase.from('transport_services').select('*, route:transport_routes(*)'),
          await yearOf(),
        );
        if (routeId) {
          query = query.eq('route_id', routeId);
        }
        const { data, error } = await query;
        if (error) throw error;
        return NextResponse.json({ success: true, data });
      }
    }

    // 4. Buses
    if (route[0] === 'buses') {
      if (route[1]) {
        const { data, error } = await supabase
          .from('transport_vehicles')
          .select('*')
          .eq('id', route[1])
          .maybeSingle();
        if (error) throw error;
        return NextResponse.json({ success: true, data });
      } else {
        const search = searchParams.get('search') || '';
        let query = supabase.from('transport_vehicles').select('*');
        if (search) {
          const like = likeOperand(search);
          query = query.or(`registration_no.ilike.${like},name.ilike.${like}`);
        }
        const { data, error } = await query;
        if (error) throw error;
        return NextResponse.json({ success: true, data });
      }
    }

    // 5. Drivers
    if (route[0] === 'drivers') {
      if (route[1]) {
        const { data, error } = await supabase
          .from('transport_drivers')
          .select('*, staff:staff(*)')
          .eq('id', route[1])
          .maybeSingle();
        if (error) throw error;
        return NextResponse.json({ success: true, data });
      } else {
        const query = supabase.from('transport_drivers').select('*, staff:staff(*)');
        const { data, error } = await query;
        if (error) throw error;
        return NextResponse.json({ success: true, data });
      }
    }

    // 6. Service Assignments
    if (route[0] === 'service-assignments') {
      const serviceId = searchParams.get('serviceId');
      let query = supabase.from('transport_service_assignments').select('*, vehicle:transport_vehicles(*), driver:transport_drivers(*), attendant:transport_drivers(*)').order('effective_from', { ascending: false });
      if (serviceId) {
        query = query.eq('service_id', serviceId);
      }
      const { data, error } = await query;
      if (error) throw error;
      return NextResponse.json({ success: true, data });
    }

    // 7. Compliance Documents
    if (route[0] === 'compliance') {
      if (route[1] === 'documents') {
        const ownerType = searchParams.get('ownerType');
        const ownerId = searchParams.get('ownerId');
        let query = supabase.from('transport_compliance_documents').select('*');
        if (ownerType) query = query.eq('owner_type', ownerType as 'vehicle' | 'driver');
        if (ownerId) query = query.eq('owner_id', ownerId);
        const { data, error } = await query;
        if (error) throw error;
        return NextResponse.json({ success: true, data });
      }
      if (route[1] === 'expiry') {
        const days = parseInt(searchParams.get('days') || '30', 10);
        const limitDate = new Date();
        limitDate.setDate(limitDate.getDate() + days);
        const limitStr = limitDate.toISOString().slice(0, 10);

        const { data, error } = await supabase
          .from('transport_compliance_documents')
          .select('*')
          .lte('expiry_date', limitStr)
          .order('expiry_date');
        if (error) throw error;
        return NextResponse.json({ success: true, data });
      }
      if (route[1] === 'dashboard') {
        // Both bounds off the school's clock, as in the POST that files a
        // document. A UTC "today" counts one that expired this morning as still
        // valid, which is the one answer a compliance tile may not give.
        const todayStr = schoolToday();
        const thirtyDaysStr = new Date(Date.now() + SCHOOL_OFFSET_MS + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

        const { data, error } = await supabase.from('transport_compliance_documents').select('status, expiry_date');
        if (error) throw error;

        let valid = 0, expiring = 0, expired = 0;
        for (const doc of data || []) {
          if (doc.expiry_date < todayStr) {
            expired++;
          } else if (doc.expiry_date <= thirtyDaysStr) {
            expiring++;
          } else {
            valid++;
          }
        }
        return NextResponse.json({ success: true, data: { valid, expiring, expired } });
      }
    }

    // 8. Enrollments
    if (route[0] === 'enrollments') {
      if (route[1] === 'history' && route[2]) {
        const { data, error } = await supabase
          .from('transport_assignments')
          .select('*, stop:transport_stops(*, route:transport_routes(*))')
          .eq('student_id', route[2])
          .order('starts_on', { ascending: false });
        if (error) throw error;
        return NextResponse.json({ success: true, data });
      } else {
        const studentId = searchParams.get('studentId');
        let query = supabase.from('transport_assignments').select('*, student:students(*), stop:transport_stops(*, route:transport_routes(*))');
        if (studentId) {
          query = query.eq('student_id', studentId);
        }
        // Paged: with no `studentId` this is every ride the school has ever
        // recorded, and PostgREST stops at a thousand without saying so.
        const data = await selectAllBuilt(query, { orderBy: 'id', label: 'transport/assignments' });
        return NextResponse.json({ success: true, data });
      }
    }

    // 9. Fee Slabs
    if (route[0] === 'fees' && route[1] === 'slabs') {
      const { data, error } = await supabase
        .from('transport_fee_slabs')
        .select('*, fee_type:fee_types(*), route:transport_routes(*), academic_year:academic_sessions(*)')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return NextResponse.json({ success: true, data });
    }

    // 10. Trips
    if (route[0] === 'trips') {
      if (route[1]) {
        const { data, error } = await supabase
          .from('transport_trips')
          .select('*, service:transport_services(*), vehicle:transport_vehicles(*), driver:transport_drivers(*)')
          .eq('id', route[1])
          .maybeSingle();
        if (error) throw error;
        return NextResponse.json({ success: true, data });
      } else {
        const date = searchParams.get('date') || schoolToday();
        const { data, error } = await supabase
          .from('transport_trips')
          .select('*, service:transport_services(*), vehicle:transport_vehicles(*), driver:transport_drivers(*)')
          .eq('trip_date', date);
        if (error) throw error;
        return NextResponse.json({ success: true, data });
      }
    }

    // 11. Attendance
    if (route[0] === 'attendance') {
      const tripId = searchParams.get('tripId');
      const studentId = searchParams.get('studentId');
      let query = supabase.from('transport_attendance').select('*, student:students(*), stop:transport_stops(*)');
      if (tripId) query = query.eq('trip_id', tripId);
      if (studentId) query = query.eq('student_id', studentId);
      const { data, error } = await query;
      if (error) throw error;
      return NextResponse.json({ success: true, data });
    }

    // 12. Missed Pickup Alerts
    if (route[0] === 'alerts') {
      const tripId = searchParams.get('tripId');
      let query = supabase.from('transport_missed_pickup_alerts').select('*, student:students(*), stop:transport_stops(*)');
      if (tripId) query = query.eq('trip_id', tripId);
      const { data, error } = await query;
      if (error) throw error;
      return NextResponse.json({ success: true, data });
    }

    // 13. Reports
    if (route[0] === 'reports') {
      const type = route[1];
      try {
      if (type === 'route-riders') {
        // Every current rider in the school — over a thousand at any school
        // with a few busy routes, and this list IS the answer.
        const data = await selectAllBuilt(
          supabase
            .from('transport_assignments')
            .select('*, student:students(*), stop:transport_stops(*, route:transport_routes(*))')
            .is('ends_on', null),
          { orderBy: 'id', label: 'transport/route-riders' },
        );
        return NextResponse.json({ success: true, data: await ridersThisYear(data ?? []) });
      }
      if (type === 'vehicle-expiry') {
        const thirtyDaysStr = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
        const { data, error } = await supabase
          .from('transport_compliance_documents')
          .select('*, vehicle:transport_vehicles(*)')
          .eq('owner_type', 'vehicle')
          .lte('expiry_date', thirtyDaysStr);
        if (error) throw error;
        return NextResponse.json({ success: true, data });
      }
      if (type === 'driver-expiry') {
        const thirtyDaysStr = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
        const { data, error } = await supabase
          .from('transport_compliance_documents')
          .select('*, driver:transport_drivers(*, staff:staff(*))')
          .eq('owner_type', 'driver')
          .lte('expiry_date', thirtyDaysStr);
        if (error) throw error;
        return NextResponse.json({ success: true, data });
      }
      if (type === 'fee-collection') {
        const { data, error } = await supabase
          .from('transport_fee_slabs')
          .select('*, fee_type:fee_types(*), route:transport_routes(*)');
        if (error) throw error;
        return NextResponse.json({ success: true, data });
      }
      if (type === 'attendance') {
        const tripId = searchParams.get('tripId');
        let query = supabase.from('transport_attendance').select('*, student:students(*), stop:transport_stops(*), trip:transport_trips(*)');
        if (tripId) query = query.eq('trip_id', tripId);
        const { data, error } = await query;
        if (error) throw error;
        return NextResponse.json({ success: true, data });
      }
      if (type === 'missed-pickups') {
        const { data, error } = await supabase
          .from('transport_missed_pickup_alerts')
          .select('*, student:students(*), stop:transport_stops(*), trip:transport_trips(*)');
        if (error) throw error;
        return NextResponse.json({ success: true, data });
      }
      if (type === 'utilization') {
        const { data, error } = await inTransportYear(
          supabase.from('vw_transport_route_load').select('*'),
          await yearOf(),
        );
        if (error) throw error;
        return NextResponse.json({ success: true, data });
      }

      // ── New report endpoints ──────────────────────────────────────────────

      // 1.2 / 1.6 — Vehicle compliance documents (maintenance & vehicle-document report)
      if (type === 'vehicle-documents') {
        const vehicleId = searchParams.get('vehicleId');
        const status    = searchParams.get('status');
        let query = supabase
          .from('transport_compliance_documents')
          .select('*, vehicle:transport_vehicles(id, registration_no, name)')
          .eq('owner_type', 'vehicle')
          .order('expiry_date');
        if (vehicleId) query = query.eq('owner_id', vehicleId);
        if (status && status !== 'all') query = (query as any).eq('status', status);
        const { data, error } = await query;
        if (error) throw error;
        return NextResponse.json({ success: true, data });
      }

      // 1.3 — Transport Service Report
      if (type === 'service-summary') {
        const routeId = searchParams.get('routeId');
        let query = supabase
          .from('transport_services')
          .select(`
            id, name, code, shift, is_active,
            route:transport_routes(id, name, code),
            assignments:transport_service_assignments(
              id, effective_from, effective_to,
              vehicle:transport_vehicles(registration_no, name),
              driver:transport_drivers!driver_id(id, licence_no, staff:staff(first_name, last_name))
            )
          `)
          .order('name');
        if (routeId && routeId !== 'all') query = query.eq('route_id', routeId);
        const { data, error } = await query;
        if (error) throw error;

        // Flatten: one row per service with its latest assignment
        const rows = (data ?? []).map((svc: any) => {
          const latestAssign = (svc.assignments ?? [])
            .sort((a: any, b: any) => (b.effective_from > a.effective_from ? 1 : -1))[0];
          return {
            service_name: svc.name,
            route_name:   svc.route?.name,
            shift:        svc.shift,
            is_active:    svc.is_active,
            vehicle:      latestAssign?.vehicle ?? null,
            driver:       latestAssign?.driver?.staff ?? null,
          };
        });
        return NextResponse.json({ success: true, data: rows });
      }

      // 1.4 — Vehicle Cumulative Average Report (fuel)
      if (type === 'vehicle-cumulative') {
        const vehicleId = searchParams.get('vehicleId');
        const fromDate  = searchParams.get('fromDate');
        const toDate    = searchParams.get('toDate');
        let query = supabase
          .from('transport_fuel_logs')
          .select('vehicle_id, fuel_quantity, fuel_cost, odometer_reading, vehicle:transport_vehicles(registration_no, name)');
        if (vehicleId && vehicleId !== 'all') query = query.eq('vehicle_id', vehicleId);
        if (fromDate) query = (query as any).gte('fueling_date', fromDate);
        if (toDate)   query = (query as any).lte('fueling_date', toDate);
        const { data, error } = await query;
        if (error) throw error;

        // Aggregate by vehicle
        const map: Record<string, { registration_no: string; total_litres: number; total_cost: number; entries: number; min_odo: number | null; max_odo: number | null }> = {};
        for (const row of (data ?? []) as any[]) {
          const key = row.vehicle_id;
          if (!map[key]) {
            map[key] = {
              registration_no: row.vehicle?.registration_no ?? key,
              total_litres: 0,
              total_cost: 0,
              entries: 0,
              min_odo: null,
              max_odo: null,
            };
          }
          map[key].total_litres += Number(row.fuel_quantity ?? 0);
          map[key].total_cost   += Number(row.fuel_cost ?? 0);
          map[key].entries      += 1;
          if (row.odometer_reading != null) {
            const odo = Number(row.odometer_reading);
            if (map[key].min_odo === null || odo < map[key].min_odo) map[key].min_odo = odo;
            if (map[key].max_odo === null || odo > map[key].max_odo) map[key].max_odo = odo;
          }
        }
        const rows = Object.values(map).map((v) => ({
          ...v,
          avg_cost_per_litre: v.total_litres > 0 ? v.total_cost / v.total_litres : 0,
          avg_km_per_litre:
            v.total_litres > 0 && v.min_odo !== null && v.max_odo !== null
              ? (v.max_odo - v.min_odo) / v.total_litres
              : null,
        }));
        return NextResponse.json({ success: true, data: rows });
      }

      // 1.5 — Fuel Log Report
      if (type === 'fuel-logs') {
        const vehicleId = searchParams.get('vehicleId');
        const fromDate  = searchParams.get('fromDate');
        const toDate    = searchParams.get('toDate');
        let query = supabase
          .from('transport_fuel_logs')
          .select('*, vehicle:transport_vehicles(registration_no, name)')
          .order('fueling_date', { ascending: false });
        if (vehicleId && vehicleId !== 'all') query = query.eq('vehicle_id', vehicleId);
        if (fromDate) query = (query as any).gte('fueling_date', fromDate);
        if (toDate)   query = (query as any).lte('fueling_date', toDate);
        const { data, error } = await query;
        if (error) throw error;
        return NextResponse.json({ success: true, data });
      }

      /*
       * 2.1-2.6 — the fee reports.
       *
       * All six come out of `features/transport/fee-reports.ts`, which runs
       * the SAME resolver the fee card and the assign preview run. The two
       * that used to live here read `transport_fee_slabs` — the annual-slab
       * table the pricing screens stopped writing to — so a school with a
       * fully priced grid got an empty structure report and an expected
       * collection of zero against real money on the counter.
       *
       * They answer with the columns as well as the rows: the structure
       * report's columns are the instalments this school actually prices in,
       * which no static column list can know.
       */
      const FEE_REPORTS: Record<string, TransportFeeReportId> = {
        'fee-structure': 'structure',
        'fee-summary': 'route-summary',
        'fee-payable-paid': 'payable-paid',
        'fee-defaulters': 'defaulters',
        'fee-instalments': 'instalment-collection',
        'fee-gaps': 'gaps',
      };

      if (FEE_REPORTS[type]) {
        const report = await loadTransportFeeReport(FEE_REPORTS[type], {
          route: searchParams.get('routeId') ?? undefined,
          stop: searchParams.get('stopId') ?? undefined,
          classId: searchParams.get('classId') ?? undefined,
          status: searchParams.get('status') ?? undefined,
        });
        return NextResponse.json({
          success: true,
          data: report.rows,
          report: {
            columns: report.columns,
            totals: report.totals ?? null,
            summary: report.summary,
            notes: report.notes,
          },
        });
      }

      // 3.8 — Route Occupancy: riders against what the bus holds.
      if (type === 'route-occupancy') {
        const routeId = searchParams.get('routeId');
        let query = inTransportYear(
          supabase
            .from('vw_transport_route_load')
            .select('route_id, route_name, code, registration_no, capacity, riders, stops, seats_free, driver_name, is_active'),
          await yearOf(),
        ).order('route_name');
        if (routeId && routeId !== 'all') query = query.eq('route_id', routeId);
        const { data, error } = await query;
        if (error) throw error;

        const rows = (data ?? []).map((row: any) => ({
          route_name: row.route_name,
          code: row.code,
          registration_no: row.registration_no,
          driver_name: row.driver_name || null,
          stops: row.stops,
          capacity: row.capacity,
          riders: row.riders,
          seats_free: row.seats_free,
          // Null capacity is "unknown", not "full" — the view is careful about
          // that distinction and the percentage must not undo it.
          occupancy: row.capacity ? Math.round((row.riders / row.capacity) * 100) : null,
        }));
        return NextResponse.json({ success: true, data: rows });
      }

      // 3.1 — Stop Wise Transport Passenger Report
      if (type === 'stop-passengers') {
        const routeId = searchParams.get('routeId');
        const stopId  = searchParams.get('stopId');

        let stopQuery = supabase
          .from('transport_stops')
          .select('id, name, sequence_no, route:transport_routes(id, name)')
          .order('sequence_no');
        if (routeId && routeId !== 'all') stopQuery = stopQuery.eq('route_id', routeId);
        if (stopId && stopId !== 'all')   stopQuery = stopQuery.eq('id', stopId);
        const { data: stops, error: stopErr } = await stopQuery;
        if (stopErr) throw stopErr;

        const stopIds = (stops ?? []).map((s: any) => s.id);
        /*
         * Every rider on the route's stops, not the first thousand — these rows
         * are folded into per-stop COUNTS below. A route of twenty stops with
         * sixty children each crosses the ceiling, and a truncated read there
         * reports a busy stop as quiet (SCALE-PLAN OI-18).
         *
         * `.in()` is chunked as well as paged: a route's stop list is short, but
         * the helper is the one that gets both right.
         */
        const assignments = await ridersThisYear(
          await selectAllIn<{ stop_id: string; direction: string; student_id: string }>(
            stopIds,
            (chunk) =>
              supabase
                .from('transport_assignments')
                .select('stop_id, direction, student_id')
                .is('ends_on', null)
                .in('stop_id', chunk),
            { label: 'transport/stop-counts' },
          ),
        );

        const countByStop: Record<string, { boarding: number; alighting: number }> = {};
        for (const a of (assignments ?? []) as any[]) {
          if (!countByStop[a.stop_id]) countByStop[a.stop_id] = { boarding: 0, alighting: 0 };
          if (a.direction === 'pickup') countByStop[a.stop_id].boarding++;
          else countByStop[a.stop_id].alighting++;
        }

        const rows = (stops ?? []).map((s: any) => ({
          stop_name:   s.name,
          route_name:  s.route?.name ?? '—',
          sequence_no: s.sequence_no,
          boarding:    countByStop[s.id]?.boarding ?? 0,
          alighting:   countByStop[s.id]?.alighting ?? 0,
          total:       (countByStop[s.id]?.boarding ?? 0) + (countByStop[s.id]?.alighting ?? 0),
        }));
        return NextResponse.json({ success: true, data: rows });
      }

      // 3.2 — Transport Route Wise Attendance Report
      if (type === 'route-attendance') {
        const routeId  = searchParams.get('routeId');
        const fromDate = searchParams.get('fromDate');
        const toDate   = searchParams.get('toDate');

        let tripQuery = supabase
          .from('transport_trips')
          .select('id, trip_date, service:transport_services(route_id, route:transport_routes(name, code))');
        if (fromDate) tripQuery = (tripQuery as any).gte('trip_date', fromDate);
        if (toDate)   tripQuery = (tripQuery as any).lte('trip_date', toDate);
        const { data: trips, error: tripErr } = await tripQuery;
        if (tripErr) throw tripErr;

        let tripIds = (trips ?? []).map((t: any) => t.id);
        if (routeId && routeId !== 'all') {
          tripIds = (trips ?? [])
            .filter((t: any) => t.service?.route_id === routeId)
            .map((t: any) => t.id);
        }
        if (tripIds.length === 0) return NextResponse.json({ success: true, data: [] });

        const tripMap: Record<string, any> = {};
        for (const t of trips ?? []) tripMap[(t as any).id] = t;

        const { data: attendance, error: attErr } = await supabase
          .from('transport_attendance')
          .select('*, student:students(first_name, last_name, class_name, section), stop:transport_stops(name)')
          .in('trip_id', tripIds)
          .order('scanned_at');
        if (attErr) throw attErr;

        const rows = (attendance ?? []).map((a: any) => ({
          student_name: `${a.student?.first_name ?? ''} ${a.student?.last_name ?? ''}`.trim(),
          route_name:   tripMap[a.trip_id]?.service?.route?.name ?? '—',
          stop_name:    a.stop?.name ?? '—',
          direction:    a.direction,
          event_type:   a.event_type,
          scanned_at:   a.scanned_at,
        }));
        return NextResponse.json({ success: true, data: rows });
      }

      // 3.3 — Vehicle Stop-Wise Report
      if (type === 'vehicle-stops') {
        const vehicleId = searchParams.get('vehicleId');

        let assignQuery = supabase
          .from('transport_service_assignments')
          .select('service_id, vehicle:transport_vehicles(registration_no, name)')
          .is('effective_to', null);
        if (vehicleId && vehicleId !== 'all') assignQuery = assignQuery.eq('vehicle_id', vehicleId);
        const { data: assignments, error: aErr } = await assignQuery;
        if (aErr) throw aErr;

        const serviceIds = [...new Set((assignments ?? []).map((a: any) => a.service_id).filter(Boolean))];
        if (serviceIds.length === 0) return NextResponse.json({ success: true, data: [] });

        const { data: services, error: svcErr } = await supabase
          .from('transport_services')
          .select('id, name, route:transport_routes(name)')
          .in('id', serviceIds);
        if (svcErr) throw svcErr;
        const serviceMap: Record<string, any> = {};
        for (const s of (services ?? []) as any[]) serviceMap[s.id] = s;

        const { data: svcStops, error: ssErr } = await supabase
          .from('transport_service_stops')
          .select('service_id, sequence_no, stop:transport_stops(name)')
          .in('service_id', serviceIds)
          .order('sequence_no');
        if (ssErr) throw ssErr;

        const rows: any[] = [];
        for (const a of assignments ?? [] as any[]) {
          const svc = serviceMap[a.service_id];
          const stops = (svcStops ?? []).filter((ss: any) => ss.service_id === a.service_id);
          for (const ss of stops) {
            rows.push({
              vehicle_reg:  (a as any).vehicle?.registration_no ?? '—',
              service_name: svc?.name ?? '—',
              route_name:   svc?.route?.name ?? '—',
              stop_name:    (ss as any).stop?.name ?? '—',
              sequence_no:  ss.sequence_no,
            });
          }
        }
        return NextResponse.json({ success: true, data: rows });
      }

      // 3.4 — Student/Staff Transport Report
      if (type === 'student-transport') {
        const routeId = searchParams.get('routeId');
        const stopId  = searchParams.get('stopId');

        let query = supabase
          .from('transport_assignments')
          .select(`
            starts_on, ends_on, direction, student_id,
            student:students(first_name, last_name, class_name, section),
            stop:transport_stops(name, route:transport_routes(name))
          `)
          .is('ends_on', null)
          .order('starts_on', { ascending: false });
        if (stopId && stopId !== 'all') query = query.eq('stop_id', stopId);
        // `all` is the default on this screen, and `all` means every rider.
        const data = await selectAllBuilt(query, { orderBy: 'id', label: 'transport/riders' });

        let rows = (await ridersThisYear(data ?? [])).map((a: any) => ({
          student_name:  `${a.student?.first_name ?? ''} ${a.student?.last_name ?? ''}`.trim(),
          class_section: `${a.student?.class_name ?? ''} ${a.student?.section ?? ''}`.trim(),
          route_name:    a.stop?.route?.name ?? '—',
          stop_name:     a.stop?.name ?? '—',
          direction:     a.direction,
          starts_on:     a.starts_on,
        }));

        if (routeId && routeId !== 'all') {
          // Filter by route via stop's route — the join already gives us route name,
          // but we need route_id. Re-query with stop filter by route.
          const { data: stops } = await supabase
            .from('transport_stops').select('id').eq('route_id', routeId);
          const stopIds = new Set((stops ?? []).map((s: any) => s.id));
          const { data: filtered } = await supabase
            .from('transport_assignments')
            .select(`starts_on, direction, student_id, student:students(first_name, last_name, class_name, section), stop:transport_stops(name, route:transport_routes(name))`)
            .in('stop_id', [...stopIds])
            .is('ends_on', null);
          rows = (await ridersThisYear(filtered ?? [])).map((a: any) => ({
            student_name:  `${a.student?.first_name ?? ''} ${a.student?.last_name ?? ''}`.trim(),
            class_section: `${a.student?.class_name ?? ''} ${a.student?.section ?? ''}`.trim(),
            route_name:    a.stop?.route?.name ?? '—',
            stop_name:     a.stop?.name ?? '—',
            direction:     a.direction,
            starts_on:     a.starts_on,
          }));
        }
        return NextResponse.json({ success: true, data: rows });
      }

      // 3.5 — Routewise Passengers List
      if (type === 'route-passengers') {
        const routeId = searchParams.get('routeId');

        const { data: stops, error: stopErr } = await supabase
          .from('transport_stops')
          .select('id, name, route_id')
          .then(({ data, error }) => {
            if (routeId && routeId !== 'all' && data) {
              return { data: data.filter((s: any) => s.route_id === routeId), error };
            }
            return { data, error };
          });
        if (stopErr) throw stopErr;

        const stopIds = (stops ?? []).map((s: any) => s.id);
        if (stopIds.length === 0) return NextResponse.json({ success: true, data: [] });

        const { data: assignments, error: aErr } = await supabase
          .from('transport_assignments')
          .select(`starts_on, direction, student_id, student:students(first_name, last_name, class_name, section), stop:transport_stops(name, route:transport_routes(name))`)
          .in('stop_id', stopIds)
          .is('ends_on', null)
          .order('starts_on');
        if (aErr) throw aErr;

        const rows = (await ridersThisYear(assignments ?? [])).map((a: any) => ({
          route_name:    a.stop?.route?.name ?? '—',
          student_name:  `${a.student?.first_name ?? ''} ${a.student?.last_name ?? ''}`.trim(),
          class_section: `${a.student?.class_name ?? ''} ${a.student?.section ?? ''}`.trim(),
          stop_name:     a.stop?.name ?? '—',
          direction:     a.direction,
          starts_on:     a.starts_on,
        }));
        return NextResponse.json({ success: true, data: rows });
      }

      // 3.7 — Class Wise & Route Wise Summary
      if (type === 'class-route-summary') {
        const routeId = searchParams.get('routeId');
        /*
         * Paged, and this is the one that mattered most on this route: the rows
         * are folded into passenger COUNTS per class and route below. A
         * truncated read here does not shorten a list — it reports a route as
         * carrying a thousand children when it carries two (SCALE-PLAN OI-18).
         */
        const assignments = await ridersThisYear(
          await selectAllBuilt(
            supabase
              .from('transport_assignments')
              .select(`student_id, stop:transport_stops(route_id, route:transport_routes(name)), student:students(class_name, section)`)
              .is('ends_on', null),
            { orderBy: 'id', label: 'transport/passenger-counts' },
          ),
        );

        const map: Record<string, { class_section: string; route_name: string; passenger_count: number }> = {};
        for (const a of (assignments ?? []) as any[]) {
          if (routeId && routeId !== 'all' && a.stop?.route_id !== routeId) continue;
          const cs  = `${a.student?.class_name ?? '—'} ${a.student?.section ?? ''}`.trim();
          const rn  = a.stop?.route?.name ?? '—';
          const key = `${cs}|||${rn}`;
          if (!map[key]) map[key] = { class_section: cs, route_name: rn, passenger_count: 0 };
          map[key].passenger_count++;
        }
        return NextResponse.json({ success: true, data: Object.values(map) });
      }

      // 4.1 — Availing and Withdrawal Report
      if (type === 'availing-withdrawal') {
        const fromDate = searchParams.get('fromDate');
        const toDate   = searchParams.get('toDate');

        let query = supabase
          .from('transport_assignments')
          .select(`starts_on, ends_on, direction, student_id, student:students(first_name, last_name, class_name, section), stop:transport_stops(name, route:transport_routes(name))`)
          .order('starts_on', { ascending: false });

        if (fromDate) query = (query as any).gte('starts_on', fromDate);
        if (toDate)   query = (query as any).lte('starts_on', toDate);

        // A report over a date range, so the whole range is the point of it.
        const data = await selectAllBuilt(query, { orderBy: 'id', label: 'transport/ride-report' });

        const rows = (await ridersThisYear(data ?? [])).map((a: any) => ({
          student_name:  `${a.student?.first_name ?? ''} ${a.student?.last_name ?? ''}`.trim(),
          class_section: `${a.student?.class_name ?? ''} ${a.student?.section ?? ''}`.trim(),
          route_name:    a.stop?.route?.name ?? '—',
          stop_name:     a.stop?.name ?? '—',
          starts_on:     a.starts_on,
          ends_on:       a.ends_on,
        }));
        return NextResponse.json({ success: true, data: rows });
      }
      } catch (err: any) {
        if (isMissingTableError(err)) {
          return NextResponse.json({ success: true, data: [] });
        }
        throw err;
      }
    }

    return NextResponse.json({ error: 'Endpoint not found' }, { status: 404 });
  } catch (error: any) {
    console.error('[transport api error]', error);
    return NextResponse.json({ error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}

/* -------------------------------------------------------------------------- */
/* POST Handlers                                                              */
/* -------------------------------------------------------------------------- */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ route: string[] }> }
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!can({ role: session.role, permissions: session.permissions }, 'transport', 'edit')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const { route } = await context.params;
  const body = await request.json().catch(() => ({}));
  const supabase = await createClient();

  try {
    // 1. Routes
    if (route[0] === 'routes' && !route[1]) {
      const parsed = routeSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json({ error: 'Invalid payload', issues: parsed.error.format() }, { status: 400 });
      }

      // The year is stamped from the shell, never taken from the payload —
      // 0551, the same rule `createCrudActions` applies on the screens.
      const { data, error } = await (supabase
        .from('transport_routes') as any)
        .insert({
          ...parsed.data,
          school_id: session.schoolId,
          academic_session_id: (await getAcademicYear()).selected?.id ?? null,
        })
        .select('*')
        .single();
      if (error) {
        if (error.code === '23505') {
          return NextResponse.json({ error: 'Route code or name already exists.' }, { status: 400 });
        }
        throw error;
      }
      return NextResponse.json({ success: true, data });
    }

    // 2. Stops
    if (route[0] === 'stops' && !route[1]) {
      const parsed = stopSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json({ error: 'Invalid payload', issues: parsed.error.format() }, { status: 400 });
      }

      const { data, error } = await (supabase
        .from('transport_stops') as any)
        .insert({ ...parsed.data, school_id: session.schoolId })
        .select('*')
        .single();
      if (error) {
        if (error.code === '23505') {
          return NextResponse.json({ error: `Another stop on this route is already number ${parsed.data.sequence_no}.` }, { status: 400 });
        }
        throw error;
      }
      return NextResponse.json({ success: true, data });
    }

    // Stops reorder
    if (route[0] === 'stops' && route[1] === 'reorder') {
      const { stops } = body;
      if (!Array.isArray(stops)) {
        return NextResponse.json({ error: 'stops array is required' }, { status: 400 });
      }

      for (const stop of stops) {
        const { error } = await supabase
          .from('transport_stops')
          .update({ sequence_no: stop.sequence_no })
          .eq('id', stop.id);
        if (error) throw error;
      }

      return NextResponse.json({ success: true, message: 'Stops reordered successfully.' });
    }

    // 3. Services
    if (route[0] === 'services' && !route[1]) {
      const { name, code, route_id, shift, applicable_days, is_active } = body;
      if (!name || !route_id || !shift) {
        return NextResponse.json({ error: 'name, route_id, and shift are required' }, { status: 400 });
      }

      /*
       * The year comes from the ROUTE, not from the shell — 0551.
       *
       * `fk_transport_services_route_year` refuses a service whose year differs
       * from its route's, and a service is a run OF that route. Reading the
       * shell here would turn a post against last year's route into a
       * foreign-key refusal with nothing to explain it.
       */
      const { data: serviceRoute } = await supabase
        .from('transport_routes')
        .select('academic_session_id')
        .eq('id', route_id)
        .maybeSingle();

      const { data, error } = await supabase
        .from('transport_services')
        .insert({
          school_id: session.schoolId,
          academic_session_id: serviceRoute?.academic_session_id ?? null,
          name,
          code: code || null,
          route_id,
          shift,
          applicable_days: applicable_days || ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'],
          is_active: is_active ?? true
        })
        .select('*')
        .single();
      if (error) {
        if (error.code === '23505') {
          return NextResponse.json({ error: 'Service code or name already exists.' }, { status: 400 });
        }
        throw error;
      }
      return NextResponse.json({ success: true, data });
    }

    // Assign stops to service
    if (route[0] === 'services' && route[1] && route[2] === 'stops') {
      const serviceId = route[1];
      const { stops } = body;
      if (!Array.isArray(stops)) {
        return NextResponse.json({ error: 'stops array is required' }, { status: 400 });
      }

      const { data: service } = await supabase.from('transport_services').select('route_id').eq('id', serviceId).single();
      if (!service) return NextResponse.json({ error: 'Service not found' }, { status: 404 });

      const stopIds = stops.map(s => s.stop_id);
      const { data: validStops } = await supabase.from('transport_stops').select('id').eq('route_id', service.route_id).in('id', stopIds);
      if ((validStops || []).length !== stopIds.length) {
        return NextResponse.json({ error: 'Some stops do not belong to the route of this service.' }, { status: 400 });
      }

      await supabase.from('transport_service_stops').delete().eq('service_id', serviceId);

      const toInsert = stops.map(s => ({
        school_id: session.schoolId,
        service_id: serviceId,
        stop_id: s.stop_id,
        sequence_no: s.sequence_no,
        pickup_time: s.pickup_time || null,
        drop_time: s.drop_time || null
      }));

      const { data, error } = await supabase.from('transport_service_stops').insert(toInsert).select('*');
      if (error) throw error;

      return NextResponse.json({ success: true, data });
    }

    // 4. Buses
    if (route[0] === 'buses' && !route[1]) {
      const parsed = vehicleSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json({ error: 'Invalid payload', issues: parsed.error.format() }, { status: 400 });
      }

      const { data, error } = await supabase
        .from('transport_vehicles')
        .insert({ ...parsed.data, school_id: session.schoolId })
        .select('*')
        .single();
      if (error) {
        if (error.code === '23505') {
          return NextResponse.json({ error: 'Registration number already exists.' }, { status: 400 });
        }
        throw error;
      }
      return NextResponse.json({ success: true, data });
    }

    // 5. Drivers
    if (route[0] === 'drivers' && !route[1]) {
      const parsed = driverSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json({ error: 'Invalid payload', issues: parsed.error.format() }, { status: 400 });
      }

      const { data, error } = await (supabase
        .from('transport_drivers') as any)
        .insert({ ...parsed.data, school_id: session.schoolId })
        .select('*')
        .single();
      if (error) {
        if (error.code === '23505') {
          return NextResponse.json({ error: 'License number or Staff member already exists.' }, { status: 400 });
        }
        throw error;
      }
      return NextResponse.json({ success: true, data });
    }

    // 6. Service Assignments
    if (route[0] === 'service-assignments' && !route[1]) {
      const { service_id, vehicle_id, driver_id, attendant_id, effective_from, effective_to } = body;
      if (!service_id) {
        return NextResponse.json({ error: 'service_id is required' }, { status: 400 });
      }

      const todayStr = schoolToday();

      if (vehicle_id) {
        const { data: vehicleDocs } = await supabase
          .from('transport_compliance_documents')
          .select('document_type, expiry_date')
          .eq('owner_type', 'vehicle')
          .eq('owner_id', vehicle_id);

        for (const doc of vehicleDocs || []) {
          if (doc.expiry_date < todayStr) {
            return NextResponse.json({
              error: `Cannot assign vehicle. The document "${doc.document_type.toUpperCase()}" is EXPIRED.`
            }, { status: 400 });
          }
        }
      }

      if (driver_id) {
        const { data: driverDocs } = await supabase
          .from('transport_compliance_documents')
          .select('document_type, expiry_date')
          .eq('owner_type', 'driver')
          .eq('owner_id', driver_id);

        for (const doc of driverDocs || []) {
          if (doc.expiry_date < todayStr) {
            return NextResponse.json({
              error: `Cannot assign driver. The document "${doc.document_type.toUpperCase()}" is EXPIRED.`
            }, { status: 400 });
          }
        }
      }

      const { data, error } = await supabase
        .from('transport_service_assignments')
        .insert({
          school_id: session.schoolId,
          service_id,
          vehicle_id: vehicle_id || null,
          driver_id: driver_id || null,
          attendant_id: attendant_id || null,
          effective_from: effective_from || todayStr,
          effective_to: effective_to || null,
          is_substitution: false
        })
        .select('*')
        .single();

      if (error) throw error;
      return NextResponse.json({ success: true, data });
    }

    // Service Assignments Substitute
    if (route[0] === 'service-assignments' && route[1] === 'substitute') {
      const { service_id, vehicle_id, driver_id, attendant_id, effective_from, effective_to, substitution_reason } = body;
      if (!service_id || !effective_from || !effective_to) {
        return NextResponse.json({ error: 'service_id, effective_from, and effective_to are required' }, { status: 400 });
      }

      const { data, error } = await supabase
        .from('transport_service_assignments')
        .insert({
          school_id: session.schoolId,
          service_id,
          vehicle_id: vehicle_id || null,
          driver_id: driver_id || null,
          attendant_id: attendant_id || null,
          effective_from,
          effective_to,
          is_substitution: true,
          substitution_reason: substitution_reason || 'Temporary substitution'
        })
        .select('*')
        .single();
      if (error) throw error;
      return NextResponse.json({ success: true, data });
    }

    // 7. Compliance Documents Upload
    if (route[0] === 'compliance' && route[1] === 'documents' && !route[2]) {
      const { owner_type, owner_id, document_type, document_number, issue_date, expiry_date, file_url, notes } = body;
      if (!owner_type || !owner_id || !document_type || !document_number || !issue_date || !expiry_date || !file_url) {
        return NextResponse.json({ error: 'All fields are required' }, { status: 400 });
      }

      // Both bounds off the school's clock. `todayStr` decides "expired" and
      // the next line decides "expiring soon"; moving only the first would make
      // the window 29 days until half past five in the morning.
      const todayStr = schoolToday();
      const thirtyDaysStr = new Date(Date.now() + SCHOOL_OFFSET_MS + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      let docStatus: 'expired' | 'valid' | 'expiring_soon' = 'valid';
      if (expiry_date < todayStr) docStatus = 'expired';
      else if (expiry_date <= thirtyDaysStr) docStatus = 'expiring_soon';

      const { data: doc, error: docErr } = await supabase
        .from('transport_compliance_documents')
        .upsert({
          school_id: session.schoolId,
          owner_type,
          owner_id,
          document_type,
          document_number,
          issue_date,
          expiry_date,
          status: docStatus
        }, { onConflict: 'school_id,owner_type,owner_id,document_type' })
        .select('*')
        .single();

      if (docErr) throw docErr;

      const { error: verErr } = await supabase
        .from('transport_compliance_document_versions')
        .insert({
          school_id: session.schoolId,
          document_id: doc.id,
          document_number,
          issue_date,
          expiry_date,
          file_url,
          uploaded_by: session.userId,
          notes: notes || 'Initial upload'
        });

      if (verErr) throw verErr;

      return NextResponse.json({ success: true, data: doc });
    }

    // 8. Enrollments
    if (route[0] === 'enrollments' && !route[1]) {
      const parsed = assignmentSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json({ error: 'Invalid payload', issues: parsed.error.format() }, { status: 400 });
      }

      const { student_id, stop_id } = parsed.data;
      
      const { data: student } = await supabase.from('students').select('id').eq('id', student_id).maybeSingle();
      if (!student) return NextResponse.json({ error: 'Student does not exist.' }, { status: 400 });

      const { data: stop } = await supabase.from('transport_stops').select('id, route_id').eq('id', stop_id).maybeSingle();
      if (!stop) return NextResponse.json({ error: 'Stop does not exist.' }, { status: 400 });

      const { data: routeObj } = await supabase.from('transport_routes').select('id').eq('id', stop.route_id).maybeSingle();
      if (!routeObj) return NextResponse.json({ error: 'Stop does not belong to a valid route.' }, { status: 400 });

      const { data, error } = await supabase
        .from('transport_assignments')
        .insert({ ...parsed.data, school_id: session.schoolId, created_by: session.userId })
        .select('*')
        .single();

      if (error) {
        if (error.code === '23505') {
          return NextResponse.json({
            error: 'This child already rides in that direction. End the current assignment before starting another.'
          }, { status: 400 });
        }
        throw error;
      }
      return NextResponse.json({ success: true, data });
    }

    // Enrollments Opt-out
    if (route[0] === 'enrollments' && route[1] === 'opt-out') {
      const parsed = endAssignmentSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json({ error: 'Invalid payload', issues: parsed.error.format() }, { status: 400 });
      }

      const { id, ends_on } = parsed.data;
      const { data, error } = await supabase
        .from('transport_assignments')
        .update({ ends_on })
        .eq('id', id)
        .select('*')
        .single();

      if (error) throw error;
      return NextResponse.json({ success: true, data });
    }

    // 9. Fee Slabs
    if (route[0] === 'fees' && route[1] === 'slabs' && !route[2]) {
      const { fee_type_id, route_id, amount, academic_year_id, effective_from, installment_type } = body;
      if (!fee_type_id || !amount || !academic_year_id || !installment_type) {
        return NextResponse.json({ error: 'fee_type_id, amount, academic_year_id, and installment_type are required' }, { status: 400 });
      }

      const { data, error } = await supabase
        .from('transport_fee_slabs')
        .insert({
          school_id: session.schoolId,
          fee_type_id,
          route_id: route_id || null,
          amount,
          academic_year_id,
          effective_from: effective_from || schoolToday(),
          installment_type
        })
        .select('*')
        .single();

      if (error) {
        if (error.code === '23505') {
          return NextResponse.json({ error: 'Fee slab configuration already exists.' }, { status: 400 });
        }
        throw error;
      }
      return NextResponse.json({ success: true, data });
    }

    // 10. Trips
    if (route[0] === 'trips' && !route[1]) {
      const { service_id, vehicle_id, driver_id, trip_date } = body;
      if (!service_id) return NextResponse.json({ error: 'service_id is required' }, { status: 400 });

      const dateStr = trip_date || schoolToday();

      let finalVehicleId = vehicle_id;
      let finalDriverId = driver_id;
      if (!finalVehicleId || !finalDriverId) {
        const { data: assignment } = await supabase
          .from('transport_service_assignments')
          .select('vehicle_id, driver_id')
          .eq('service_id', service_id)
          .lte('effective_from', dateStr)
          .or(`effective_to.is.null,effective_to.gte.${dateStr}`)
          .order('is_substitution', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (assignment) {
          if (!finalVehicleId) finalVehicleId = assignment.vehicle_id;
          if (!finalDriverId) finalDriverId = assignment.driver_id;
        }
      }

      const { data, error } = await supabase
        .from('transport_trips')
        .insert({
          school_id: session.schoolId,
          service_id,
          vehicle_id: finalVehicleId || null,
          driver_id: finalDriverId || null,
          trip_date: dateStr,
          status: 'scheduled'
        })
        .select('*')
        .single();
      if (error) throw error;
      return NextResponse.json({ success: true, data });
    }

    // 11. Attendance Board
    if (route[0] === 'attendance' && route[1] === 'board') {
      const { trip_id, student_id, stop_id, scan_method } = body;
      if (!trip_id || !student_id || !stop_id) {
        return NextResponse.json({ error: 'trip_id, student_id, and stop_id are required' }, { status: 400 });
      }

      const { data: enrollment } = await supabase
        .from('transport_assignments')
        .select('id, stop_id')
        .eq('student_id', student_id)
        .is('ends_on', null)
        .maybeSingle();

      if (!enrollment) {
        return NextResponse.json({ error: 'Student is not enrolled in transport.' }, { status: 400 });
      }

      const { data, error } = await supabase
        .from('transport_attendance')
        .insert({
          school_id: session.schoolId,
          trip_id,
          student_id,
          stop_id,
          event_type: 'board',
          scan_method: scan_method || 'app',
          scanned_at: new Date().toISOString()
        })
        .select('*')
        .single();

      if (error) {
        if (error.code === '23505') {
          return NextResponse.json({ error: 'Student already boarded.' }, { status: 400 });
        }
        throw error;
      }

      try {
        const { data: studentInfo } = await supabase
          .from('students')
          .select('first_name, last_name, guardian_phone')
          .eq('id', student_id)
          .single();

        if (studentInfo) {
          const studentName = `${studentInfo.first_name} ${studentInfo.last_name}`;
          const msgBody = `${studentName} has boarded the school bus. Time: ${new Date().toLocaleTimeString()}`;
          console.log(`[Notification Alert] SMS to ${studentInfo.guardian_phone}: ${msgBody}`);
        }
      } catch (e) {
        console.error('Failed to send boarding notification', e);
      }

      return NextResponse.json({ success: true, data });
    }

    // Attendance Deboard
    if (route[0] === 'attendance' && route[1] === 'deboard') {
      const { trip_id, student_id, stop_id, scan_method } = body;
      if (!trip_id || !student_id || !stop_id) {
        return NextResponse.json({ error: 'trip_id, student_id, and stop_id are required' }, { status: 400 });
      }

      const { data: boardingRecord } = await supabase
        .from('transport_attendance')
        .select('id')
        .eq('trip_id', trip_id)
        .eq('student_id', student_id)
        .eq('event_type', 'board')
        .maybeSingle();

      if (!boardingRecord) {
        return NextResponse.json({ error: 'Student must board before deboarding.' }, { status: 400 });
      }

      const { data, error } = await supabase
        .from('transport_attendance')
        .insert({
          school_id: session.schoolId,
          trip_id,
          student_id,
          stop_id,
          event_type: 'deboard',
          scan_method: scan_method || 'app',
          scanned_at: new Date().toISOString()
        })
        .select('*')
        .single();

      if (error) {
        if (error.code === '23505') {
          return NextResponse.json({ error: 'Student already deboarded.' }, { status: 400 });
        }
        throw error;
      }

      try {
        const { data: studentInfo } = await supabase
          .from('students')
          .select('first_name, last_name, guardian_phone')
          .eq('id', student_id)
          .single();

        if (studentInfo) {
          const studentName = `${studentInfo.first_name} ${studentInfo.last_name}`;
          const msgBody = `${studentName} has deboarded the school bus. Time: ${new Date().toLocaleTimeString()}`;
          console.log(`[Notification Alert] SMS to ${studentInfo.guardian_phone}: ${msgBody}`);
        }
      } catch (e) {
        console.error('Failed to send deboarding notification', e);
      }

      return NextResponse.json({ success: true, data });
    }

    // 12. Missed Pickup Alerts check
    if (route[0] === 'alerts' && route[1] === 'check') {
      const { trip_id, stop_id } = body;
      if (!trip_id || !stop_id) {
        return NextResponse.json({ error: 'trip_id and stop_id are required' }, { status: 400 });
      }

      const { data: riders } = await supabase
        .from('transport_assignments')
        .select('student_id')
        .eq('stop_id', stop_id)
        .is('ends_on', null);

      if (!riders || riders.length === 0) {
        return NextResponse.json({ success: true, message: 'No students assigned to this stop.', alerts: [] });
      }

      const studentIds = riders.map(r => r.student_id);

      const { data: boarded } = await supabase
        .from('transport_attendance')
        .select('student_id')
        .eq('trip_id', trip_id)
        .eq('event_type', 'board')
        .in('student_id', studentIds);

      const boardedSet = new Set((boarded || []).map(b => b.student_id));
      const missedStudentIds = studentIds.filter(id => !boardedSet.has(id));

      const alerts = [];
      const todayStr = new Date().toISOString();

      for (const studentId of missedStudentIds) {
        const { data: alert } = await supabase
          .from('transport_missed_pickup_alerts')
          .insert({
            school_id: session.schoolId,
            trip_id,
            student_id: studentId,
            stop_id,
            alert_sent_at: todayStr,
            status: 'pending'
          })
          .select('*')
          .maybeSingle();

        if (alert) {
          alerts.push(alert);

          try {
            const { data: studentInfo } = await supabase
              .from('students')
              .select('first_name, last_name, guardian_phone')
              .eq('id', studentId)
              .single();

            if (studentInfo) {
              const studentName = `${studentInfo.first_name} ${studentInfo.last_name}`;
              const msgBody = `Alert: ${studentName} missed the school bus pickup at scheduled stop. Please coordinate immediately.`;
              console.log(`[Notification Alert] Missed Pickup SMS to ${studentInfo.guardian_phone}: ${msgBody}`);
            }
          } catch (e) {
            console.error('Failed to send missed pickup notification', e);
          }
        }
      }

      return NextResponse.json({ success: true, alerts });
    }

    return NextResponse.json({ error: 'Endpoint not found' }, { status: 404 });
  } catch (error: any) {
    console.error('[transport post api error]', error);
    return NextResponse.json({ error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}

/* -------------------------------------------------------------------------- */
/* PUT Handlers                                                               */
/* -------------------------------------------------------------------------- */
export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ route: string[] }> }
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!can({ role: session.role, permissions: session.permissions }, 'transport', 'edit')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const { route } = await context.params;
  const body = await request.json().catch(() => ({}));
  const supabase = await createClient();

  try {
    if (route[0] === 'routes' && route[1]) {
      const parsed = routeSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json({ error: 'Invalid payload', issues: parsed.error.format() }, { status: 400 });
      }

      const { data, error } = await (supabase
        .from('transport_routes') as any)
        .update(parsed.data)
        .eq('id', route[1])
        .select('*')
        .single();

      if (error) throw error;
      return NextResponse.json({ success: true, data });
    }

    if (route[0] === 'stops' && route[1]) {
      const parsed = stopSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json({ error: 'Invalid payload', issues: parsed.error.format() }, { status: 400 });
      }

      const { data, error } = await (supabase
        .from('transport_stops') as any)
        .update(parsed.data)
        .eq('id', route[1])
        .select('*')
        .single();

      if (error) {
        if (error.code === '23505') {
          return NextResponse.json({ error: `Another stop on this route is already number ${parsed.data.sequence_no}.` }, { status: 400 });
        }
        throw error;
      }
      return NextResponse.json({ success: true, data });
    }

    if (route[0] === 'services' && route[1]) {
      const { name, code, route_id, shift, applicable_days, is_active } = body;
      const { data, error } = await supabase
        .from('transport_services')
        .update({
          name,
          code: code || null,
          route_id,
          shift,
          applicable_days,
          is_active
        })
        .eq('id', route[1])
        .select('*')
        .single();

      if (error) throw error;
      return NextResponse.json({ success: true, data });
    }

    if (route[0] === 'buses' && route[1]) {
      const parsed = vehicleSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json({ error: 'Invalid payload', issues: parsed.error.format() }, { status: 400 });
      }

      const { data, error } = await supabase
        .from('transport_vehicles')
        .update(parsed.data)
        .eq('id', route[1])
        .select('*')
        .single();

      if (error) throw error;
      return NextResponse.json({ success: true, data });
    }

    if (route[0] === 'drivers' && route[1]) {
      const parsed = driverSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json({ error: 'Invalid payload', issues: parsed.error.format() }, { status: 400 });
      }

      const { data, error } = await (supabase
        .from('transport_drivers') as any)
        .update(parsed.data)
        .eq('id', route[1])
        .select('*')
        .single();

      if (error) throw error;
      return NextResponse.json({ success: true, data });
    }

    if (route[0] === 'fees' && route[1] === 'slabs' && route[2]) {
      const { fee_type_id, route_id, amount, academic_year_id, effective_from, installment_type } = body;
      const { data, error } = await supabase
        .from('transport_fee_slabs')
        .update({
          fee_type_id,
          route_id: route_id || null,
          amount,
          academic_year_id,
          effective_from,
          installment_type
        })
        .eq('id', route[2])
        .select('*')
        .single();

      if (error) throw error;
      return NextResponse.json({ success: true, data });
    }

    return NextResponse.json({ error: 'Endpoint not found' }, { status: 404 });
  } catch (error: any) {
    console.error('[transport put api error]', error);
    return NextResponse.json({ error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}

/* -------------------------------------------------------------------------- */
/* DELETE Handlers                                                            */
/* -------------------------------------------------------------------------- */
export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ route: string[] }> }
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!can({ role: session.role, permissions: session.permissions }, 'transport', 'edit')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const { route } = await context.params;
  const supabase = await createClient();

  try {
    if (route[0] === 'routes' && route[1]) {
      const { error } = await supabase.from('transport_routes').delete().eq('id', route[1]);
      if (error) throw error;
      return NextResponse.json({ success: true, message: 'Route deleted.' });
    }

    if (route[0] === 'stops' && route[1]) {
      const { count } = await supabase
        .from('transport_assignments')
        .select('id', { count: 'exact', head: true })
        .eq('stop_id', route[1])
        .is('ends_on', null);

      if ((count ?? 0) > 0) {
        return NextResponse.json({
          error: `${count} child${count === 1 ? '' : 'ren'} still ride${count === 1 ? 's' : ''} from this stop. Move them first.`
        }, { status: 400 });
      }

      const { error } = await supabase.from('transport_stops').delete().eq('id', route[1]);
      if (error) throw error;
      return NextResponse.json({ success: true, message: 'Stop deleted.' });
    }

    if (route[0] === 'services' && route[1]) {
      const { error } = await supabase.from('transport_services').delete().eq('id', route[1]);
      if (error) throw error;
      return NextResponse.json({ success: true, message: 'Service deleted.' });
    }

    if (route[0] === 'buses' && route[1]) {
      const { error } = await supabase.from('transport_vehicles').delete().eq('id', route[1]);
      if (error) throw error;
      return NextResponse.json({ success: true, message: 'Bus deleted.' });
    }

    if (route[0] === 'drivers' && route[1]) {
      const { error } = await supabase.from('transport_drivers').delete().eq('id', route[1]);
      if (error) throw error;
      return NextResponse.json({ success: true, message: 'Driver deleted.' });
    }

    return NextResponse.json({ error: 'Endpoint not found' }, { status: 404 });
  } catch (error: any) {
    console.error('[transport delete api error]', error);
    return NextResponse.json({ error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}

/* -------------------------------------------------------------------------- */
/* PATCH Handlers                                                             */
/* -------------------------------------------------------------------------- */
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ route: string[] }> }
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!can({ role: session.role, permissions: session.permissions }, 'transport', 'edit')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const { route } = await context.params;
  const body = await request.json().catch(() => ({}));
  const supabase = await createClient();

  try {
    if (route[0] === 'routes' && route[1] && route[2] === 'status') {
      const { is_active } = body;
      const { data, error } = await supabase
        .from('transport_routes')
        .update({ is_active: Boolean(is_active) })
        .eq('id', route[1])
        .select('*')
        .single();
      if (error) throw error;
      return NextResponse.json({ success: true, data });
    }

    if (route[0] === 'buses' && route[1] && route[2] === 'status') {
      const { is_active } = body;
      const { data, error } = await supabase
        .from('transport_vehicles')
        .update({ is_active: Boolean(is_active) })
        .eq('id', route[1])
        .select('*')
        .single();
      if (error) throw error;
      return NextResponse.json({ success: true, data });
    }

    if (route[0] === 'drivers' && route[1] && route[2] === 'status') {
      const { is_active } = body;
      const { data, error } = await supabase
        .from('transport_drivers')
        .update({ is_active: Boolean(is_active) })
        .eq('id', route[1])
        .select('*')
        .single();
      if (error) throw error;
      return NextResponse.json({ success: true, data });
    }

    if (route[0] === 'trips' && route[1] && route[2] === 'status') {
      const { status } = body;
      if (!['scheduled', 'started', 'completed', 'cancelled'].includes(status)) {
        return NextResponse.json({ error: 'Invalid status' }, { status: 400 });
      }

      const updateData: any = { status };
      if (status === 'started') updateData.start_time = new Date().toISOString();
      if (status === 'completed') updateData.end_time = new Date().toISOString();

      const { data, error } = await supabase
        .from('transport_trips')
        .update(updateData)
        .eq('id', route[1])
        .select('*')
        .single();
      if (error) throw error;
      return NextResponse.json({ success: true, data });
    }

    if (route[0] === 'alerts' && route[1] && route[2] === 'resolve') {
      const { notes } = body;
      const { data, error } = await supabase
        .from('transport_missed_pickup_alerts')
        .update({
          status: 'resolved',
          resolved_at: new Date().toISOString(),
          resolved_by: session.userId,
          notes: notes || 'Resolved'
        })
        .eq('id', route[1])
        .select('*')
        .single();
      if (error) throw error;
      return NextResponse.json({ success: true, data });
    }

    return NextResponse.json({ error: 'Endpoint not found' }, { status: 404 });
  } catch (error: any) {
    console.error('[transport patch api error]', error);
    return NextResponse.json({ error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}
