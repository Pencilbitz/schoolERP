import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import {
  getWorkingDays,
  listHolidays,
  listPeriods,
} from '@/features/academic-setup/queries';
import { CalendarWorkspace } from './calendar-workspace';

export const metadata: Metadata = { title: 'Periods & calendar' };

export default async function CalendarPage() {
  const session = await requirePage('timetable');

  const [periods, workingDays, holidays] = await Promise.all([
    listPeriods(),
    getWorkingDays(),
    listHolidays(),
  ]);

  return (
    <>
      <PageHeader
        title="Periods & calendar"
        description="The daily bell schedule and which weekdays the school runs. Holidays and events live on the school calendar."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Periods & calendar' }]}
      />

      <CalendarWorkspace
        periods={periods}
        workingDays={workingDays}
        holidays={holidays}
        canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'timetable')}
      />
    </>
  );
}
