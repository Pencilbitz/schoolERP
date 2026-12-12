import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { SupplierForm } from '@/features/suppliers/components/SupplierForm';
import { notFound } from 'next/navigation';

export const metadata = {
  title: 'Edit Supplier | SchoolRadar',
};

export default async function EditSupplierPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePage('inventory');
  const supabase = await createClient();
  const { id } = await params;

  // 1. Fetch supplier
  const { data: supplier, error: supplierError } = await supabase
    .from('inventory_suppliers')
    .select('*')
    .eq('id', id)
    .eq('school_id', session.schoolId)
    .single();

  if (supplierError || !supplier) {
    notFound();
  }

  // 2. Fetch associated items
  const { data: supplierItems } = await supabase
    .from('inventory_supplier_items')
    .select('item_id')
    .eq('supplier_id', id)
    .eq('school_id', session.schoolId);

  // 3. (Optional) Fetch attachments metadata if we are handling attachments inline
  
  const initialData = {
    supplier,
    items: supplierItems || []
  };

  return (
    <div className="flex-1 p-6 space-y-6 max-w-[1600px] mx-auto w-full">
      <div className="flex items-center gap-4">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Edit Supplier Details</h1>
      </div>
      
      <SupplierForm mode="edit" initialData={initialData} />
    </div>
  );
}
