import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { ConcessionForm } from '@/features/fees/concession-form';
import { loadConcessionEditor } from '@/features/fees/concession-data';
import { LedgerScreen } from '@/features/fees/ui';

export const metadata: Metadata = { title: 'Concession' };

export default async function ConcessionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { concession, classes, feeTypesByClass, targets, categories, prices, feeTypeNames, concessionRules, canEdit } =
    await loadConcessionEditor(id);

  if (!concession) notFound();

  return (
    <LedgerScreen
      eyebrow="Fees"
      title={concession.name}
      description="What the discount is, who qualifies, and which heads it comes off."
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Concessions', href: '/fees/concessions' },
        { label: concession.name },
      ]}
    >
      <ConcessionForm
        concession={concession}
        classes={classes}
        feeTypesByClass={feeTypesByClass}
        initialTargets={targets}
        categories={categories}
        prices={prices}
        feeTypeNames={feeTypeNames}
        concessionRules={concessionRules}
        canEdit={canEdit}
      />
    </LedgerScreen>
  );
}
