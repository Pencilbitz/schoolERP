import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { getTemplateForDesigner } from '@/features/templates/queries';
import { TemplateDesigner } from '@/features/templates/template-designer';
import { sampleMergeValues } from '@/features/templates/sample';
import { VersionHistory } from '@/features/templates/version-history';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const data = await getTemplateForDesigner(id);
  return { title: data?.template.name ?? 'Template' };
}

export default async function TemplateDesignerPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await requirePage('admission_forms');

  const data = await getTemplateForDesigner(id);
  if (!data) notFound();

  const editable = canEdit(
    { role: session.role, permissions: session.permissions },
    data.template.kind === 'letter' ? 'student_letters' : 'admission_forms',
  );

  const backHref =
    data.template.kind === 'letter' ? '/settings/letter-templates' : '/settings/admission-forms';

  return (
    <>
      <PageHeader
        title={data.template.name}
        description="Lay out the document, then insert merge fields where the record's values should appear."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          {
            label: data.template.kind === 'letter' ? 'Letter templates' : 'Admission forms',
            href: backHref,
          },
          { label: data.template.name },
        ]}
        actions={
          data.versions.length > 0 ? (
            <VersionHistory
              templateId={data.template.id}
              versions={data.versions}
              canEdit={editable}
            />
          ) : null
        }
      />

      <TemplateDesigner
        template={data.template}
        mergeFields={data.mergeFields}
        admissionForms={data.admissionForms}
        sampleValues={sampleMergeValues(session.school.name)}
        canEdit={editable}
      />
    </>
  );
}
