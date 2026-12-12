import { requirePage } from '@/lib/auth/session';
import { ProcurementSettingsHome } from '@/features/procurement/components/ProcurementSettingsHome';

export const metadata = {
  title: 'Purchase Settings · SchoolRadar',
};

export default async function ProcurementSettingsPage() {
  await requirePage('inventory');
  
  return (
    <div className="flex-1 p-6 space-y-6 max-w-[1200px] mx-auto w-full">
      <div className="space-y-1">
        <div className="flex items-center gap-4">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Purchasing</h1>
        </div>
        <p className="text-sm text-slate-500">Numbering, approvals and the rules a purchase follows</p>
      </div>
      
      <ProcurementSettingsHome />
    </div>
  );
}
