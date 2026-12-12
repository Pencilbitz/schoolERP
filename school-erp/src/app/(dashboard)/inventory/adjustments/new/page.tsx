import type { Metadata } from 'next';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { AdjustmentForm, type ItemOption } from '@/components/inventory/AdjustmentForm';
import { PageHeader } from '@/components/shared/page-header';

export const metadata: Metadata = { title: 'Create Adjustment | Inventory' };

export default async function CreateAdjustmentPage() {
  await requirePage('inventory');
  const supabase = await createClient();

  const [{ data: items }, { data: stores }, { data: stock }] = await Promise.all([
    // `.returns` because `database.ts` is hand-written and every table declares
    // `Relationships: []`, so supabase-js cannot type ANY embedded select — it
    // infers `SelectQueryError<"could not find the relation …">` even though
    // PostgREST resolves the embed happily from the real foreign key. The rest
    // of the module reaches for `(supabase as any)` here; that would disable
    // type checking for the whole statement, so state the row shape instead.
    supabase
      .from('inventory_items')
      .select('id, code, name, uom, item_stores:inventory_item_stores(store_id, is_active)')
      .eq('is_active', true)
      .order('name')
      .returns<ItemOption[]>(),
    supabase
      .from('inventory_stores')
      .select('id, code, name, allow_negative_stock')
      .eq('is_active', true)
      .order('name'),
    supabase.from('inventory_current_stock').select('item_id, store_id, quantity'),
  ]);

  return (
    <>
      <PageHeader
        title="Create Inventory Adjustment"
        description="Correct stock quantities for a selected store."
        breadcrumbs={[
          { label: 'Inventory Store', href: '/inventory' },
          { label: 'Adjustments', href: '/inventory/adjustments' },
          { label: 'Create' },
        ]}
      />
      <div className="flex flex-col max-w-5xl gap-6 p-6 mx-auto">
        <AdjustmentForm 
          items={items ?? []} 
          stores={stores ?? []} 
          stock={stock ?? []} 
        />
      </div>
    </>
  );
}
