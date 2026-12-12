import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { BookTypesManager } from './book-types-manager';

export const metadata: Metadata = { title: 'Book types' };

export default async function LibraryBookTypesPage() {
  const session = await requirePage('library');
  const supabase = await createClient();
  const { data: types } = await supabase
    .from('library_book_types')
    .select('*')
    .eq('school_id', session.schoolId)
    .order('name');

  return (
    <>
      <PageHeader
        title="Book types"
        description="Textbook, Reference, Story, Fiction, Magazine, Journal, Dictionary and the rest."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Book types' }]}
      />

      <BookTypesManager types={types ?? []} canEdit={await canEditNow(session, 'library')} />
    </>
  );
}
