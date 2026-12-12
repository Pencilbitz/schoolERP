import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Archive } from '@/components/icon-set';

import { FeeTypeForm } from '@/features/fees/fee-type-form';
import { loadFeeTypeEditor } from '@/features/fees/editor-data';
import { LedgerScreen } from '@/features/fees/ui';

export const metadata: Metadata = { title: 'Fee type' };

export default async function FeeTypePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const {
    feeType,
    classes,
    categories,
    ledgers,
    sessionId,
    mappedClassIds,
    mappedCategoryIds,
    takingUp,
    raised,
    collected,
    lockedClassIds,
    lockedCategoryIds,
    canEdit,
  } = await loadFeeTypeEditor(id);

  if (!feeType) notFound();

  return (
    <LedgerScreen
      eyebrow="Fees"
      title={feeType.name}
      description="A head you charge under. Its nature and the rules below decide who it reaches."
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Fee types', href: '/fees/types' },
        { label: feeType.name },
      ]}
      /*
       * Retired used to be the second half of the description, in the same grey
       * as the sentence that is on every fee type. It is not a description — it
       * is the state of the record you are looking at, and it changes what every
       * control below it will do. A banner is where this product puts that.
       */
      banner={
        feeType.archived_at && (
          <div className="mb-4 flex items-start gap-3 rounded-lg border border-border bg-muted/50 px-4 py-3 text-sm">
            <Archive className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <p className="text-muted-foreground">
              <strong className="font-semibold text-foreground">This head is retired.</strong> It
              bills nothing and is off every picker, price grid and counter — the receipts already
              written under it are untouched. Changes saved here take effect if it is restored.
            </p>
          </div>
        )
      }
    >
      <FeeTypeForm
        feeType={feeType}
        classes={classes}
        categories={categories}
        ledgers={ledgers}
        sessionId={sessionId}
        mappedClassIds={mappedClassIds}
        mappedCategoryIds={mappedCategoryIds}
        takingUp={takingUp}
        raised={raised}
        collected={collected}
        lockedClassIds={lockedClassIds}
        lockedCategoryIds={lockedCategoryIds}
        canEdit={canEdit}
      />
    </LedgerScreen>
  );
}
