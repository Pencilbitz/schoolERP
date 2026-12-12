import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { DueDateHistory } from '@/features/fees/due-date-history';
import { FeeScheduleForm } from '@/features/fees/fee-schedule-form';
import { loadFeeScheduleEditor } from '@/features/fees/schedule-data';
import { LedgerScreen } from '@/features/fees/ui';

export const metadata: Metadata = { title: 'Fee schedule' };

export default async function FeeSchedulePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const {
    schedule,
    installments,
    classes,
    sessionId,
    sessionName,
    sessionStart,
    sessionEnd,
    mappedClassIds,
    pricedInstallmentIds,
    collectedByInstallment,
    dueDateChanges,
    canEdit,
  } = await loadFeeScheduleEditor(id);

  if (!schedule) notFound();

  return (
    <LedgerScreen
      eyebrow="Fees"
      title={schedule.name}
      description="An instalment plan, showing when each part is due and the period it covers."
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Fee schedules', href: '/fees/schedules' },
        { label: schedule.name },
      ]}
    >
      <FeeScheduleForm
        scheduleId={schedule.id}
        defaults={{
          name: schedule.name,
          description: schedule.description ?? '',
          is_active: schedule.is_active,
        }}
        installments={installments}
        classes={classes}
        sessionId={sessionId}
        sessionName={sessionName}
        sessionStart={sessionStart}
        sessionEnd={sessionEnd}
        mappedClassIds={mappedClassIds}
        pricedInstallmentIds={pricedInstallmentIds}
        collectedByInstallment={collectedByInstallment}
        canEdit={canEdit}
      />

      {/* Under the editor, not beside it. The dates are what a reader came for;
          the history is what they reach for once one of them looks wrong, and
          putting it above would make every visit scroll past a register that is
          usually empty. */}
      <div className="mt-6">
        <DueDateHistory changes={dueDateChanges} />
      </div>
    </LedgerScreen>
  );
}
