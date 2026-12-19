import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { classNamesOnce } from '@/lib/class-choices';
import { createClient } from '@/lib/supabase/server';
import { BooksList } from './books-list';

export const metadata: Metadata = { title: 'Books' };

export default async function BooksPage() {
  const session = await requirePage('library');
  const supabase = await createClient();

  const [
    { data: books },
    { data: categories },
    { data: bookTypes },
    { data: languages },
    { data: classes },
    { data: publishers },
    { data: subjects },
  ] = await Promise.all([
    supabase
      .from('vw_library_book_catalogue')
      .select('*')
      .eq('school_id', session.schoolId)
      .is('archived_at', null)
      .order('title'),
    supabase
      .from('library_categories')
      .select('id, name')
      .eq('school_id', session.schoolId)
      .is('archived_at', null)
      .order('name'),
    supabase
      .from('library_book_types')
      .select('id, name')
      .eq('school_id', session.schoolId)
      .is('archived_at', null)
      .order('name'),
    supabase
      .from('library_languages')
      .select('id, name')
      .eq('school_id', session.schoolId)
      .is('archived_at', null)
      .order('name'),
    supabase.from('classes').select('name').eq('school_id', session.schoolId).order('sort_order'),
    supabase
      .from('library_publishers')
      .select('id, name')
      .eq('school_id', session.schoolId)
      .is('archived_at', null)
      .order('name'),
    supabase.from('subjects').select('id, name').eq('school_id', session.schoolId).order('name'),
  ]);

  return (
    <>
      <PageHeader
        title="Books"
        description="The catalogue. Search, filter, and open a title to see its copies and full details."
        breadcrumbs={[{ label: 'Library', href: '/library/books' }, { label: 'Books' }]}
      />

      <BooksList
        books={books ?? []}
        categories={categories ?? []}
        bookTypes={bookTypes ?? []}
        languages={languages ?? []}
        classNames={classNamesOnce(classes ?? [])}
        publishers={publishers ?? []}
        subjects={subjects ?? []}
        canEdit={await canEditNow(session, 'library')}
      />
    </>
  );
}
