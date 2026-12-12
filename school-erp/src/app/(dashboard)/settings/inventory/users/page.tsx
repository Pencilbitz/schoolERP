import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { InventoryUsersTable } from './components/users-table';

export const metadata: Metadata = { title: 'Inventory Users' };

export default async function InventoryUsersPage() {
  const session = await requirePage('inventory');
  
  const supabase = await createClient();
  const { data } = await supabase
    .from('inventory_users')
    .select('*')
    .order('created_at', { ascending: false });
  
  const users = data ?? [];
  
  const canEditUsers = canEdit({ role: session.role, permissions: session.permissions }, 'inventory');

  return (
    <div className="flex-1 p-6 space-y-6 max-w-[1200px] mx-auto w-full">
      <PageHeader
        title="Inventory Users"
        description="Choose who can use stock tools, manage stores and approve requests."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Inventory', href: '/settings/inventory' },
          { label: 'Users' }
        ]}
      />

      <InventoryUsersTable
        users={users ?? []}
        canEdit={canEditUsers}
      />
    </div>
  );
}
