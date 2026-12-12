import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { LibraryForm } from '../library-form';

export const metadata: Metadata = { title: 'Add library' };

export default async function NewLibraryPage() {
  const session = await requirePage('library');
  const supabase = await createClient();

  const { data: staff } = await supabase
    .from('staff')
    .select('id, first_name, last_name')
    .eq('school_id', session.schoolId)
    .eq('status', 'active')
    .order('first_name');

  return (
    <>
      <PageHeader
        title="Add library"
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Libraries', href: '/settings/library/libraries' },
          { label: 'Add library' },
        ]}
      />

      <LibraryForm library={null} staff={staff ?? []} canEdit={await canEditNow(session, 'library')} />
    </>
  );
}
