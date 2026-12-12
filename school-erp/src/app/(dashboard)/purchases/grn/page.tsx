import type { Metadata } from 'next';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { GRNWorkspace } from '@/features/purchases/GRNWorkspace';

export const metadata: Metadata = { title: 'Goods Receipt Notes | SchoolRadar' };

/** The statuses 0085 allows on inventory_purchase_grns. */
const GRN_STATUSES = ['draft', 'processed', 'cancelled'] as const;

function isGrnStatus(value: string): value is (typeof GRN_STATUSES)[number] {
  return (GRN_STATUSES as readonly string[]).includes(value);
}

export default async function GRNPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[]>>;
}) {
  const session = await requirePage('inventory');
  const supabase = await createClient();
  const queryParams = await searchParams;

  // 1. Fetch stores
  const { data: stores } = await supabase.from('inventory_stores').select('id, name').eq('school_id', session.schoolId);
  const { data: suppliers } = await supabase
    .from('inventory_suppliers')
    .select('id, name:company_name')
    .eq('school_id', session.schoolId);

  // 2. Query GRNs
  let query = supabase
    .from('inventory_purchase_grns')
    .select('*')
    .eq('school_id', session.schoolId)
    .order('created_at', { ascending: false });

  const storeId = typeof queryParams.store_id === 'string' ? queryParams.store_id : 'all';
  if (storeId !== 'all') {
    query = query.eq('store_id', storeId);
  }

  const supplierId = typeof queryParams.supplier_id === 'string' ? queryParams.supplier_id : 'all';
  if (supplierId !== 'all') {
    query = query.eq('supplier_id', supplierId);
  }

  const status = typeof queryParams.status === 'string' ? queryParams.status : 'all';
  if (isGrnStatus(status)) {
    query = query.eq('status', status);
  }

  const { data: grnRows, error } = await query.limit(50);
  if (error && error.code !== '42P01' && error.code !== 'PGRST116') {
    console.error('Failed to load GRNs', error);
  }

  // No FK metadata is registered for embedded selects in this app's
  // hand-typed Supabase client — resolve related rows separately.
  const storesById = new Map((stores ?? []).map((s) => [s.id, s]));
  const suppliersById = new Map((suppliers ?? []).map((s) => [s.id, s]));
  const poIds = [...new Set((grnRows ?? []).map((g) => g.purchase_order_id))];
  const { data: purchaseOrders } =
    poIds.length > 0
      ? await supabase.from('inventory_purchase_orders').select('id, order_number, total').in('id', poIds)
      : { data: [] as { id: string; order_number: string; total: number | null }[] };
  const poById = new Map((purchaseOrders ?? []).map((p) => [p.id, p]));

  const grns = (grnRows ?? []).map((g) => ({
    ...g,
    store: storesById.get(g.store_id) ?? null,
    supplier: suppliersById.get(g.supplier_id) ?? null,
    purchase_order: poById.get(g.purchase_order_id) ?? null,
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-bold tracking-tight text-slate-900">Goods Receipt Notes</h1>
        <p className="text-muted-foreground">
          Track received goods against purchase orders from suppliers.
        </p>
      </div>

      <GRNWorkspace 
        data={grns || []} 
        stores={stores || []}
        suppliers={suppliers || []}
      />
    </div>
  );
}
