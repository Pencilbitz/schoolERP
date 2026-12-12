import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { StartSessionForm } from './form';

export const metadata: Metadata = { title: 'Start Stock Verification' };

export default async function NewStockVerificationSessionPage() {
  const session = await requirePage('library', 'edit');
  const supabase = await createClient();

  const [{ data: libraries }, { data: locations }] = await Promise.all([
    supabase.from('libraries').select('id, library_name').eq('school_id', session.schoolId).is('archived_at', null),
    supabase
      .from('library_locations')
      .select('id, library_id, name, code')
      .eq('school_id', session.schoolId)
      .is('archived_at', null)
      .order('name'),
  ]);

  return (
    <>
      <PageHeader
        title="Start Stock Verification"
        description="Choose a library. You can also choose one location to see everything kept there."
        breadcrumbs={[
          { label: 'Library', href: '/library/dashboard' },
          { label: 'Stock Verification', href: '/library/stock-verification' },
          { label: 'Start Session' },
        ]}
      />

      <StartSessionForm libraries={libraries ?? []} locations={locations ?? []} />
    </>
  );
}
