import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { StoresManager } from './stores-manager';

export const metadata: Metadata = { title: 'Inventory stores' };

export default async function InventoryStoresPage() {
  const session = await requirePage('inventory');
  const supabase = await createClient();

  const [{ data: stores }, { data: staff }] = await Promise.all([
    supabase.from('inventory_stores').select('*').order('code'),
    supabase
      .from('staff')
      .select('id, first_name, last_name')
      .eq('status', 'active')
      .order('first_name'),
  ]);

  return (
    <>
      <PageHeader
        title="Stores"
        description="Set up places to track stock. For example, use Main Store, Kitchen Store or Lab Store."
        breadcrumbs={[
          { label: 'Inventory Store', href: '/inventory' },
          { label: 'Stores' },
        ]}
      />

      <StoresManager
        stores={stores ?? []}
        staff={staff ?? []}
        canEdit={canEdit(
          { role: session.role, permissions: session.permissions },
          'inventory',
        )}
      />
    </>
  );
}
