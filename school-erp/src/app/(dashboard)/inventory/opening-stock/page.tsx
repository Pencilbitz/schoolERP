import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { OpeningStockTable } from './opening-stock-table';

export const metadata: Metadata = { title: 'Opening stock' };

export default async function OpeningStockPage() {
  const session = await requirePage('inventory');
  const supabase = await createClient();

  const [{ data: mappings }, { data: items }, { data: stores }] = await Promise.all([
    supabase.from('inventory_item_stores').select('*').order('created_at', { ascending: false }),
    supabase.from('inventory_items').select('id, code, name, is_perishable').eq('is_active', true).order('name'),
    supabase.from('inventory_stores').select('id, code, name').eq('is_active', true).order('name'),
  ]);

  return (
    <>
      <PageHeader
        title="Opening Stock"
        description="Set the initial stock quantities and rates for each item at each store."
        breadcrumbs={[
          { label: 'Inventory Store', href: '/inventory' },
          { label: 'Opening Stock' },
        ]}
      />

      <OpeningStockTable
        mappings={mappings ?? []}
        items={items ?? []}
        stores={stores ?? []}
        canEdit={canEdit(
          { role: session.role, permissions: session.permissions },
          'inventory',
        )}
      />
    </>
  );
}
