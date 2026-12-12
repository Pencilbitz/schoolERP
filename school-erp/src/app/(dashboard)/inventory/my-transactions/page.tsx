import type { Metadata } from 'next';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { PageHeader } from '@/components/shared/page-header';
import { MyTransactionsView } from './view';

export const metadata: Metadata = { title: 'My Transactions | Inventory' };

export default async function MyTransactionsPage({
  searchParams,
}: {
  searchParams: Promise<{
    tab?: string;
  }>;
}) {
  const session = await requirePage('inventory');
  const supabase = await createClient();
  const params = await searchParams;

  const tab = params.tab === 'issues' ? 'issues' : 'sales';

  // We fetch the current user's sales orders and issues
  const [{ data: salesOrders }, { data: issues }, { data: stores }] = await Promise.all([
    supabase
      .from('inventory_sales_orders')
      .select('id, order_number, store_id, status, total_amount, created_at')
      .eq('school_id', session.schoolId)
      .eq('created_by', session.userId)
      .order('created_at', { ascending: false })
      .limit(50),
    supabase
      .from('inventory_issues')
      .select('id, issue_number, store_id, status, created_at')
      .eq('school_id', session.schoolId)
      .eq('requester_id', session.userId)
      .order('created_at', { ascending: false })
      .limit(50),
    supabase.from('inventory_stores').select('id, name').eq('school_id', session.schoolId).eq('is_active', true),
  ]);

  const storeById = new Map((stores ?? []).map(s => [s.id, s.name]));

  const formattedSales = (salesOrders ?? []).map(row => ({
    id: row.id,
    number: row.order_number,
    storeName: storeById.get(row.store_id) ?? 'Unknown',
    status: row.status,
    totalAmount: Number(row.total_amount),
    createdAt: row.created_at,
  }));

  const formattedIssues = (issues ?? []).map(row => ({
    id: row.id,
    number: row.issue_number,
    storeName: storeById.get(row.store_id) ?? 'Unknown',
    status: row.status,
    createdAt: row.created_at,
  }));

  return (
    <>
      <PageHeader
        title="My Transactions"
        description="View your sales orders and issue requests."
        breadcrumbs={[
          { label: 'Inventory Store', href: '/inventory' },
          { label: 'My Transactions' },
        ]}
      />
      
      <div className="flex flex-col gap-6">
        <MyTransactionsView 
          defaultTab={tab}
          salesOrders={formattedSales} 
          issues={formattedIssues} 
        />
      </div>
    </>
  );
}
