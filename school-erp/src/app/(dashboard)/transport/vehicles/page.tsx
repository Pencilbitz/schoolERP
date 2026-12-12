import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { getAcademicYear } from '@/lib/academic-year';
import { inTransportYear } from '@/features/transport/year-scope';
import { VehiclesManager, type VehicleDocumentSummary } from './vehicles-manager';

export const metadata: Metadata = { title: 'Vehicles' };

export default async function TransportVehiclesPage() {
  const session = await requirePage('transport');
  const supabase = await createClient();

  const [
    { data: vehicles },
    { data: routes },
    { data: documents },
  ] = await Promise.all([
    supabase.from('transport_vehicles').select('*').order('registration_no'),
    // Which bus runs which route THIS year — 0551. The fleet itself is not
    // year-scoped; the column that says where a bus is deployed is.
    inTransportYear(
      supabase.from('transport_routes').select('id, name, code, vehicle_id').eq('is_active', true),
      (await getAcademicYear()).selected?.id ?? null,
    ),
    // The compliance column. Only the three fields the band is computed from —
    // the list has to answer "is this bus road-legal today" for every row, and
    // pulling whole document records to do it would be a wasted round trip.
    (supabase as any)
      .from('transport_compliance_documents')
      .select('owner_id, expiry_date, reminder_days')
      .eq('owner_type', 'vehicle'),
  ]);

  return (
    <>
      <PageHeader
        title="Vehicle Management"
        description="Add each bus, van or car once. Enter the number of seats. Add its tracking details and road papers. SchoolRadar reminds you before a paper expires."
        breadcrumbs={[{ label: 'Transport Yard', href: '/transport' }, { label: 'Vehicle Management' }]}
      />

      <VehiclesManager
        vehicles={(vehicles ?? []).map(v => ({
          ...v,
          // Match route mapping if assigned
          route_code: routes?.find(r => r.vehicle_id === v.id)?.code || null
        })) as any}
        documents={(documents ?? []) as VehicleDocumentSummary[]}
        canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'transport')}
      />
    </>
  );
}
