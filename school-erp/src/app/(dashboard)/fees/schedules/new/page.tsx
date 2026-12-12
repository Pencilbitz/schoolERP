import type { Metadata } from 'next';

import { FeeScheduleForm } from '@/features/fees/fee-schedule-form';
import { loadFeeScheduleEditor } from '@/features/fees/schedule-data';
import { LedgerScreen } from '@/features/fees/ui';

export const metadata: Metadata = { title: 'New fee schedule' };

export default async function NewFeeSchedulePage() {
  const { classes, sessionId, sessionName, sessionStart, sessionEnd, canEdit } =
    await loadFeeScheduleEditor(null);

  return (
    <LedgerScreen
      eyebrow="Fees"
      title="New fee schedule"
      description="An instalment plan, showing when each part is due and the period it covers."
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Fee schedules', href: '/fees/schedules' },
        { label: 'New' },
      ]}
    >
      <FeeScheduleForm
        scheduleId={null}
        defaults={{ name: '', description: '', is_active: true }}
        installments={[]}
        classes={classes}
        sessionId={sessionId}
        sessionName={sessionName}
        sessionStart={sessionStart}
        sessionEnd={sessionEnd}
        mappedClassIds={[]}
        pricedInstallmentIds={[]}
        collectedByInstallment={{}}
        canEdit={canEdit}
      />
    </LedgerScreen>
  );
}
