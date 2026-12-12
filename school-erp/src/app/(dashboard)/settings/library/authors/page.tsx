import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { AuthorsManager } from './authors-manager';

export const metadata: Metadata = { title: 'Authors' };

export default async function LibraryAuthorsPage() {
  const session = await requirePage('library');
  const supabase = await createClient();
  const { data: authors } = await supabase
    .from('library_authors')
    .select('*')
    .eq('school_id', session.schoolId)
    .order('name');

  return (
    <>
      <PageHeader
        title="Authors"
        description="Author names, biography and nationality. A book may credit more than one author."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Authors' }]}
      />

      <AuthorsManager authors={authors ?? []} canEdit={await canEditNow(session, 'library')} />
    </>
  );
}
