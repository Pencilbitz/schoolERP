import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { ItemStoreMappingManager } from './mapping-manager';

export const metadata: Metadata = { title: 'Item–Store mapping' };

export default async function ItemStoreMappingPage() {
  const session = await requirePage('inventory');
  const supabase = await createClient();

  const [{ data: mappings }, { data: items }, { data: stores }] = await Promise.all([
    supabase.from('inventory_item_stores').select('*').order('created_at', { ascending: false }),
    supabase.from('inventory_items').select('id, code, name').eq('is_active', true).order('name'),
    supabase.from('inventory_stores').select('id, code, name').eq('is_active', true).order('name'),
  ]);

  return (
    <>
      <PageHeader
        title="Item–Store Mapping"
        description="Link items to the stores that keep them. Add each item only once per store."
        breadcrumbs={[
          { label: 'Inventory Store', href: '/inventory' },
          { label: 'Item–Store Mapping' },
        ]}
      />

      <ItemStoreMappingManager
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
