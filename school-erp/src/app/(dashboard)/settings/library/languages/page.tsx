import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { LanguagesManager } from './languages-manager';

export const metadata: Metadata = { title: 'Languages' };

export default async function LibraryLanguagesPage() {
  const session = await requirePage('library');
  const supabase = await createClient();
  const { data: languages } = await supabase
    .from('library_languages')
    .select('*')
    .eq('school_id', session.schoolId)
    .order('name');

  return (
    <>
      <PageHeader
        title="Languages"
        description="The languages a book can be catalogued in, such as English, Hindi and the other languages your school teaches in."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Languages' }]}
      />

      <LanguagesManager languages={languages ?? []} canEdit={await canEditNow(session, 'library')} />
    </>
  );
}
