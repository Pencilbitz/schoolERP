import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { LocationsManager } from './locations-manager';

export const metadata: Metadata = { title: 'Locations' };

export default async function LibraryLocationsPage() {
  const session = await requirePage('library');
  const supabase = await createClient();

  const [{ data: locations }, { data: libraries }] = await Promise.all([
    supabase
      .from('library_locations')
      .select('*')
      .eq('school_id', session.schoolId)
      .order('name'),
    supabase
      .from('libraries')
      .select('*')
      .eq('school_id', session.schoolId)
      .is('archived_at', null)
      .order('library_name'),
  ]);

  return (
    <>
      <PageHeader
        title="Locations"
        description="Where a copy is kept inside one of your libraries: Building, then Floor, Room, Rack, Shelf and Bin."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Locations' }]}
      />

      <LocationsManager
        locations={locations ?? []}
        libraries={libraries ?? []}
        canEdit={await canEditNow(session, 'library')}
      />
    </>
  );
}
