import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { UrlPager } from '@/components/shared/url-pager';
import { BarcodeHistoryTable, type HistoryRow } from '@/features/inventory/barcode-history-table';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Barcode History' };

const SIZES = [15, 25, 50, 100];

export default async function BarcodeHistoryPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; size?: string }>;
}) {
  await requirePage('inventory');
  const params = await searchParams;
  const supabase = await createClient();

  const size = SIZES.includes(Number(params.size)) ? Number(params.size) : 25;
  const page = Math.max(1, Number(params.page) || 1);

  const { data: events, count } = await supabase
    .from('inventory_barcode_events')
    .select('id, item_id, barcode_value, previous_barcode_value, action, reason, created_by, created_at', {
      count: 'exact',
    })
    .order('created_at', { ascending: false })
    .range((page - 1) * size, page * size - 1);

  const rows = events ?? [];
  const itemIds = [...new Set(rows.map((row) => row.item_id))];
  const actorIds = [...new Set(rows.map((row) => row.created_by).filter(Boolean))] as string[];

  const [{ data: items }, { data: actors }] = await Promise.all([
    itemIds.length
      ? supabase.from('inventory_items').select('id, code, name').in('id', itemIds)
      : Promise.resolve({ data: [] }),
    actorIds.length
      ? supabase.from('profiles').select('id, full_name').in('id', actorIds)
      : Promise.resolve({ data: [] }),
  ]);

  const itemById = new Map((items ?? []).map((item) => [item.id, item]));
  const actorNameById = new Map((actors ?? []).map((row) => [row.id, row.full_name ?? 'Unknown']));

  const historyRows: HistoryRow[] = rows.map((row) => ({
    id: row.id,
    barcodeValue: row.barcode_value,
    previousBarcodeValue: row.previous_barcode_value,
    action: row.action,
    reason: row.reason,
    itemName: itemById.get(row.item_id)?.name ?? 'Unknown item',
    itemCode: itemById.get(row.item_id)?.code ?? '—',
    actorName: row.created_by ? (actorNameById.get(row.created_by) ?? 'Unknown') : 'Unknown',
    createdAt: row.created_at,
  }));

  return (
    <>
      <PageHeader
        title="Barcode History"
        description="Every barcode generated, regenerated or set on an item, and who did it."
        breadcrumbs={[
          { label: 'Inventory Store', href: '/inventory' },
          { label: 'Generate Barcode', href: '/inventory/generate-barcode' },
          { label: 'History' },
        ]}
      />
      <BarcodeHistoryTable rows={historyRows} />
      <div className="rounded-lg border border-border">
        <UrlPager page={page} size={size} total={count ?? 0} />
      </div>
    </>
  );
}
