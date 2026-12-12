import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import PurchaseOrderForm from './purchase-order-form';

export const metadata: Metadata = { title: 'Create Purchase Order' };

export default async function CreatePurchaseOrderPage() {
  await requirePage('inventory', 'edit');
  const supabase = await createClient();

  const [{ data: suppliers }, { data: stores }, { data: items }] = await Promise.all([
    supabase
      .from('inventory_suppliers')
      .select('id, name:company_name, contact_person, phone:phone_no, email:email_id, address:head_office_address')
      .eq('status', true)
      .order('company_name'),
    supabase.from('inventory_stores').select('id, name').eq('is_active', true).order('name'),
    supabase
      .from('inventory_items')
      .select('id, name, code, purchase_rate')
      .eq('is_active', true)
      .order('name'),
  ]);

  const header = (
    <PageHeader
      title="Purchase Order"
      description="Create a direct purchase order for a supplier."
      breadcrumbs={[
        { label: 'Purchasing', href: '/purchases' },
        { label: 'Purchase Orders', href: '/purchases/orders' },
        { label: 'New Purchase Order' },
      ]}
    />
  );

  // A PO needs somewhere to deliver to and something to order; without either,
  // the form would only be a set of empty dropdowns.
  if (!stores?.length || !items?.length) {
    return (
      <div className="space-y-6">
        {header}
        <EmptyState
          title={stores?.length ? 'Add items first' : 'Add a store first'}
          description={
            stores?.length
              ? 'You need an item before you can make a purchase order. Open Inventory → Item Master and add an active item.'
              : 'Choose the store that will get the order. If there are no stores, add one under Inventory → Store Master.'
          }
        />
      </div>
    );
  }

  if (!suppliers?.length) {
    return (
      <div className="space-y-6">
        {header}
        <EmptyState
          title="Add a supplier first"
          description="A purchase order is raised against a supplier. Add one under Purchasing → Suppliers."
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {header}
      <PurchaseOrderForm suppliers={suppliers} stores={stores} items={items} />
    </div>
  );
}
