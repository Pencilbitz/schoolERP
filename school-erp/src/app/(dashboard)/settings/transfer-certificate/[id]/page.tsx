import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { getTemplateForDesigner } from '@/features/templates/queries';
import { sampleMergeValues } from '@/features/templates/sample';
import { TemplateDesigner } from '@/features/templates/template-designer';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { VersionHistory } from '@/features/templates/version-history';

export const metadata: Metadata = { title: 'Edit transfer certificate' };

/**
 * Edit a transfer certificate — the same designer every other kind uses.
 *
 * ── Why this file exists ───────────────────────────────────────────────────
 * `TemplatesManager` links every card at `${basePath}/${id}`, which is how
 * all twelve galleries open a design. Six of them never had the route: this
 * gallery, and five others found beside it. Clicking Edit reached a 404, which
 * reads as the feature being broken rather than as one missing file — and it
 * stayed missing because a gallery renders perfectly well without its editor.
 *
 * ── Why the kind is checked ────────────────────────────────────────────────
 * `getTemplateForDesigner` fetches by id alone, so another kind's id typed into
 * this URL would open this designer over somebody else's document and save it
 * back under the wrong kind. Same guard, same reason, on every editor route.
 */
export default async function EditTransferCertificatePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await requirePage('admission_forms');
  const data = await getTemplateForDesigner(id);

  if (!data || data.template.kind !== 'transfer_certificate') notFound();

  const editable = await canEditNow(session, 'admission_forms');

  return (
    <>
      <PageHeader
        title="Edit Transfer Certificate"
        description={data.template.name}
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Transfer certificates', href: '/settings/transfer-certificate' },
          { label: data.template.name },
        ]}
        actions={
          data.versions.length > 0 ? (
            <VersionHistory
              templateId={data.template.id}
              versions={data.versions}
              canEdit={editable}
            />
          ) : undefined
        }
      />

      <TemplateDesigner
        template={data.template}
        mergeFields={data.mergeFields}
        sampleValues={sampleMergeValues(session.school?.name ?? 'Your School')}
        canEdit={editable}
      />
    </>
  );
}
