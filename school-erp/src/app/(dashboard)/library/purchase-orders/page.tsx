import type { Metadata } from 'next';
import Link from 'next/link';

import { Plus } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { OrdersList } from './orders-list';

export const metadata: Metadata = { title: 'Purchase Orders' };

export default async function LibraryPurchaseOrdersPage() {
  const session = await requirePage('library');
  const supabase = await createClient();

  const { data: orders } = await supabase
    .from('vw_library_purchase_workflow')
    .select('*')
    .eq('school_id', session.schoolId)
    .order('created_at', { ascending: false });

  return (
    <>
      <PageHeader
        title="Purchase Orders"
        description="Books ordered from a supplier, and what has arrived so far."
        breadcrumbs={[{ label: 'Library', href: '/library/dashboard' }, { label: 'Purchase Orders' }]}
        actions={
          <Button asChild>
            <Link href="/library/purchase-orders/new">
              <Plus className="size-4" aria-hidden />
              New Order
            </Link>
          </Button>
        }
      />

      <OrdersList orders={orders ?? []} />
    </>
  );
}
