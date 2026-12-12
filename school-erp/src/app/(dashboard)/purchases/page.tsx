import type { Metadata } from 'next';
import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { PurchasesWorkspace } from '@/features/purchases/PurchasesWorkspace';

export const metadata: Metadata = { title: 'Purchases' };

export default async function PurchasesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[]>>;
}) {
  await requirePage('inventory');
  
  const supabase = await createClient();
  const queryParams = await searchParams;

  const storeId = typeof queryParams.store_id === 'string' ? queryParams.store_id : 'all';
  const supplierId = typeof queryParams.supplier_id === 'string' ? queryParams.supplier_id : 'all';
  const stage = typeof queryParams.stage === 'string' ? queryParams.stage : 'all';
  const searchQ = typeof queryParams.q === 'string' ? queryParams.q : '';

  // The table is the only thing this page reads. (Store/supplier lookups, six
  // KPI counts and an exact row count used to run here too, and nothing ever
  // used them: eight wasted queries on every visit.)
  let query = supabase
    .from('vw_purchase_workflow')
    .select('*')
    .order('created_at', { ascending: false });
  
  if (storeId !== 'all') {
    query = query.eq('store_id', storeId);
  }

  if (supplierId !== 'all') {
    query = query.eq('supplier_id', supplierId);
  }

  if (stage !== 'all') {
    query = query.eq('workflow_stage', stage);
  }

  if (searchQ) {
    // Basic ilike on order_number. In production, consider full text search across requirement, supplier, etc.
    query = query.ilike('order_number', `%${searchQ}%`);
  }

  const { data: purchases, error } = await query.limit(50);

  if (error && error.code !== '42P01' && error.code !== 'PGRST116') {
    console.error('Failed to load purchases', error.message, error.hint, error.details);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Purchase"
        description="Follow purchases from the first request through delivery, billing and returns."
        breadcrumbs={[{ label: 'Purchasing', href: '/purchases' }, { label: 'Purchase' }]}
      />

      <PurchasesWorkspace 
        data={purchases || []}
      />
    </div>
  );
}
