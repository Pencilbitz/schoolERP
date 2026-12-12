import type { Metadata } from 'next';

import { FeeCategoryForm } from '@/features/fees/fee-category-form';
import { loadFeeCategoryEditor } from '@/features/fees/editor-data';
import { LedgerScreen } from '@/features/fees/ui';

export const metadata: Metadata = { title: 'New fee category' };

export default async function NewFeeCategoryPage() {
  const { classes, sessionId, canEdit } = await loadFeeCategoryEditor(null);

  return (
    <LedgerScreen
      eyebrow="Fees"
      title="New fee category"
      description="How a group of students is charged. Every student is allocated to exactly one."
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Categories', href: '/fees/categories' },
        { label: 'New' },
      ]}
    >
      <FeeCategoryForm
        category={null}
        classes={classes}
        sessionId={sessionId}
        mappedClassIds={[]}
        canEdit={canEdit}
      />
    </LedgerScreen>
  );
}
