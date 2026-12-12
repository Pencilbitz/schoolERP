import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { ItemTransferForm } from '@/features/inventory/item-transfer-form';
import type { ItemTransferInput } from '@/features/inventory/schema';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Edit Item Transfer' };

export default async function EditItemTransferPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePage('inventory', 'edit');
  const { id } = await params;
  const supabase = await createClient();

  const { data: transfer } = await supabase.from('inventory_transfers').select('*').eq('id', id).single();
  if (!transfer) notFound();
  // Editing is a draft-only concept — everything past that point goes through
  // the actions menu's status transitions instead. Land on the detail page,
  // where the menu itself already won't offer Edit for this status.
  if (transfer.status !== 'draft') redirect(`/inventory/item-transfer/${id}`);

  const [{ data: lines }, { data: items }, { data: stores }, { data: stock }] = await Promise.all([
    supabase
      .from('inventory_transfer_items')
      .select('item_id, quantity, unit, batch_number, expiry_date, notes')
      .eq('transfer_id', id),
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

  const initialValues: ItemTransferInput = {
    from_store_id: transfer.from_store_id,
    to_store_id: transfer.to_store_id,
    transfer_date: transfer.transfer_date,
    priority: transfer.priority,
    notes: transfer.notes ?? '',
    items: (lines ?? []).map((line) => ({
      item_id: line.item_id,
      quantity: Number(line.quantity),
      unit: line.unit ?? '',
      batch_number: line.batch_number ?? '',
      expiry_date: line.expiry_date ?? '',
      notes: line.notes ?? '',
    })),
  };

  return (
    <>
      <PageHeader
        title={`Edit ${transfer.transfer_number}`}
        description="Only a draft transfer can be edited."
        breadcrumbs={[
          { label: 'Inventory Store', href: '/inventory' },
          { label: 'Item Transfers', href: '/inventory/item-transfer' },
          { label: transfer.transfer_number, href: `/inventory/item-transfer/${id}` },
          { label: 'Edit' },
        ]}
      />
      <ItemTransferForm
        mode="edit"
        transferId={id}
        initialValues={initialValues}
        items={items ?? []}
        stores={stores ?? []}
        stock={stock ?? []}
      />
    </>
  );
}
