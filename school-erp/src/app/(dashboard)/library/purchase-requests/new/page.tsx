import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { PurchaseRequestForm } from './form';

export const metadata: Metadata = { title: 'New Purchase Request' };

export default async function NewLibraryPurchaseRequestPage() {
  const session = await requirePage('library', 'edit');
  const supabase = await createClient();

  const [{ data: books }, { data: libraries }] = await Promise.all([
    supabase
      .from('library_books')
      .select('id, title, book_code')
      .eq('school_id', session.schoolId)
      .is('archived_at', null)
      .order('title'),
    supabase
      .from('libraries')
      .select('id, library_name')
      .eq('school_id', session.schoolId)
      .is('archived_at', null)
      .order('library_name'),
  ]);

  return (
    <>
      <PageHeader
        title="New Purchase Request"
        breadcrumbs={[
          { label: 'Library', href: '/library/dashboard' },
          { label: 'Purchase Requests', href: '/library/purchase-requests' },
          { label: 'New' },
        ]}
      />

      <PurchaseRequestForm books={books ?? []} libraries={libraries ?? []} />
    </>
  );
}
