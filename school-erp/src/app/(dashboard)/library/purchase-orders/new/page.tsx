import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { PurchaseOrderForm } from './form';

export const metadata: Metadata = { title: 'New Purchase Order' };

export default async function NewLibraryPurchaseOrderPage() {
  const session = await requirePage('library', 'edit');
  const supabase = await createClient();

  const [{ data: books }, { data: libraries }, { data: suppliers }, { data: requests }, { data: requestItems }] =
    await Promise.all([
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
      supabase
        .from('inventory_suppliers')
        .select('id, company_name')
        .eq('school_id', session.schoolId)
        .eq('status', true)
        .order('company_name'),
      supabase
        .from('library_purchase_requests')
        .select('id, request_no, library_id')
        .eq('school_id', session.schoolId)
        .eq('status', 'approved')
        .order('request_no'),
      supabase.from('library_purchase_request_items').select('request_id, book_id, quantity'),
    ]);

  const requestsWithItems = (requests ?? []).map((request) => ({
    ...request,
    items: (requestItems ?? []).filter((item) => item.request_id === request.id),
  }));

  return (
    <>
      <PageHeader
        title="New Purchase Order"
        breadcrumbs={[
          { label: 'Library', href: '/library/dashboard' },
          { label: 'Purchase Orders', href: '/library/purchase-orders' },
          { label: 'New' },
        ]}
      />

      <PurchaseOrderForm
        books={books ?? []}
        libraries={libraries ?? []}
        suppliers={suppliers ?? []}
        requests={requestsWithItems}
      />
    </>
  );
}
