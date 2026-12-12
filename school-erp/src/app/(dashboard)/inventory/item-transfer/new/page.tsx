import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { ItemTransferForm } from '@/features/inventory/item-transfer-form';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Create Item Transfer' };

export default async function NewItemTransferPage() {
  await requirePage('inventory', 'edit');
  const supabase = await createClient();

  const [{ data: items }, { data: stores }, { data: stock }] = await Promise.all([
    supabase
      .from('inventory_items')
      .select('id, code, name, uom, is_perishable')
      .eq('is_active', true)
      .order('name'),
    supabase
      .from('inventory_stores')
      .select('id, code, name, allow_negative_stock')
      .eq('is_active', true)
      .order('name'),
    supabase.from('inventory_current_stock').select('item_id, store_id, quantity'),
  ]);

  return (
    <>
      <PageHeader
        title="Create Item Transfer"
        description="Move stock from one store to another. Nothing moves until this transfer is completed."
        breadcrumbs={[
          { label: 'Inventory Store', href: '/inventory' },
          { label: 'Item Transfers', href: '/inventory/item-transfer' },
          { label: 'Create' },
        ]}
      />
      <ItemTransferForm mode="create" items={items ?? []} stores={stores ?? []} stock={stock ?? []} />
    </>
  );
}
