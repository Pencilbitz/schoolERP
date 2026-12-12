import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { feePrintableHref } from '@/features/fees/printables';
import { getTemplateForDesigner } from '@/features/templates/queries';
import { sampleMergeValues } from '@/features/templates/sample';
import { TemplateDesigner } from '@/features/templates/template-designer';
import { VersionHistory } from '@/features/templates/version-history';
import { canEditNow, requirePage } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Edit paid fee certificate' };

/** The same designer every other document uses. The merge fields differ; the surface does not. */
export default async function EditPaidFeeCertificatePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requirePage('fees');
  const data = await getTemplateForDesigner(id);

  // A receipt id typed into this URL would otherwise open the certificate
  // designer over somebody else's document and save it back as a certificate.
  if (!data || data.template.kind !== 'fee_paid_certificate') notFound();

  const editable = await canEditNow(session, 'fees');

  return (
    <>
      <PageHeader
        title="Edit paid fee certificate"
        description={data.template.name}
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Paid fee certificate', href: feePrintableHref('paid-certificate') },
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
