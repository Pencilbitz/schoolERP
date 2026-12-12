import { CheckCircle2, ClipboardList, Package, Plus, Truck } from '@/components/icons';
import { endOfMonth, endOfWeek, startOfMonth, startOfWeek, subMonths } from 'date-fns';
import type { Metadata } from 'next';
import Link from 'next/link';

import { PageHeader } from '@/components/shared/page-header';
import { StatCard } from '@/components/shared/stat-card';
import { UrlPager } from '@/components/shared/url-pager';
import { Button } from '@/components/ui/button';
import { ItemTransferRegister, type RegisterTransfer } from '@/features/inventory/item-transfer-register';
import { TRANSFER_STATUSES } from '@/features/inventory/schema';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type { InventoryTransferStatus } from '@/types/database';

export const metadata: Metadata = { title: 'Item Transfers' };

const SIZES = [15, 25, 50, 100];
const ymd = (date: Date) => date.toISOString().slice(0, 10);

function dateRangeFor(preset: string | undefined): { from: string; to: string } | null {
  const now = new Date();
  switch (preset) {
    case 'today':
      return { from: ymd(now), to: ymd(now) };
    case 'week':
      return { from: ymd(startOfWeek(now)), to: ymd(endOfWeek(now)) };
    case 'month':
      return { from: ymd(startOfMonth(now)), to: ymd(endOfMonth(now)) };
    case 'last_month': {
      const lastMonth = subMonths(now, 1);
      return { from: ymd(startOfMonth(lastMonth)), to: ymd(endOfMonth(lastMonth)) };
    }
    default:
      return null;
  }
}

export default async function ItemTransferListPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    status?: string;
    from_store?: string;
    to_store?: string;
    date?: string;
    page?: string;
    size?: string;
  }>;
}) {
  await requirePage('inventory');
  const params = await searchParams;
  const supabase = await createClient();

  const size = SIZES.includes(Number(params.size)) ? Number(params.size) : 15;
  const page = Math.max(1, Number(params.page) || 1);
  const status = TRANSFER_STATUSES.includes(params.status as InventoryTransferStatus)
    ? (params.status as InventoryTransferStatus)
    : null;
  const range = dateRangeFor(params.date);

  let query = supabase
    .from('inventory_transfers')
    .select(
      'id, transfer_number, from_store_id, to_store_id, transfer_date, status, created_by',
      { count: 'exact' },
    );

  if (status) query = query.eq('status', status);
  if (params.from_store) query = query.eq('from_store_id', params.from_store);
  if (params.to_store) query = query.eq('to_store_id', params.to_store);
  if (range) query = query.gte('transfer_date', range.from).lte('transfer_date', range.to);
  if (params.q && params.q.trim().length >= 2) query = query.ilike('transfer_number', `%${params.q.trim()}%`);

  const [{ data: rows, count }, { data: stores }, kpiTotal, kpiPending, kpiInTransit, kpiCompleted] = await Promise.all([
    query.order('created_at', { ascending: false }).range((page - 1) * size, page * size - 1),
    supabase.from('inventory_stores').select('id, name').eq('is_active', true).order('name'),
    supabase.from('inventory_transfers').select('id', { count: 'exact', head: true }),
    supabase.from('inventory_transfers').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    supabase.from('inventory_transfers').select('id', { count: 'exact', head: true }).eq('status', 'in_transit'),
    supabase.from('inventory_transfers').select('id', { count: 'exact', head: true }).eq('status', 'completed'),
  ]);

  const transfers = rows ?? [];
  const storeById = new Map((stores ?? []).map((store) => [store.id, store.name]));

  const transferIds = transfers.map((row) => row.id);
  const actorIds = [...new Set(transfers.map((row) => row.created_by).filter(Boolean))] as string[];

  const [{ data: lines }, { data: actors }] = await Promise.all([
    transferIds.length
      ? supabase.from('inventory_transfer_items').select('transfer_id, quantity').in('transfer_id', transferIds)
      : Promise.resolve({ data: [] }),
    actorIds.length
      ? supabase.from('profiles').select('id, full_name').in('id', actorIds)
      : Promise.resolve({ data: [] }),
  ]);

  const actorNameById = new Map((actors ?? []).map((row) => [row.id, row.full_name ?? 'Unknown']));
  const lineStats = new Map<string, { count: number; qty: number }>();
  for (const line of lines ?? []) {
    const current = lineStats.get(line.transfer_id) ?? { count: 0, qty: 0 };
    current.count += 1;
    current.qty += Number(line.quantity);
    lineStats.set(line.transfer_id, current);
  }

  const items: RegisterTransfer[] = transfers.map((row) => ({
    id: row.id,
    transferNumber: row.transfer_number,
    fromStoreId: row.from_store_id,
    fromStoreName: storeById.get(row.from_store_id) ?? 'Unknown',
    toStoreId: row.to_store_id,
    toStoreName: storeById.get(row.to_store_id) ?? 'Unknown',
    itemCount: lineStats.get(row.id)?.count ?? 0,
    totalQty: lineStats.get(row.id)?.qty ?? 0,
    transferDate: row.transfer_date,
    status: row.status as InventoryTransferStatus,
    createdByName: row.created_by ? (actorNameById.get(row.created_by) ?? 'Unknown') : 'Unknown',
  }));

  return (
    <>
      <PageHeader
        title="Item Transfers"
        description="Move stock between stores and update the count at each store."
        breadcrumbs={[{ label: 'Inventory Store', href: '/inventory' }, { label: 'Item Transfers' }]}
        actions={
          <Button asChild size="sm">
            <Link href="/inventory/item-transfer/new">
              <Plus className="size-4" aria-hidden />
              Create Transfer
            </Link>
          </Button>
        }
      />

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-fill-4">
        <StatCard index={0} label="Total transfers" value={kpiTotal.count ?? 0} icon={Package} tone="primary" />
        <StatCard index={1} label="Pending" value={kpiPending.count ?? 0} icon={ClipboardList} tone="warning" />
        <StatCard index={2} label="In transit" value={kpiInTransit.count ?? 0} icon={Truck} tone="info" />
        <StatCard index={3} label="Completed" value={kpiCompleted.count ?? 0} icon={CheckCircle2} tone="success" />
      </section>

      <ItemTransferRegister transfers={items} stores={stores ?? []} />

      <div className="rounded-lg border border-border">
        <UrlPager page={page} size={size} total={count ?? 0} />
      </div>
    </>
  );
}
