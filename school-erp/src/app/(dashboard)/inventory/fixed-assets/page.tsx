import type { Metadata } from 'next';
import { requirePage } from '@/lib/auth/session';
import FixedAssetsClient from './FixedAssetsClient';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = {
  title: 'Fixed Assets Register',
  description: 'Manage and track fixed assets in the inventory.',
};

export default async function FixedAssetsPage() {
  const session = await requirePage('inventory');
  
  // We can pre-fetch some standard filter data here if we want, or just let client do it.
  // For a fast initial load, let's fetch master data (categories, locations)
  const supabase = await createClient();
  const [
    { data: categories },
    { data: locations }
  ] = await Promise.all([
    supabase.from('asset_categories').select('id, name').order('name'),
    supabase.from('asset_locations').select('id, name').order('name')
  ]);

  return (
    <FixedAssetsClient 
      schoolName={session.school?.name ?? undefined}
      initialCategories={categories || []}
      initialLocations={locations || []}
    />
  );
}
