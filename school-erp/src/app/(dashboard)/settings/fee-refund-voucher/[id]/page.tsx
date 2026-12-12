import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { feePrintableHref } from '@/features/fees/printables';
import { getTemplateForDesigner } from '@/features/templates/queries';
import { sampleMergeValues } from '@/features/templates/sample';
import { TemplateDesigner } from '@/features/templates/template-designer';
import { VersionHistory } from '@/features/templates/version-history';
import { canEditNow, requirePage } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Edit refund voucher' };

/** The same designer every other fee document uses. */
export default async function EditRefundVoucherPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await requirePage('fees');
  const data = await getTemplateForDesigner(id);

  // The kind is checked as well as the id. Every fee designer route loads
  // through the same query, so without this a challan's id in this URL would
  // open the challan in a page captioned "refund voucher" and save it back as one.
  if (!data || data.template.kind !== 'fee_refund_voucher') notFound();

  const editable = await canEditNow(session, 'fees');

  return (
    <>
      <PageHeader
        title="Edit refund voucher"
        description={data.template.name}
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Refund Voucher', href: feePrintableHref('refund-voucher') },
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
