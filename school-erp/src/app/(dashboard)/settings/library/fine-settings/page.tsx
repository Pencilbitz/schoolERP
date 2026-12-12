import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { FineSettingsForm } from './fine-settings-form';

export const metadata: Metadata = { title: 'Fine settings' };

export default async function LibraryFineSettingsPage() {
  const session = await requirePage('library');
  const supabase = await createClient();
  const { data: settings } = await supabase
    .from('library_fine_settings')
    .select('*')
    .eq('school_id', session.schoolId)
    .maybeSingle();

  return (
    <>
      <PageHeader
        title="Fine settings"
        description="Grace period, per-day rate, the maximum fine, and what a lost or damaged book costs."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Fine settings' }]}
      />

      <FineSettingsForm settings={settings ?? null} canEdit={await canEditNow(session, 'library')} />
    </>
  );
}
