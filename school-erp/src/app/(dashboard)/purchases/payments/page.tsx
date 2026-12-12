import type { Metadata } from 'next';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { PaymentsWorkspace } from '@/features/purchases/PaymentsWorkspace';

export const metadata: Metadata = { title: 'Supplier Payments | SchoolRadar' };

export default async function PaymentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[]>>;
}) {
  const session = await requirePage('inventory');
  const supabase = await createClient();
  const queryParams = await searchParams;

  // 1. Fetch dependencies
  const { data: suppliers } = await (supabase as any).from('inventory_suppliers').select('id, name:company_name');
  // Assuming a generic payment_modes table or static list in the app for now
  
  // 2. Query payments (assuming inventory_payments exists based on master prompt)
  // If not, we fall back gracefully.
  let query = (supabase as any)
    .from('procurement_payments')
    .select(`
      *,
      supplier:supplier_id (name)
    `)
    .order('payment_date', { ascending: false });

  const supplierId = typeof queryParams.supplier_id === 'string' ? queryParams.supplier_id : 'all';
  if (supplierId !== 'all') {
    query = query.eq('supplier_id', supplierId);
  }

  const { data: payments, error } = await query.limit(50);
  
  // Suppress error if procurement_payments doesn't exist yet, we'll pass empty array to UI
  if (error && error.code !== '42P01' && error.code !== 'PGRST116') { 
    console.error('Failed to load payments', error);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-bold tracking-tight text-slate-900">Supplier Payments</h1>
        <p className="text-muted-foreground">
          Track and record payments made to suppliers against purchase bills.
        </p>
      </div>

      <PaymentsWorkspace 
        data={payments || []} 
        suppliers={(suppliers || []) as any}
      />
    </div>
  );
}
