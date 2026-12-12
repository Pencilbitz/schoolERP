import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { CategoriesManager } from './categories-manager';

export const metadata: Metadata = { title: 'Inventory categories' };

export default async function InventoryCategoriesPage() {
  const session = await requirePage('inventory');
  const supabase = await createClient();

  const { data } = await supabase
    .from('inventory_categories')
    .select('*')
    .order('code');

  return (
    <>
      <PageHeader
        title="Categories"
        description="Group stock by type. For example, group items that get used up, items you keep, school assets and items that spoil."
        breadcrumbs={[
          { label: 'Inventory Store', href: '/inventory' },
          { label: 'Categories' },
        ]}
      />

      <CategoriesManager
        categories={data ?? []}
        canEdit={canEdit(
          { role: session.role, permissions: session.permissions },
          'inventory',
        )}
      />
    </>
  );
}
