import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { DigitalManager } from './digital-manager';

export const metadata: Metadata = { title: 'Digital Library' };

/**
 * Digital Library (brief §27) — e-books, PDFs, study material, videos and
 * external links, each optionally pinned to a class list and shown to those
 * families through `/parent/library` / `/my/library`.
 */
export default async function LibraryDigitalPage() {
  const session = await requirePage('library');
  const supabase = await createClient();

  const [{ data: resources }, { data: books }, { data: classes }, year] = await Promise.all([
    supabase
      .from('library_digital_resources')
      .select('*')
      .eq('school_id', session.schoolId)
      .order('created_at', { ascending: false }),
    supabase
      .from('library_books')
      .select('id, title')
      .eq('school_id', session.schoolId)
      .is('archived_at', null)
      .order('title'),
    supabase
      .from('classes')
      .select('id, name, academic_session_id')
      .eq('school_id', session.schoolId)
      .order('sort_order'),
    getAcademicYear(),
  ]);

  return (
    <>
      <PageHeader
        title="Digital Library"
        description="Share files and links with families in the whole school or selected classes."
        breadcrumbs={[{ label: 'Library', href: '/library/dashboard' }, { label: 'Digital Library' }]}
      />

      <DigitalManager
        resources={resources ?? []}
        books={books ?? []}
        classes={classes ?? []}
        years={year.years.map((row) => ({ id: row.id, name: row.name }))}
        yearId={year.selected?.id ?? null}
        schoolId={session.schoolId}
        canEdit={await canEditNow(session, 'library')}
      />
    </>
  );
}
