import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { FeeCategoryForm } from '@/features/fees/fee-category-form';
import { loadFeeCategoryEditor } from '@/features/fees/editor-data';
import { LedgerScreen } from '@/features/fees/ui';

export const metadata: Metadata = { title: 'Fee category' };

export default async function FeeCategoryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const {
    category,
    classes,
    sessionId,
    mappedClassIds,
    allocated,
    lockedClassIds,
    collectedByClass,
    canEdit,
  } = await loadFeeCategoryEditor(id);

  if (!category) notFound();

  return (
    <LedgerScreen
      eyebrow="Fees"
      title={category.name}
      description="How a group of students is charged. Every student is allocated to exactly one."
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Categories', href: '/fees/categories' },
        { label: category.name },
      ]}
    >
      <FeeCategoryForm
        category={category}
        classes={classes}
        sessionId={sessionId}
        mappedClassIds={mappedClassIds}
        allocated={allocated}
        lockedClassIds={lockedClassIds}
        collectedByClass={collectedByClass}
        canEdit={canEdit}
      />
    </LedgerScreen>
  );
}
