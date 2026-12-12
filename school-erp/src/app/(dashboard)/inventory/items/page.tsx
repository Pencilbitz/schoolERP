import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { ItemsManager } from './items-manager';

export const metadata: Metadata = { title: 'Item master' };

export default async function InventoryItemsPage() {
  const session = await requirePage('inventory');
  const supabase = await createClient();

  const [{ data: items }, { data: categories }, { data: subCategories }] = await Promise.all([
    supabase.from('inventory_items').select('*').order('code'),
    supabase.from('inventory_categories').select('id, name').eq('is_active', true).order('name'),
    supabase.from('inventory_sub_categories').select('id, name, category_id').eq('is_active', true).order('name'),
  ]);

  return (
    <>
      <PageHeader
        title="Item Master"
        description="Every stockable, trackable thing the school buys or issues."
        breadcrumbs={[
          { label: 'Inventory Store', href: '/inventory' },
          { label: 'Item Master' },
        ]}
      />

      <ItemsManager
        items={items ?? []}
        categories={categories ?? []}
        subCategories={subCategories ?? []}
        canEdit={canEdit(
          { role: session.role, permissions: session.permissions },
          'inventory',
        )}
      />
    </>
  );
}
