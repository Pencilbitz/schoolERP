import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { feePrintableHref } from '@/features/fees/printables';
import { getTemplateForDesigner, getTemplates } from '@/features/templates/queries';
import { sampleMergeValues } from '@/features/templates/sample';
import { TemplateDesigner } from '@/features/templates/template-designer';
import { TemplateMappingPanel } from '@/features/templates/template-mapping-panel';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { VersionHistory } from '@/features/templates/version-history';

export const metadata: Metadata = { title: 'Edit fee receipt' };

/**
 * Edit Fee Receipt — the same designer the letters and admission forms use.
 *
 * A second designer for receipts would be a second place to fix a paste bug, a
 * second sanitiser to keep in step, and a second version history to lose work
 * in. The merge fields differ; the surface does not.
 */
export default async function EditFeeReceiptPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await requirePage('fees');
  const data = await getTemplateForDesigner(id);

  // A letter id typed into a receipt URL would otherwise open the receipt
  // designer over somebody else's document and save it back as a receipt.
  if (!data || data.template.kind !== 'receipt') notFound();

  const editable = await canEditNow(session, 'fees');

  /*
    The gallery's own loader, for the mapping panel below.

    Read here rather than assembled from a narrower query because the mapping is
    judged against every OTHER live receipt design — `rivals` — and this is the
    one function that already returns the designs, their classes, their fee heads
    and the numbering runs together. A bespoke loader for this page would be a
    second place for the four to fall out of step.
  */
  const gallery = await getTemplates('receipt');

  const rivals = gallery.templates
    .filter((row) => row.is_active && row.id !== id)
    .map((row) => ({
      id: row.id,
      name: row.name,
      classIds: gallery.mappedClasses[row.id] ?? [],
      headIds: gallery.mappedHeads[row.id] ?? [],
      termId: row.term_id ?? null,
      examId: row.exam_id ?? null,
    }));

  return (
    <>
      <PageHeader
        title="Edit Fee Receipt"
        description={data.template.name}
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Receipt templates', href: feePrintableHref('receipt') },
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

      {/*
        Above the designer, not below it: "who gets this" is the question a
        school answers first and the one that decides whether anything it draws
        below is ever reached. Buried under a full-page editor it would be found
        by scrolling past the thing somebody came here to do.
      */}
      <TemplateMappingPanel
        template={data.template}
        kind="receipt"
        classes={gallery.classes}
        selected={gallery.mappedClasses[id] ?? []}
        heads={gallery.heads}
        selectedHeads={gallery.mappedHeads[id] ?? []}
        headsAxis={gallery.headsAxis}
        numbering={gallery.numbering}
        rivals={rivals}
        issued={gallery.issuedBy[id] ?? false}
        canEdit={editable}
      />

      <TemplateDesigner
        template={data.template}
        mergeFields={data.mergeFields}
        // The preview substitutes real-looking values, so a school sees the
        // receipt a parent will get rather than a page of {{tokens}}.
        sampleValues={sampleMergeValues(session.school?.name ?? 'Your School')}
        canEdit={editable}
      />
    </>
  );
}
