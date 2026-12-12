import type { Metadata } from 'next';

import { ConcessionForm } from '@/features/fees/concession-form';
import { loadConcessionEditor } from '@/features/fees/concession-data';
import { LedgerScreen } from '@/features/fees/ui';

export const metadata: Metadata = { title: 'New concession' };

export default async function NewConcessionPage() {
  const { classes, feeTypesByClass, categories, prices, feeTypeNames, concessionRules, canEdit } =
    await loadConcessionEditor(null);

  return (
    <LedgerScreen
      eyebrow="Fees"
      title="New concession"
      description="What the discount is, who qualifies, and which heads it comes off."
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Concessions', href: '/fees/concessions' },
        { label: 'New' },
      ]}
    >
      <ConcessionForm
        concession={null}
        classes={classes}
        feeTypesByClass={feeTypesByClass}
        initialTargets={[]}
        categories={categories}
        prices={prices}
        feeTypeNames={feeTypeNames}
        concessionRules={concessionRules}
        canEdit={canEdit}
      />
    </LedgerScreen>
  );
}
