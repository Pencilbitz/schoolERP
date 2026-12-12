import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { TransferActionsMenu } from '@/features/inventory/transfer-actions-menu';
import { TransferStatusBadge } from '@/features/inventory/transfer-status-badge';
import { TransferTimeline } from '@/features/inventory/transfer-timeline';
import { requirePage } from '@/lib/auth/session';
import { formatDate, formatNumber } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import type { InventoryTransferRow } from '@/types/database';

import { PrintButton } from './print-button';

export const metadata: Metadata = { title: 'Item Transfer' };

const ACTOR_COLUMNS = [
  'created_by',
  'submitted_by',
  'approved_by',
  'in_transit_by',
  'completed_by',
  'cancelled_by',
  'rejected_by',
] as const;

export default async function ItemTransferDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePage('inventory');
  const { id } = await params;
  const supabase = await createClient();

  const { data: transfer } = await supabase.from('inventory_transfers').select('*').eq('id', id).single();
  if (!transfer) notFound();

  const [{ data: lines }, { data: stores }] = await Promise.all([
    supabase
      .from('inventory_transfer_items')
      .select('id, item_id, quantity, unit, batch_number, expiry_date, notes')
      .eq('transfer_id', id),
    supabase.from('inventory_stores').select('id, name').in('id', [transfer.from_store_id, transfer.to_store_id]),
  ]);

  const itemIds = [...new Set((lines ?? []).map((line) => line.item_id))];
  const actorIds = [
    ...new Set(ACTOR_COLUMNS.map((column) => transfer[column]).filter((value): value is string => Boolean(value))),
  ];

  const [{ data: items }, { data: actors }] = await Promise.all([
    itemIds.length
      ? supabase.from('inventory_items').select('id, code, name, uom').in('id', itemIds)
      : Promise.resolve({ data: [] }),
    actorIds.length
      ? supabase.from('profiles').select('id, full_name').in('id', actorIds)
      : Promise.resolve({ data: [] }),
  ]);

  const storeById = new Map((stores ?? []).map((store) => [store.id, store.name]));
  const itemById = new Map((items ?? []).map((item) => [item.id, item]));
  const actorNames = new Map((actors ?? []).map((row) => [row.id, row.full_name ?? 'Unknown']));

  const totalQty = (lines ?? []).reduce((sum, line) => sum + Number(line.quantity), 0);

  return (
    <>
      {/* Isolates #print-area from the sidebar/header chrome without depending on their class names. */}
      <style>{`
        @media print {
          body * { visibility: hidden; }
          #print-area, #print-area * { visibility: visible; }
          #print-area { position: absolute; inset: 0; width: 100%; }
        }
      `}</style>

      <PageHeader
        title={transfer.transfer_number}
        badge={<TransferStatusBadge status={transfer.status} />}
        breadcrumbs={[
          { label: 'Inventory Store', href: '/inventory' },
          { label: 'Item Transfers', href: '/inventory/item-transfer' },
          { label: transfer.transfer_number },
        ]}
        actions={
          <div className="flex items-center gap-2">
            <PrintButton />
            <TransferActionsMenu
              transfer={{ id: transfer.id, transfer_number: transfer.transfer_number, status: transfer.status }}
              showView={false}
            />
          </div>
        }
      />

      <div id="print-area" className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Transfer information</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-fill-3">
            <Field label="Source store" value={storeById.get(transfer.from_store_id) ?? 'Unknown'} />
            <Field label="Destination store" value={storeById.get(transfer.to_store_id) ?? 'Unknown'} />
            <Field label="Transfer date" value={formatDate(transfer.transfer_date)} />
            <Field label="Priority" value={transfer.priority.charAt(0).toUpperCase() + transfer.priority.slice(1)} />
            <Field label="Created by" value={transfer.created_by ? (actorNames.get(transfer.created_by) ?? 'Unknown') : '—'} />
            <Field label="Approved by" value={transfer.approved_by ? (actorNames.get(transfer.approved_by) ?? 'Unknown') : '—'} />
            <Field label="Completed by" value={transfer.completed_by ? (actorNames.get(transfer.completed_by) ?? 'Unknown') : '—'} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Items</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/60">
                  <tr className="text-left">
                    <th className="px-4 py-3 font-medium">Item</th>
                    <th className="px-4 py-3 font-medium">SKU</th>
                    <th className="px-4 py-3 font-medium">Batch/Lot</th>
                    <th className="px-4 py-3 text-right font-medium">Quantity</th>
                    <th className="px-4 py-3 font-medium">Unit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {(lines ?? []).map((line) => {
                    const item = itemById.get(line.item_id);
                    return (
                      <tr key={line.id}>
                        <td className="px-4 py-3 font-medium">{item?.name ?? 'Unknown item'}</td>
                        <td className="px-4 py-3 text-muted-foreground">{item?.code ?? '—'}</td>
                        <td className="px-4 py-3 text-muted-foreground">{line.batch_number ?? '—'}</td>
                        <td className="px-4 py-3 text-right tabular-nums">{formatNumber(line.quantity)}</td>
                        <td className="px-4 py-3 text-muted-foreground">{line.unit ?? item?.uom ?? '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t border-border">
                    <td className="px-4 py-3 font-semibold" colSpan={3}>
                      Total
                    </td>
                    <td className="px-4 py-3 text-right font-semibold tabular-nums">{formatNumber(totalQty)}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          </CardContent>
        </Card>

        {transfer.notes && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Notes</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm whitespace-pre-wrap text-muted-foreground">{transfer.notes}</p>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Activity timeline</CardTitle>
          </CardHeader>
          <CardContent>
            <TransferTimeline transfer={transfer as InventoryTransferRow} actorNames={actorNames} />
          </CardContent>
        </Card>
      </div>
    </>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-sm font-medium">{value}</p>
    </div>
  );
}
