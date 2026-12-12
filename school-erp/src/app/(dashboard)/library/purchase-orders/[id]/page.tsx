import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { formatCurrency, formatDate } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import type { LibraryPurchaseOrderStatus } from '@/types/database';
import { CancelOrderButton } from './cancel-order-button';

export const metadata: Metadata = { title: 'Purchase Order' };

const STATUS_TONE: Record<LibraryPurchaseOrderStatus, 'success' | 'destructive' | 'warning' | 'secondary'> = {
  ordered: 'warning',
  partially_received: 'secondary',
  completed: 'success',
  cancelled: 'destructive',
};

export default async function LibraryPurchaseOrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requirePage('library');
  const supabase = await createClient();

  const [{ data: order }, { data: items }, { data: grns }, { data: grnItems }] = await Promise.all([
    supabase.from('vw_library_purchase_workflow').select('*').eq('school_id', session.schoolId).eq('id', id).maybeSingle(),
    supabase
      .from('library_purchase_order_items')
      .select('id, book_id, ordered_quantity, received_quantity, unit_price, total_price')
      .eq('purchase_order_id', id),
    supabase
      .from('library_purchase_grns')
      .select('id, grn_no, supplier_challan_number, notes, created_at')
      .eq('purchase_order_id', id)
      .order('created_at', { ascending: false }),
    supabase.from('library_purchase_grn_items').select('grn_id, book_id, received_quantity, accepted_quantity, rejected_quantity'),
  ]);

  if (!order) notFound();

  const { data: books } = await supabase
    .from('library_books')
    .select('id, title')
    .in('id', (items ?? []).map((i) => i.book_id));
  const bookById = new Map((books ?? []).map((b) => [b.id, b.title]));

  const canReceive = order.status === 'ordered' || order.status === 'partially_received';
  const canCancel = order.status === 'ordered' && order.received_quantity === 0;

  return (
    <>
      <PageHeader
        title={order.order_no}
        description={`${order.supplier_name} — ${order.library_name}`}
        breadcrumbs={[
          { label: 'Library', href: '/library/dashboard' },
          { label: 'Purchase Orders', href: '/library/purchase-orders' },
          { label: order.order_no },
        ]}
        actions={
          <>
            {canCancel && <CancelOrderButton id={order.id} />}
            {canReceive && (
              <Button asChild>
                <Link href={`/library/purchase-orders/${order.id}/receive`}>Receive</Link>
              </Button>
            )}
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-4 2xl:grid-fill-4">
        <Card>
          <CardContent className="pt-6">
            <Badge variant={STATUS_TONE[order.status]}>{order.status.replace('_', ' ')}</Badge>
            <p className="mt-2 text-xs text-muted-foreground">Status</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <p className="text-2xl font-semibold tabular-nums">
              {order.received_quantity} / {order.ordered_quantity}
            </p>
            <p className="text-xs text-muted-foreground">Books received</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <p className="text-2xl font-semibold tabular-nums">{formatCurrency(order.total)}</p>
            <p className="text-xs text-muted-foreground">Order total</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <p className="text-2xl font-semibold">{order.expected_delivery_date ? formatDate(order.expected_delivery_date) : '—'}</p>
            <p className="text-xs text-muted-foreground">Expected delivery</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Books ordered</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-muted-foreground">
              <tr className="text-left">
                <th className="py-2 pr-2 font-medium">Book</th>
                <th className="py-2 pr-2 text-right font-medium">Ordered</th>
                <th className="py-2 pr-2 text-right font-medium">Received</th>
                <th className="py-2 pr-2 text-right font-medium">Unit price</th>
                <th className="py-2 text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(items ?? []).map((item) => (
                <tr key={item.id}>
                  <td className="py-2 pr-2">{bookById.get(item.book_id) ?? 'Unknown book'}</td>
                  <td className="py-2 pr-2 text-right tabular-nums">{item.ordered_quantity}</td>
                  <td className="py-2 pr-2 text-right tabular-nums">{item.received_quantity}</td>
                  <td className="py-2 pr-2 text-right tabular-nums">{formatCurrency(item.unit_price)}</td>
                  <td className="py-2 text-right tabular-nums">{formatCurrency(item.total_price)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Receiving history</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {(grns ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing received yet.</p>
          ) : (
            (grns ?? []).map((grn) => {
              const lines = (grnItems ?? []).filter((gi) => gi.grn_id === grn.id);
              return (
                <div key={grn.id} className="rounded-lg border p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono">{grn.grn_no}</span>
                    <span className="text-xs text-muted-foreground">{formatDate(grn.created_at)}</span>
                  </div>
                  {grn.supplier_challan_number && (
                    <p className="mt-1 text-xs text-muted-foreground">Challan: {grn.supplier_challan_number}</p>
                  )}
                  <ul className="mt-2 space-y-1">
                    {lines.map((line, i) => (
                      <li key={i} className="text-muted-foreground">
                        {bookById.get(line.book_id) ?? 'Unknown book'} — {line.accepted_quantity} accepted
                        {line.rejected_quantity > 0 ? `, ${line.rejected_quantity} rejected` : ''}
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })
          )}
        </CardContent>
      </Card>
    </>
  );
}
