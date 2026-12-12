import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { canEdit } from '@/lib/auth/permissions';
import { loadVehicle360 } from '@/features/transport/vehicle-360';
import { isVehicle360Tab } from '@/features/transport/vehicle-360-constants';
import { Vehicle360 } from './vehicle-360';
import type { VehicleDocumentRow } from './vehicle-documents-panel';

export const metadata: Metadata = { title: 'Bus 360°' };

/**
 * One bus, all of it — seats, runs and today's trips, fuel, workshop visits,
 * papers and the registration record — as tabs of one page. `?tab=` opens a
 * tab directly, so a link from the fuel log or a reminder can land on the
 * part it is about.
 */
export default async function VehicleDetailsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const session = await requirePage('transport');
  const supabase = await createClient();

  // 1. Fetch vehicle record — cast to any to avoid PostgREST type-inference
  //    issues when the schema cache has not yet seen migration 0184 columns.
  const { data: vehicleRaw, error } = await (supabase as any)
    .from('transport_vehicles')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (error) {
    console.error('[VehicleDetails] Supabase error:', JSON.stringify(error));
    notFound();
  }

  if (!vehicleRaw) {
    notFound();
  }

  // Apply safe defaults for columns that may not exist yet if migration
  // 0184 has not been applied to the remote database.
  const vehicle = {
    model: null,
    category: 'owned' as 'owned' | 'rented',
    is_ac: false,
    gps_enabled: false,
    gps_imei: null,
    speed_limit: null,
    image_url: null,
    ...vehicleRaw,
  };

  // 2. Compliance documents and the rest of the bus's picture, side by side.
  const [{ data: documents }, snapshot] = await Promise.all([
    (supabase as any)
      .from('transport_compliance_documents')
      .select(
        'id, document_type, document_number, issue_date, expiry_date, reminder_days, file_path, file_name, file_size, file_mime, notes',
      )
      .eq('owner_type', 'vehicle')
      .eq('owner_id', id)
      .order('expiry_date', { ascending: true }),
    loadVehicle360(id),
  ]);

  // 3. The photo. `image_url` holds a storage PATH since 0289 — the bucket is
  //    private, so a link is signed here rather than stored. Rows written
  //    before that change hold a full URL; those are passed through untouched.
  let photoUrl: string | null = null;
  if (vehicle.image_url) {
    if (vehicle.image_url.startsWith('http')) {
      photoUrl = vehicle.image_url;
    } else {
      const { data: signed } = await supabase.storage
        .from('transport-docs')
        .createSignedUrl(vehicle.image_url, 3600);
      photoUrl = signed?.signedUrl ?? null;
    }
  }

  const initialTab = isVehicle360Tab(query.tab) ? query.tab : 'overview';

  const description = [vehicle.name, vehicle.make_model, vehicle.model].filter(Boolean).join(' · ');

  return (
    <>
      <PageHeader
        title={`${vehicle.registration_no} — 360°`}
        description={
          `${description ? `${description}. ` : ''}Seats, trips, fuel, service and papers for this bus in one place.`
        }
        breadcrumbs={[
          { label: 'Transport Yard', href: '/transport' },
          { label: 'Vehicle Management', href: '/transport/vehicles' },
          { label: vehicle.registration_no },
        ]}
      />

      <Vehicle360
        vehicle={vehicle}
        snapshot={snapshot}
        documents={(documents ?? []) as VehicleDocumentRow[]}
        photoUrl={photoUrl}
        canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'transport')}
        initialTab={initialTab}
      />
    </>
  );
}
