import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { OFFERED_CHANNELS } from '@/features/communication/schema';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { CommunicationTemplatesManager } from './templates-manager';

export const metadata: Metadata = { title: 'Message templates' };

export default async function CommunicationTemplatesPage() {
  const session = await requirePage('communication');
  const supabase = await createClient();

  // Offered channels only: a template saved for SMS or WhatsApp could no
  // longer be sent, so it is not offered for editing or use.
  const { data } = await supabase
    .from('communication_templates')
    .select('*')
    .in('channel', [...OFFERED_CHANNELS])
    .order('sort_order')
    .order('name');

  const editable = canEdit(
    { role: session.role, permissions: session.permissions },
    'communication',
  );

  return (
    <>
      <PageHeader
        title="Message templates"
        description="Your school's own templates. Pick one to see it in full."
        breadcrumbs={[
          { label: 'Communication', href: '/communication' },
          { label: 'Templates' },
        ]}
      />

      <CommunicationTemplatesManager templates={data ?? []} canEdit={editable} />
    </>
  );
}
