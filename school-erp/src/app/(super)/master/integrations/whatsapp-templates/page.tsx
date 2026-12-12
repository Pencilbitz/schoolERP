import { MessageCircle } from '@/components/icon-set';

import { ConsolePageHeader } from '@/components/console/console-page';
import { loadSharedWhatsappTemplates } from '@/features/platform/whatsapp-templates/actions';
import { requireModule } from '@/lib/platform/auth';

import { WhatsappTemplatesManager } from './whatsapp-templates-manager';

export const metadata = { title: 'WhatsApp templates · Console' };
export const dynamic = 'force-dynamic';

/**
 * The WhatsApp templates on the shared Spring Edge account (2026-12-09).
 *
 * Every school on the shared account sends from these, as every school on the
 * company sender sends the common SMS wording. Written and deleted in Spring
 * Edge's portal (its API only reads them); read back live here, so the status
 * and any rejection reason are Meta's own, as of this page load.
 */
export default async function WhatsappTemplatesPage() {
  await requireModule('integrations', 'view');
  const loaded = await loadSharedWhatsappTemplates();

  const templates = loaded.ok ? loaded.templates : [];
  const count = (status: string) => templates.filter((t) => t.status === status).length;

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="integrations"
        icon={MessageCircle}
        title="WhatsApp templates"
        description="Templates on the shared WhatsApp account, read live from Spring Edge. Every school on the shared account can send approved templates."
        meta={[
          { label: 'Approved', value: String(count('APPROVED')) },
          { label: 'Waiting for approval', value: String(count('PENDING') + count('IN_APPEAL')) },
          { label: 'Rejected', value: String(count('REJECTED')) },
        ]}
      />

      {!loaded.ok ? (
        <p className="rounded-md border border-destructive/40 bg-destructive-subtle px-3 py-2 text-sm text-destructive">
          {loaded.error}
        </p>
      ) : (
        <WhatsappTemplatesManager
          templates={templates}
          defaultTemplate={loaded.defaultTemplate}
        />
      )}
    </div>
  );
}
