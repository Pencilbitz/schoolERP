import type { Metadata } from 'next';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { AdjustmentSummaryCards } from '@/components/inventory/AdjustmentSummaryCards';
import { AdjustmentFilters } from '@/components/inventory/AdjustmentFilters';
import { AdjustmentTable, type AdjustmentTableRow } from '@/components/inventory/AdjustmentTable';
import { Button } from '@/components/ui/button';
import { Plus, Download } from '@/components/icon-set';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Inventory Adjustments' };

export default async function InventoryAdjustmentsPage() {
  await requirePage('inventory');
  const supabase = await createClient();

  const { data: rows, count } = await supabase
    .from('inventory_adjustments')
    .select(
      'id, adjustment_number, store_id, adjustment_type, reason, adjustment_date, status, created_by',
      { count: 'exact' }
    )
    .order('created_at', { ascending: false });

  const adjustments = rows ?? [];
  const storeIds = [...new Set(adjustments.map((a) => a.store_id))];
  const actorIds = [...new Set(adjustments.map((a) => a.created_by).filter(Boolean))] as string[];
  const adjustmentIds = adjustments.map(a => a.id);

  const [
    { data: stores },
    { data: actors },
    { data: items },
  ] = await Promise.all([
    storeIds.length ? supabase.from('inventory_stores').select('id, name').in('id', storeIds) : Promise.resolve({ data: [] }),
    actorIds.length ? supabase.from('profiles').select('id, full_name').in('id', actorIds) : Promise.resolve({ data: [] }),
    adjustmentIds.length ? supabase.from('inventory_adjustment_items').select('adjustment_id, adjustment_quantity').in('adjustment_id', adjustmentIds) : Promise.resolve({ data: [] })
  ]);

  const storeById = new Map((stores ?? []).map((store) => [store.id, store.name]));
  const actorNameById = new Map((actors ?? []).map((row) => [row.id, row.full_name ?? 'Unknown']));
  
  const itemStats = new Map<string, { count: number; qty: number }>();
  for (const item of items ?? []) {
    const current = itemStats.get(item.adjustment_id) ?? { count: 0, qty: 0 };
    current.count += 1;
    current.qty += Number(item.adjustment_quantity);
    itemStats.set(item.adjustment_id, current);
  }

  const mappedAdjustments: AdjustmentTableRow[] = adjustments.map(adj => ({
    id: adj.id,
    adjNo: adj.adjustment_number,
    store: storeById.get(adj.store_id) ?? 'Unknown',
    type: adj.adjustment_type,
    reason: adj.reason,
    itemsCount: itemStats.get(adj.id)?.count ?? 0,
    quantityImpact: itemStats.get(adj.id)?.qty ?? 0,
    date: adj.adjustment_date,
    createdBy: adj.created_by ? (actorNameById.get(adj.created_by) ?? 'Unknown') : 'Unknown',
    status: adj.status,
  }));

  const total = count ?? 0;
  const applied = adjustments.filter(a => a.status === 'applied').length;
  const pending = adjustments.filter(a => a.status === 'draft' || a.status === 'pending').length;
  const thisMonth = adjustments.filter(a => new Date(a.adjustment_date).getMonth() === new Date().getMonth()).length;

  return (
    <div className="flex flex-col gap-6 p-6">
      {/* Header */}
      <div className="flex flex-col items-start justify-between gap-4 md:flex-row md:items-center">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Inventory Adjustments</h1>
          <p className="text-muted-foreground mt-1">
            Fix stock counts and record missing or extra items.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline">
            <Download className="w-4 h-4 mr-2" />
            Export
          </Button>
          <Link href="/inventory/adjustments/new">
            <Button>
              <Plus className="w-4 h-4 mr-2" />
              Create Adjustment
            </Button>
          </Link>
        </div>
      </div>

      {/* Summary Cards */}
      <AdjustmentSummaryCards 
        total={total}
        pending={pending}
        applied={applied}
        thisMonth={thisMonth}
      />

      {/* Main Content Area */}
      <div className="flex flex-col gap-4">
        <AdjustmentFilters />
        <AdjustmentTable adjustments={mappedAdjustments} />
        
        {/* Pagination placeholder */}
        {total > 0 && (
          <div className="flex items-center justify-between px-2 text-sm text-muted-foreground">
            <div>Showing 1–{mappedAdjustments.length} of {total} adjustments</div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" disabled>Previous</Button>
              <Button variant="outline" size="sm" disabled>Next</Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
