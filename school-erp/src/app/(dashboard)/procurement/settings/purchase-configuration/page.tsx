import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { PurchaseConfigWorkspace } from '@/features/procurement/components/PurchaseConfigWorkspace';

export const metadata = {
  title: 'Purchase Settings · SchoolRadar',
};

export default async function PurchaseConfigPage() {
  const session = await requirePage('inventory');
  const supabase = await createClient();

  const { data: config } = await supabase
    .from('procurement_purchase_config')
    .select('*')
    .eq('school_id', session.schoolId)
    .maybeSingle();

  return (
    <div className="flex-1 p-6 space-y-6 max-w-[1200px] mx-auto w-full">
      <div className="flex items-center gap-4">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Purchase Settings</h1>
      </div>
      
      <div className="bg-white rounded-lg border shadow-sm">
        <PurchaseConfigWorkspace initialData={config} />
      </div>
    </div>
  );
}
