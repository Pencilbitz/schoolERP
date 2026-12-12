import { requirePage } from '@/lib/auth/session';
import { selectAll } from '@/lib/supabase/select-all';
import { createClient } from '@/lib/supabase/server';
import { ItemsWorkspace } from '../../../../features/inventory/items-workspace';

export const metadata = {
  title: 'Item Configuration | SchoolRadar',
};

export default async function ItemConfigurationPage() {
  const session = await requirePage('inventory');
  const supabase = await createClient();

  /*
    Only what the table draws — see `ConfiguredItem` in items-workspace.tsx.

    Every item is serialised into the page for the browser, so each unused
    column is paid for once per item. This read `*` from a thirty-column table,
    plus every sub-category, which the workspace never looked at: the page was
    the second-heaviest in the product (~850 KB of HTML on the bulk-data school).

    The items are paged because one request stops at PostgREST's 1,000 rows
    without saying so, and a store past that number would simply be missing its
    oldest items here. Newest first, with `id` as the tiebreak that keeps the
    pages from overlapping.
  */
  const [categoriesRes, items] = await Promise.all([
    supabase.from('inventory_categories').select('id, name').eq('school_id', session.schoolId).order('name'),
    selectAll(
      () =>
        supabase
          .from('inventory_items')
          .select('id, name, code, image_url, category_id, uom, is_active, show_online')
          .eq('school_id', session.schoolId)
          .order('created_at', { ascending: false })
          .order('id'),
      { orderBy: null, label: 'inventory_items/item-configuration' },
    ),
  ]);

  return (
    <div className="flex-1 p-6 space-y-6 max-w-[1600px] mx-auto w-full">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Item Settings</h1>
      </div>
      <ItemsWorkspace initialItems={items} categories={categoriesRes.data ?? []} />
    </div>
  );
}
