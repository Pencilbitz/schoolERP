import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { LibraryForm } from '../library-form';

export const metadata: Metadata = { title: 'Edit library' };

export default async function EditLibraryPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await requirePage('library');
  const supabase = await createClient();

  const [{ data: library }, { data: staff }] = await Promise.all([
    supabase.from('libraries').select('*').eq('school_id', session.schoolId).eq('id', id).maybeSingle(),
    supabase
      .from('staff')
      .select('id, first_name, last_name')
      .eq('school_id', session.schoolId)
      .eq('status', 'active')
      .order('first_name'),
  ]);

  if (!library) notFound();

  return (
    <>
      <PageHeader
        title={library.library_name}
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Libraries', href: '/settings/library/libraries' },
          { label: library.library_name },
        ]}
      />

      <LibraryForm library={library} staff={staff ?? []} canEdit={await canEditNow(session, 'library')} />
    </>
  );
}
