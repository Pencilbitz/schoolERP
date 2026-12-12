import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { ItemDetailsForm } from '@/features/inventory/components/items/ItemDetailsForm';

export const metadata = {
  title: 'Create Item/Service | SchoolRadar',
};

export default async function CreateItemPage() {
  const session = await requirePage('inventory');
  const supabase = await createClient();

  // Fetch reference data for the form dropdowns
  const [categoriesRes, subCategoriesRes, gradesRes, taxRatesRes] = await Promise.all([
    supabase.from('inventory_categories').select('*').eq('school_id', session.schoolId).order('name'),
    supabase.from('inventory_sub_categories').select('*').eq('school_id', session.schoolId).order('name'),
    supabase.from('inventory_grades').select('*').eq('school_id', session.schoolId).order('name'),
    supabase.from('inventory_tax_rates').select('*').eq('school_id', session.schoolId).order('name')
  ]);

  return (
    <div className="flex-1 p-6 max-w-[1200px] mx-auto w-full bg-slate-50 min-h-screen">
      <div className="flex items-center gap-4 mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Item/Service Details</h1>
      </div>
      
      <div className="bg-white rounded-lg border shadow-sm p-6">
        <ItemDetailsForm 
          categories={categoriesRes.data || []}
          subCategories={subCategoriesRes.data || []}
          grades={gradesRes.data || []}
          taxRates={taxRatesRes.data || []}
        />
      </div>
    </div>
  );
}
