import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { ReceiveForm } from './receive-form';

export const metadata: Metadata = { title: 'Receive' };

export default async function ReceiveLibraryGrnPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requirePage('library', 'edit');
  const supabase = await createClient();

  const { data: order } = await supabase
    .from('library_purchase_orders')
    .select('id, order_no, status')
    .eq('school_id', session.schoolId)
    .eq('id', id)
    .maybeSingle();

  if (!order) notFound();

  const { data: items } = await supabase
    .from('library_purchase_order_items')
    .select('id, book_id, ordered_quantity, received_quantity, unit_price')
    .eq('purchase_order_id', id);

  const outstanding = (items ?? []).filter((item) => item.received_quantity < item.ordered_quantity);

  const { data: books } = await supabase
    .from('library_books')
    .select('id, title, book_code')
    .in('id', outstanding.map((i) => i.book_id));
  const bookById = new Map((books ?? []).map((b) => [b.id, b]));

  const breadcrumbs = [
    { label: 'Library', href: '/library/dashboard' },
    { label: 'Purchase Orders', href: '/library/purchase-orders' },
    { label: order.order_no, href: `/library/purchase-orders/${order.id}` },
    { label: 'Receive' },
  ];

  if (order.status === 'completed' || order.status === 'cancelled' || outstanding.length === 0) {
    return (
      <>
        <PageHeader title={`Receive — ${order.order_no}`} breadcrumbs={breadcrumbs} />
        <EmptyState
          title="Nothing left to receive"
          description="Every book on this order has already been received, or the order is cancelled."
        />
      </>
    );
  }

  return (
    <>
      <PageHeader title={`Receive — ${order.order_no}`} breadcrumbs={breadcrumbs} />
      <ReceiveForm
        poId={order.id}
        lines={outstanding.map((item) => ({
          purchase_order_item_id: item.id,
          bookTitle: bookById.get(item.book_id)?.title ?? 'Unknown book',
          bookCode: bookById.get(item.book_id)?.book_code ?? null,
          outstanding: item.ordered_quantity - item.received_quantity,
          unitPrice: item.unit_price,
        }))}
      />
    </>
  );
}
