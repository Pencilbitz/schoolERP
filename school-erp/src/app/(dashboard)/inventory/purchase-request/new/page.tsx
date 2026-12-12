import type { Metadata } from 'next';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { PageHeader } from '@/components/shared/page-header';
import { PurchaseRequestForm } from './form';

export const metadata: Metadata = { title: 'Create Purchase Request | Inventory' };

export default async function CreatePurchaseRequestPage() {
  await requirePage('inventory');
  const supabase = await createClient();

  const [{ data: items }, { data: stores }] = await Promise.all([
    supabase
      .from('inventory_items')
      .select('id, code, name, uom')
      .eq('is_active', true)
      .order('name'),
    supabase
      .from('inventory_stores')
      .select('id, code, name')
      .eq('is_active', true)
      .order('name'),
  ]);

  return (
    <>
      <PageHeader
        title="Create Purchase Request"
        description="Ask a store to buy the items you need."
        breadcrumbs={[
          { label: 'Inventory Store', href: '/inventory' },
          { label: 'Purchase Request', href: '/inventory/purchase-request' },
          { label: 'Create' },
        ]}
      />
      <div className="flex flex-col max-w-5xl gap-6 p-6 mx-auto">
        <PurchaseRequestForm
          items={items ?? []}
          stores={stores ?? []}
        />
      </div>
    </>
  );
}
