import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { loadBookFormLookups } from '@/features/library/book-form-data';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { BookForm } from '../../book-form';

export const metadata: Metadata = { title: 'Edit book' };

export default async function EditBookPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requirePage('library');
  const supabase = await createClient();

  const [{ data: book }, { data: bookAuthors }, { data: bookSubjects }, lookups] = await Promise.all([
    supabase.from('library_books').select('*').eq('school_id', session.schoolId).eq('id', id).maybeSingle(),
    supabase.from('library_book_authors').select('*').eq('book_id', id).order('sort_order'),
    supabase.from('library_book_subjects').select('*').eq('book_id', id),
    loadBookFormLookups(session.schoolId),
  ]);

  if (!book) notFound();

  return (
    <>
      <PageHeader
        title={`Edit ${book.title}`}
        breadcrumbs={[
          { label: 'Library', href: '/library/books' },
          { label: 'Books', href: '/library/books' },
          { label: book.title, href: `/library/books/${book.id}` },
          { label: 'Edit' },
        ]}
      />

      <BookForm
        book={book}
        bookAuthors={bookAuthors ?? []}
        bookSubjects={bookSubjects ?? []}
        lookups={lookups}
        schoolId={session.schoolId}
        canEdit={await canEditNow(session, 'library')}
      />
    </>
  );
}
