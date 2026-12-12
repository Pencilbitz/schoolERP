import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { ErrorState } from '@/components/shared/states';
import { requirePage } from '@/lib/auth/session';
import { schoolToday } from '@/lib/school-time';
import { selectAll } from '@/lib/supabase/select-all';
import { createClient } from '@/lib/supabase/server';
import { FuelLogManager, type FuelLog } from './fuel-log-manager';

export const metadata: Metadata = { title: 'Fuel Log' };

export default async function FuelLogPage() {
  const session = await requirePage('transport');
  const supabase = await createClient();

  /*
   * The vehicles (for the entry dropdown and the filters) and the refills.
   * Neither needs the other, so they are read side by side.
   *
   * Both reads are scoped by RLS rather than by a `school_id` filter here —
   * `transport_fuel_logs_select` and `transport_vehicles_select` lead with
   * `school_id = current_school_id()` and AND it with the transport grant
   * (0559). That is the boundary; a filter on this line would only restate it.
   *
   * ── Every refill, paged ────────────────────────────────────────────────────
   * Mileage is measured against the previous fill over a vehicle's WHOLE
   * history, and the "all time" totals add every row. Read in one request this
   * stopped at PostgREST's 1,000 rows without saying so — a fleet of twenty
   * buses filling twice a week passes that inside a year, and from then on the
   * oldest fills vanished and the totals quietly undercounted. Order does not
   * matter here: the manager sorts for itself.
   *
   * ── Only the columns the ledger uses ───────────────────────────────────────
   * Every row is serialised into the page, so each column is paid for once per
   * refill. These are `FuelLog`'s fields; add one there and here together.
   *
   * The failure is read, not swallowed: a school looking at an empty page
   * cannot tell "nothing has been filled up yet" from "the read failed".
   * `selectAll` throws on a failed page, so the catch is real.
   */
  const [{ data: vehicles }, logs] = await Promise.all([
    supabase
      .from('transport_vehicles')
      .select('id, registration_no, name, make_model')
      .eq('is_active', true)
      .order('registration_no'),
    selectAll(
      () =>
        supabase
          .from('transport_fuel_logs')
          .select(
            'id, vehicle_id, fueling_date, bill_no, odometer_reading, fuel_quantity, fuel_cost, refill_station, not_documented, receipt_url, vehicle:transport_vehicles(id, registration_no, name, make_model)',
          ),
      { label: 'transport_fuel_logs/fuel-log' },
    ).then(
      (rows) => ({ rows: rows as unknown as FuelLog[], error: null }),
      (error: unknown) => ({
        rows: [] as FuelLog[],
        error: error instanceof Error ? error.message : 'The refills could not be read.',
      }),
    ),
  ]);

  const fuelLogsList = logs.rows;
  const logsError = logs.error;

  const vehicleOptions = (vehicles ?? []).map((v) => ({
    value: v.id,
    label: `${v.registration_no} (${v.name || v.make_model || 'Bus'})`,
    registration_no: v.registration_no,
    make_model: v.make_model || 'Bus',
  }));

  return (
    <>
      <PageHeader
        title="Fuel Log"
        description="See each fuel refill, litres, cost, distance reading and bill. Mileage uses the distance between refills."
        breadcrumbs={[{ label: 'Transport Yard', href: '/transport' }, { label: 'Fuel Log' }]}
      />

      {logsError ? (
        <ErrorState
          title="The fuel log could not be read"
          description={logsError}
        />
      ) : (
        <FuelLogManager
          logs={fuelLogsList}
          vehicleOptions={vehicleOptions}
          schoolId={session.schoolId}
          today={schoolToday()}
          canEdit={session.role !== 'staff'}
        />
      )}
    </>
  );
}
