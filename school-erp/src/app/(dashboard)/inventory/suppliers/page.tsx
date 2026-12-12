import { requirePage } from '@/lib/auth/session';
import { likeOperand } from '@/lib/db/filter-text';
import { createClient } from '@/lib/supabase/server';
import { SupplierWorkspace } from '@/features/suppliers/components/SupplierWorkspace';

export const metadata = {
  title: 'Supplier Details | SchoolRadar',
};

export default async function SuppliersPage({ searchParams }: { searchParams: Promise<{ [key: string]: string | undefined }> }) {
  const session = await requirePage('inventory');
  const supabase = await createClient();
  const resolvedSearchParams = await searchParams;

  const page = parseInt(resolvedSearchParams.page || '1', 10);
  const pageSize = parseInt(resolvedSearchParams.limit || '10', 10);
  const searchQuery = resolvedSearchParams.q || '';

  // Calculate pagination range
  const start = (page - 1) * pageSize;
  const end = start + pageSize - 1;

  let query = supabase
    .from('inventory_suppliers')
    .select('*', { count: 'exact' })
    .eq('school_id', session.schoolId)
    .order('created_at', { ascending: false })
    .range(start, end);

  if (searchQuery) {
    // PostgREST's .or() filter grammar splits on comma and parses
    // parentheses as nesting, so an unescaped search term containing either
    // (a company name like "Sharma & Sons, Pvt. Ltd.") breaks the filter and
    // the query throws a 400 instead of just returning no results. Per
    // PostgREST's documented grammar, a value containing those characters
    // must be double-quoted; escape any embedded quote/backslash first.
    const quoted = likeOperand(searchQuery);
    query = query.or(`company_name.ilike.${quoted},supplier_code.ilike.${quoted},mobile_no.ilike.${quoted},email_id.ilike.${quoted}`);
  }

  const { data: suppliers, count } = await query;

  return (
    <div className="flex-1 p-6 space-y-6 max-w-[1600px] mx-auto w-full">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Supplier Details</h1>
      </div>
      <SupplierWorkspace 
        initialSuppliers={suppliers || []} 
        totalCount={count || 0}
        currentPage={page}
        pageSize={pageSize}
        searchQuery={searchQuery}
      />
    </div>
  );
}
