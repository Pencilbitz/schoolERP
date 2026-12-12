import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { CommunicationSettingsCards } from '@/features/communication/settings-cards';
import { COMMUNICATION_SETTINGS } from '@/features/communication/settings-catalogue';
import { communicationSettingsStatus } from '@/features/communication/settings-status';
import { canView } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Communication settings' };

export default async function CommunicationSettingsPage() {
  const session = await requirePage('settings');
  const access = { role: session.role, permissions: session.permissions };
  const sections = COMMUNICATION_SETTINGS.map((section) => ({
    ...section,
    entries: section.entries.filter((entry) => canView(access, entry.page)),
  })).filter((section) => section.entries.length > 0);
  const visibleKeys = sections.flatMap((section) => section.entries.map((entry) => entry.key));
  const status = visibleKeys.some((key) => key === 'routing' || key === 'chat')
    ? await communicationSettingsStatus(await createClient(), session.schoolId)
    : {};
  const needsAttention = visibleKeys.filter((key) => status[key]?.tone === 'attention').length;

  return (
    <>
      <PageHeader
        title="Communication Settings"
        description="Manage sender settings, channel policy and chat moderation."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Communication' }]}
        badge={needsAttention > 0 && (
          <span className="rounded-md bg-warning-subtle px-2 py-0.5 text-xs font-medium text-warning-strong">
            {needsAttention} {needsAttention === 1 ? 'setting needs' : 'settings need'} attention
          </span>
        )}
      />

      {sections.length > 0 ? (
        <>
          <nav aria-label="Communication settings sections" className="flex flex-wrap gap-1.5">
            {sections.map((section) => (
              <a key={section.slug} href={`#communication-${section.slug}`} className="settings-section-link">
                {section.title}
              </a>
            ))}
          </nav>
          <CommunicationSettingsCards status={status} visibleKeys={visibleKeys} />
        </>
      ) : (
        <EmptyState title="No communication settings available" description="Ask your school admin for access to communication settings." />
      )}
    </>
  );
}
