import type { Metadata } from 'next';

import { FeeTypeForm } from '@/features/fees/fee-type-form';
import { loadFeeTypeEditor } from '@/features/fees/editor-data';
import { LedgerScreen } from '@/features/fees/ui';

export const metadata: Metadata = { title: 'New fee type' };

export default async function NewFeeTypePage() {
  const { classes, categories, ledgers, sessionId, canEdit } =
    await loadFeeTypeEditor(null);

  return (
    <LedgerScreen
      eyebrow="Fees"
      title="New fee type"
      description="A head you charge under. Its nature decides who it reaches."
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Fee types', href: '/fees/types' },
        { label: 'New' },
      ]}
    >
      <FeeTypeForm
        feeType={null}
        classes={classes}
        categories={categories}
        ledgers={ledgers}
        sessionId={sessionId}
        mappedClassIds={[]}
        mappedCategoryIds={[]}
        canEdit={canEdit}
      />
    </LedgerScreen>
  );
}
