import type { Metadata } from 'next';
import Link from 'next/link';

import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { BarcodeWorkbench } from '@/features/inventory/barcode-workbench';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Generate Barcode' };

export default async function GenerateBarcodePage() {
  await requirePage('inventory');
  const supabase = await createClient();

  const [{ data: items }, { data: categories }] = await Promise.all([
    supabase
      .from('inventory_items')
      .select('id, code, name, category_id, barcode, purchase_rate')
      .eq('is_active', true)
      .order('name'),
    supabase.from('inventory_categories').select('id, name').eq('is_active', true).order('name'),
  ]);

  return (
    <>
      <PageHeader
        title="Generate Barcode"
        description="Generate and print barcodes for inventory items."
        breadcrumbs={[{ label: 'Inventory Store', href: '/inventory' }, { label: 'Generate Barcode' }]}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/inventory/generate-barcode/history">Barcode History</Link>
          </Button>
        }
      />
      <BarcodeWorkbench items={items ?? []} categories={categories ?? []} />
    </>
  );
}
