import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { SubCategoriesManager } from './sub-categories-manager';

export const metadata: Metadata = { title: 'Inventory sub-categories' };

export default async function InventorySubCategoriesPage() {
  const session = await requirePage('inventory');
  const supabase = await createClient();

  const [{ data: subCategories }, { data: categories }] = await Promise.all([
    supabase.from('inventory_sub_categories').select('*').order('code'),
    supabase.from('inventory_categories').select('id, name').eq('is_active', true).order('name'),
  ]);

  return (
    <>
      <PageHeader
        title="Sub-Categories"
        description="Make smaller groups inside a stock category. Each smaller group belongs to one category."
        breadcrumbs={[
          { label: 'Inventory Store', href: '/inventory' },
          { label: 'Sub-Categories' },
        ]}
      />

      <SubCategoriesManager
        subCategories={subCategories ?? []}
        categories={categories ?? []}
        canEdit={canEdit(
          { role: session.role, permissions: session.permissions },
          'inventory',
        )}
      />
    </>
  );
}
