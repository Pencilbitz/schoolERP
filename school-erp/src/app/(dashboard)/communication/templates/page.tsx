import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { activeCommonSmsTemplates } from '@/features/platform/sms-templates/queries';
import { schoolWhatsappTemplates } from '@/features/platform/whatsapp-templates/queries';
import { smsSenderPlan } from '@/lib/messaging/sms-sender';
import { CommonTemplatesPanel } from './common-templates-panel';
import { CommunicationTemplatesManager } from './templates-manager';
import { TEMPLATE_TABS, TemplatesTabs, type TemplateTab } from './templates-tabs';
import { WhatsappTemplatesPanel } from './whatsapp-templates-panel';

export const metadata: Metadata = { title: 'Message templates' };

export default async function CommunicationTemplatesPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const session = await requirePage('communication');
  const supabase = await createClient();
  const params = await searchParams;

  const [{ data }, common, sender, whatsapp] = await Promise.all([
    supabase.from('communication_templates').select('*').order('sort_order').order('name'),
    activeCommonSmsTemplates(),
    smsSenderPlan(session.schoolId),
    schoolWhatsappTemplates(session.schoolId),
  ]);

  const editable = canEdit(
    { role: session.role, permissions: session.permissions },
    'communication',
  );

  const asked = Array.isArray(params.tab) ? params.tab[0] : params.tab;
  const initial: TemplateTab = TEMPLATE_TABS.includes(asked as TemplateTab)
    ? (asked as TemplateTab)
    : 'default';

  return (
    <>
      <PageHeader
        title="Message templates"
        description="Default templates come from the company, school templates are your own, and WhatsApp templates are approved on the shared WhatsApp account. Pick one to see it in full."
        breadcrumbs={[
          { label: 'SMS & Notices', href: '/communication' },
          { label: 'Templates' },
        ]}
      />

      <TemplatesTabs
        initial={initial}
        counts={{
          default: common.length,
          school: (data ?? []).length,
          whatsapp: whatsapp.kind === 'shared' ? whatsapp.templates.length : null,
        }}
        defaultTab={
          <CommonTemplatesPanel
            templates={common}
            header={sender.header}
            companyHeader={sender.companyHeader}
            onCompanyHeader={sender.onCompanyHeader}
            canEdit={editable}
          />
        }
        schoolTab={<CommunicationTemplatesManager templates={data ?? []} canEdit={editable} />}
        whatsappTab={<WhatsappTemplatesPanel data={whatsapp} />}
      />
    </>
  );
}
