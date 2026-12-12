import { MessageSquareText } from '@/components/icon-set';

import { ConsolePageHeader } from '@/components/console/console-page';
import { can } from '@/features/platform/permissions';
import { listPlatformSmsTemplates } from '@/features/platform/sms-templates/queries';
import { companySmsHeader } from '@/lib/messaging/sms-sender';
import { requireModule } from '@/lib/platform/auth';
import { createAdminClient } from '@/lib/supabase/server';

import { CommonTemplatesManager } from './common-templates-manager';

export const metadata = { title: 'Common SMS templates · Console' };
export const dynamic = 'force-dynamic';

/**
 * The SMS wording every school on the company header can send (0638).
 *
 * The wording is registered once, on the company's DLT header, and every school
 * that sends under that header picks it in its composer. A school with a
 * header of its own cannot use it, because the operator matches the wording
 * against the header it was registered on. Those schools are counted here, so
 * the operator can see who is not covered.
 */
export default async function CommonSmsTemplatesPage() {
  const operator = await requireModule('integrations', 'view');
  const access = { role: operator.role };

  const admin = createAdminClient();
  const [templates, header, { data: schools }, { data: ownAccounts }] = await Promise.all([
    listPlatformSmsTemplates(),
    companySmsHeader(),
    admin.from('schools').select('id, sms_sender_id'),
    admin.from('school_integrations').select('school_id').eq('kind', 'sms'),
  ]);

  // Same rule as `resolveSmsSender`: an own gateway account, or an own header
  // that is not the company's, takes a school off the common wording.
  const ownAccount = new Set((ownAccounts ?? []).map((row) => row.school_id));
  const onOwnHeader = (schools ?? []).filter((school) => {
    if (ownAccount.has(school.id)) return true;
    const own = school.sms_sender_id?.trim();
    return Boolean(own) && own!.toUpperCase() !== header?.toUpperCase();
  }).length;
  const total = (schools ?? []).length;

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="integrations"
        icon={MessageSquareText}
        title="Common SMS templates"
        description="SMS wording approved on the company sender. Every school that sends on the company sender can pick these when it writes a message. A school with its own sender uses its own templates."
        meta={[
          { label: 'Company sender', value: header ?? 'Not set' },
          {
            label: 'Schools using it',
            value: `${total - onOwnHeader} of ${total}`,
          },
          { label: 'Templates', value: String(templates.filter((t) => t.is_active).length) },
        ]}
      />

      {!header && (
        <p className="rounded-md border border-warning/40 bg-warning-subtle px-3 py-2 text-sm text-warning-foreground">
          No company sender is set. Set the default sender on Master → Integrations → Shared
          accounts first. Until then no school can send these templates.
        </p>
      )}

      <CommonTemplatesManager
        templates={templates}
        header={header}
        canEdit={can(access, 'integrations', 'edit')}
        canDelete={can(access, 'integrations', 'delete')}
      />
    </div>
  );
}
