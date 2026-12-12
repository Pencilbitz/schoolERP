import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { BarcodeSettingsForm } from './barcode-settings-form';

export const metadata: Metadata = { title: 'Barcode settings' };

export default async function LibraryBarcodeSettingsPage() {
  const session = await requirePage('library');
  const supabase = await createClient();
  const { data: settings } = await supabase
    .from('library_barcode_settings')
    .select('*')
    .eq('school_id', session.schoolId)
    .maybeSingle();

  return (
    <>
      <PageHeader
        title="Barcode settings"
        description="The label format and what prints on each copy's barcode/QR label."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Barcode settings' }]}
      />
      <BarcodeSettingsForm settings={settings ?? null} canEdit={await canEditNow(session, 'library')} />
    </>
  );
}
