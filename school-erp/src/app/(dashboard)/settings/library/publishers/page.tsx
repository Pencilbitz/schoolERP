import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { PublishersManager } from './publishers-manager';

export const metadata: Metadata = { title: 'Publishers' };

export default async function LibraryPublishersPage() {
  const session = await requirePage('library');
  const supabase = await createClient();
  const { data: publishers } = await supabase
    .from('library_publishers')
    .select('*')
    .eq('school_id', session.schoolId)
    .order('name');

  return (
    <>
      <PageHeader
        title="Publishers"
        description="Publisher contact details. These appear on the book record and in publisher-wise reports."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Publishers' }]}
      />

      <PublishersManager publishers={publishers ?? []} canEdit={await canEditNow(session, 'library')} />
    </>
  );
}
