import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { smsSenderPlan } from '@/lib/messaging/sms-sender';
import { createClient } from '@/lib/supabase/server';
import { TENANT_DOMAIN } from '@/lib/tenant-host';
import { activeCommonSmsTemplates } from '@/features/platform/sms-templates/queries';
import { SchoolProfileForm } from './school-profile-form';

export const metadata: Metadata = { title: 'School profile' };

export default async function SchoolProfilePage() {
  const session = await requirePage('settings');

  // Assembled here rather than in the client component: `TENANT_DOMAIN` reads
  // an env var, and the host a deployment serves tenants on is a server fact.
  const domain = session.school.subdomain
    ? `${session.school.subdomain}.${TENANT_DOMAIN}`
    : null;

  /*
   * What the SMS sender choice needs (0638): the company header to name, and
   * how many templates each side brings, because the templates are the real
   * consequence of the choice.
   */
  const supabase = await createClient();
  const [sender, common, { count: ownTemplates }] = await Promise.all([
    smsSenderPlan(session.schoolId),
    activeCommonSmsTemplates(),
    supabase
      .from('communication_templates')
      .select('id', { count: 'exact', head: true })
      .eq('channel', 'sms')
      .eq('is_active', true)
      .eq('approval_status', 'approved')
      .not('dlt_template_id', 'is', null),
  ]);

  return (
    <>
      <PageHeader
        title="School profile"
        description="Manage the school details, contact information and images used on sign-in and printed documents."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'School profile' }]}
      />

      <SchoolProfileForm
        school={session.school}
        domain={domain}
        smsSender={{
          companyHeader: sender.companyHeader,
          ownAccount: sender.ownAccount,
          commonTemplates: common.length,
          ownTemplates: ownTemplates ?? 0,
        }}
        canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'settings')}
      />
    </>
  );
}
