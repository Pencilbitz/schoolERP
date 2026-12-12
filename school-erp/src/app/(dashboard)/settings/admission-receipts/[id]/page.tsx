import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { getTemplateForDesigner } from '@/features/templates/queries';
import { sampleMergeValues } from '@/features/templates/sample';
import { TemplateDesigner } from '@/features/templates/template-designer';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { VersionHistory } from '@/features/templates/version-history';

export const metadata: Metadata = { title: 'Edit admission fee receipt' };

/**
 * Edit an admission fee receipt — the same designer every other kind uses.
 *
 * ── Why this file exists ───────────────────────────────────────────────────
 * The gallery was added with 0235 and its cards link at `${basePath}/${id}`,
 * which is how all eleven galleries open a design — but this one route was
 * never created. Clicking Edit on an admission receipt therefore reached a
 * 404, which reads as the whole feature being broken rather than as one
 * missing file. Every sibling gallery has an `[id]`; this is the one that did
 * not.
 *
 * ── Why the kind is checked ────────────────────────────────────────────────
 * `getTemplateForDesigner` fetches by id alone, so a receipt id typed into
 * this URL would open the admission-receipt designer over a student's fee
 * receipt and save it back under the wrong kind. The same guard for the same
 * reason is on every other editor route.
 */
export default async function EditAdmissionReceiptPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await requirePage('admission_fees');
  const data = await getTemplateForDesigner(id);

  if (!data || data.template.kind !== 'admission_receipt') notFound();

  const editable = await canEditNow(session, 'admission_fees');

  return (
    <>
      <PageHeader
        title="Edit admission fee receipt"
        description={data.template.name}
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Fee receipts', href: '/settings/admission-receipts' },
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
        // Real-looking values rather than a page of {{tokens}}, so a school
        // sees the slip the counter will actually hand over.
        sampleValues={sampleMergeValues(session.school?.name ?? 'Your School')}
        canEdit={editable}
      />
    </>
  );
}
