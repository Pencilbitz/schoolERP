import type { Metadata } from 'next';

import { LocationsManager } from './locations-manager';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { canEdit } from '@/lib/auth/permissions';

export const metadata: Metadata = { title: 'Locations' };

export default async function LocationsPage() {
  const session = await requirePage('inventory');
  const userCanEdit = canEdit({ role: session.role, permissions: session.permissions }, 'inventory');
  const supabase = await createClient();

  const { data: locations = [] } = await supabase
    .from('asset_locations')
    .select('*')
    .eq('school_id', session.schoolId)
    .order('created_at', { ascending: false });

  return <LocationsManager locations={locations || []} canEdit={userCanEdit} />;
}
