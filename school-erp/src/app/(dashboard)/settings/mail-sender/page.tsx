import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { loadSchoolSender } from '@/features/integrations/sender-actions';
import { MailSenderWorkspace } from './mail-sender-workspace';

export const metadata: Metadata = { title: 'Mail sender' };

/**
 * Settings → Mail sender.
 *
 * The one screen a school has to finish before it can email anybody. The
 * platform does not send as itself: a school mails its parents from an address
 * that school has verified with Amazon, and replies land in the school's own
 * mailbox because the From address IS the school.
 *
 * Everything on it goes through `features/integrations/sender-actions.ts`,
 * which holds the platform's SES key and never returns it — see that file's
 * header for why the school id is taken from the session on every path.
 */
export default async function MailSenderPage() {
  const session = await requirePage('settings');
  const result = await loadSchoolSender();

  return (
    <>
      <PageHeader
        title="Mail sender"
        description="The address this school's email is sent from. Amazon must confirm that the school owns it before anything can be sent. Parents then see the school's own address, and replies come back here."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Mail sender' }]}
      />

      <MailSenderWorkspace
        initial={result.ok ? result.data : null}
        loadError={result.ok ? null : result.error}
        schoolName={session.school.name}
        canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'settings')}
      />
    </>
  );
}
