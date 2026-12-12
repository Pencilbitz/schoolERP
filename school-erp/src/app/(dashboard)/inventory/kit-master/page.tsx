import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { KitsManager } from './kits-manager';

export const metadata: Metadata = { title: 'Kit master' };

export default async function KitMasterPage() {
  const session = await requirePage('inventory');
  const supabase = await createClient();

  const [{ data: kits }, { data: kitItems }, { data: items }] = await Promise.all([
    supabase.from('inventory_kits').select('*').order('code'),
    supabase.from('inventory_kit_items').select('kit_id, item_id, quantity'),
    supabase
      .from('inventory_items')
      .select('id, code, name, uom, purchase_rate')
      .eq('is_active', true)
      .order('name'),
  ]);

  return (
    <>
      <PageHeader
        title="Kit Master"
        description="Group items you give out together, such as an admission or lab kit. Staff can pick and price the items as one kit."
        breadcrumbs={[
          { label: 'Inventory Store', href: '/inventory' },
          { label: 'Kit Master' },
        ]}
      />

      <KitsManager
        kits={kits ?? []}
        kitItems={kitItems ?? []}
        items={items ?? []}
        canEdit={canEdit(
          { role: session.role, permissions: session.permissions },
          'inventory',
        )}
      />
    </>
  );
}
