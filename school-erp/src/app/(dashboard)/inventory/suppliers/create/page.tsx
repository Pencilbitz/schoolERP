import { requirePage } from '@/lib/auth/session';
import { SupplierForm } from '@/features/suppliers/components/SupplierForm';

export const metadata = {
  title: 'Add Supplier | SchoolRadar',
};

export default async function CreateSupplierPage() {
  await requirePage('inventory');

  return (
    <div className="flex-1 p-6 space-y-6 max-w-[1600px] mx-auto w-full">
      <div className="flex items-center gap-4">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Add Supplier Details</h1>
      </div>
      
      <SupplierForm mode="create" />
    </div>
  );
}
