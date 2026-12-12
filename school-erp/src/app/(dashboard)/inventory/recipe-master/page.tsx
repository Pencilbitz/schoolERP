import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { RecipesManager } from './recipes-manager';

export const metadata: Metadata = { title: 'Recipe master' };

export default async function RecipeMasterPage() {
  const session = await requirePage('inventory');
  const supabase = await createClient();

  const [{ data: recipes }, { data: ingredients }, { data: items }, { data: categories }] = await Promise.all([
    supabase.from('inventory_recipes').select('*').order('code'),
    supabase.from('inventory_recipe_ingredients').select('recipe_id, item_id, quantity'),
    supabase
      .from('inventory_items')
      .select('id, code, name, uom, purchase_rate')
      .eq('is_active', true)
      .order('name'),
    supabase.from('inventory_categories').select('id, name').eq('is_active', true).order('name'),
  ]);

  return (
    <>
      <PageHeader
        title="Recipe Master"
        description="Ingredient lists for kitchen, mess or lab production, with the yield, cost and preparation instructions in one place."
        breadcrumbs={[
          { label: 'Inventory Store', href: '/inventory' },
          { label: 'Recipe Master' },
        ]}
      />

      <RecipesManager
        recipes={recipes ?? []}
        ingredients={ingredients ?? []}
        items={items ?? []}
        categories={categories ?? []}
        canEdit={canEdit(
          { role: session.role, permissions: session.permissions },
          'inventory',
        )}
      />
    </>
  );
}
