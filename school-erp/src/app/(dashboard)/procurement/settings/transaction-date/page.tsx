import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { TransactionDateWorkspace } from '@/features/procurement/components/TransactionDateWorkspace';

export const metadata = {
  title: 'Transaction Date Settings | SchoolRadar',
};

export default async function TransactionDatePage() {
  const session = await requirePage('inventory');
  const supabase = await createClient();

  const { data: configs } = await supabase
    .from('procurement_transaction_dates')
    .select('*')
    .eq('school_id', session.schoolId);

  return (
    <div className="flex-1 p-6 space-y-6 max-w-[1200px] mx-auto w-full">
      <div className="flex items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Entry Date Controls</h1>
          <p className="text-sm text-slate-500 mt-1">
            Choose how many days before and after today staff can enter records for.
          </p>
        </div>
      </div>
      
      <TransactionDateWorkspace initialData={configs || []} />
    </div>
  );
}
