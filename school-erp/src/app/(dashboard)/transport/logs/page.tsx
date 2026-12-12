import type { Metadata } from 'next';

import { Badge } from '@/components/ui/badge';
import { PageHeader } from '@/components/shared/page-header';
import { ErrorState } from '@/components/shared/states';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { ServiceLogManager, type ServiceLog, type VehicleOption } from './service-log-manager';

export const metadata: Metadata = { title: 'Service Log' };

export default async function ServiceLogsPage() {
  const session = await requirePage('transport');
  const supabase = await createClient();

  /*
   * Retired buses included on purpose. A workshop bill outlives the vehicle it
   * was raised against, so filtering the list to `is_active` would leave last
   * year's engine rebuild in the table with nothing in the "Vehicle" filter
   * that could select it. The flag rides along instead, and the entry form is
   * the only place that hides them.
   */
  const { data: vehicles } = await supabase
    .from('transport_vehicles')
    .select('id, registration_no, name, make_model, is_active')
    .order('registration_no');

  /*
   * The workshop visits.
   *
   * Scoped by RLS, not by a `school_id` filter here: since 0559
   * `transport_service_logs_select` leads with
   * `school_id = current_school_id()` and AND-s it with the transport grant,
   * the same shape every other table in the yard uses. Until then this table
   * and the fuel log carried a single hand-written policy that asked for the
   * school and nothing else, so any signed-in parent could read — and edit —
   * every workshop invoice straight off PostgREST.
   *
   * The failure is read rather than swallowed. This was a try/catch that could
   * never fire: `supabase.from(…).select()` RESOLVES with `{ data, error }`
   * and does not throw, so `error` went unread and a failed read rendered as a
   * service log with no visits in it — indistinguishable from a fleet that has
   * never been serviced.
   */
  const { data: logRows, error: logsError } = await supabase
    .from('transport_service_logs')
    .select(
      'id, log_no, service_date, vehicle_id, odometer_reading, service_type, cost, service_station, description, document_url, created_at, vehicle:transport_vehicles(id, registration_no, name, make_model)',
    )
    // Two keys, because a day's worth of servicing all carries one date and
    // the order within it would otherwise be whatever the planner felt like.
    .order('service_date', { ascending: false })
    .order('created_at', { ascending: false });

  const serviceLogsList = (logRows ?? []) as unknown as ServiceLog[];

  const vehicleOptions: VehicleOption[] = (vehicles ?? []).map((v) => ({
    value: v.id,
    label: `${v.registration_no}${v.name || v.make_model ? ` (${v.name || v.make_model})` : ''}`,
    make_model: v.make_model || 'Bus',
    registration_no: v.registration_no,
    isActive: v.is_active !== false,
  }));

  return (
    <>
      <PageHeader
        title="Service Log"
        description="See each workshop visit, what work was done, the cost, the distance reading and the bill."
        breadcrumbs={[{ label: 'Transport Yard', href: '/transport' }, { label: 'Service Log' }]}
        badge={
          serviceLogsList.length > 0 ? (
            <Badge variant="secondary">
              {serviceLogsList.length === 1 ? '1 record' : `${serviceLogsList.length} records`}
            </Badge>
          ) : undefined
        }
      />

      {logsError ? (
        <ErrorState
          title="The service log could not be read"
          description={logsError.message}
        />
      ) : (
        <ServiceLogManager
          logs={serviceLogsList}
          vehicleOptions={vehicleOptions}
          schoolId={session.schoolId}
          canEdit={session.role !== 'staff'}
        />
      )}
    </>
  );
}
