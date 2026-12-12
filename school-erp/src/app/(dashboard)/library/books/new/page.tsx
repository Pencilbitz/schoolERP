import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { loadBookFormLookups } from '@/features/library/book-form-data';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { BookForm } from '../book-form';

export const metadata: Metadata = { title: 'Add book' };

export default async function NewBookPage() {
  const session = await requirePage('library');
  const lookups = await loadBookFormLookups(session.schoolId);

  return (
    <>
      <PageHeader
        title="Add book"
        breadcrumbs={[
          { label: 'Library', href: '/library/books' },
          { label: 'Books', href: '/library/books' },
          { label: 'Add book' },
        ]}
      />

      <BookForm
        book={null}
        bookAuthors={[]}
        bookSubjects={[]}
        lookups={lookups}
        schoolId={session.schoolId}
        canEdit={await canEditNow(session, 'library')}
      />
    </>
  );
}
