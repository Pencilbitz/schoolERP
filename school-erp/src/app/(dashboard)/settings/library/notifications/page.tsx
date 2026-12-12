import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { NotificationSettingsForm } from './notification-settings-form';

export const metadata: Metadata = { title: 'Library notifications' };

export default async function LibraryNotificationSettingsPage() {
  const session = await requirePage('library');
  const supabase = await createClient();
  const { data: settings } = await supabase
    .from('library_notification_settings')
    .select('*')
    .eq('school_id', session.schoolId)
    .maybeSingle();

  return (
    <>
      <PageHeader
        title="Library notifications"
        description="Which reminders the scheduled dispatch sends, and over which channels."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Library notifications' }]}
      />
      <NotificationSettingsForm settings={settings ?? null} canEdit={await canEditNow(session, 'library')} />
    </>
  );
}
