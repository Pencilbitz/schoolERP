import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { CategoriesManager } from './categories-manager';

export const metadata: Metadata = { title: 'Book categories' };

export default async function LibraryCategoriesPage() {
  const session = await requirePage('library');
  const supabase = await createClient();
  const { data: categories } = await supabase
    .from('library_categories')
    .select('*')
    .eq('school_id', session.schoolId)
    .order('name');

  return (
    <>
      <PageHeader
        title="Book categories"
        description="Academic, Story, Reference, Fiction and Science, along with the subcategories under each."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Book categories' }]}
      />

      <CategoriesManager categories={categories ?? []} canEdit={await canEditNow(session, 'library')} />
    </>
  );
}
