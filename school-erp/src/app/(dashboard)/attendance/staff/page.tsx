import type { Metadata } from 'next';
import Link from 'next/link';

import { PageHeader } from '@/components/shared/page-header';
import { loadStaffDay, loadStaffMonth } from '@/features/attendance/staff-register';
import { canExport } from '@/lib/auth/permissions';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { schoolToday } from '@/lib/school-time';
import { cn } from '@/lib/utils';

import { StaffDayView } from './staff-day';
import { StaffMonthView } from './staff-month';

export const metadata: Metadata = { title: 'Staff attendance' };

/**
 * Staff attendance.
 *
 * Gated on the `staff` page rather than `attendance`: when a teacher was here
 * is a staff record, and a class teacher who marks the children's register has
 * no business reading the whole staffroom's arrival times. The terminals that
 * feed it live under Attendance, because since 0086 they record children too.
 *
 * Day and month are separate views rather than one screen with a toggle,
 * because they are answering different questions — "who is in today" and "what
 * did March look like" — and are read by different people.
 */
export default async function StaffAttendancePage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; month?: string; view?: string }>;
}) {
  const session = await requirePage('staff');
  const params = await searchParams;
  const view = params.view === 'month' ? 'month' : 'day';

  const [day, month, canEdit] = await Promise.all([
    view === 'day' ? loadStaffDay(params.date) : null,
    view === 'month' ? loadStaffMonth(params.month) : null,
    canEditNow(session, 'staff'),
  ]);

  // A month is the thing somebody wants on paper or in a spreadsheet, so the
  // export gate is read here rather than inside the grid — the grid should not
  // have to know how permissions work to decide whether to draw two buttons.
  const mayExport = canExport({ role: session.role, permissions: session.permissions }, 'staff');

  const tab = (value: 'day' | 'month', label: string, href: string) => (
    <Link
      key={value}
      href={href}
      className={cn(
        'rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
        view === value
          ? 'bg-card text-foreground shadow-sm ring-1 ring-border'
          : 'text-muted-foreground hover:text-foreground',
      )}
    >
      {label}
    </Link>
  );

  return (
    <>
      <PageHeader
        title="Staff attendance"
        description="What the platforms recorded, and what the office says about the days they did not."
        breadcrumbs={[{ label: 'Attendance Register', href: '/attendance' }, { label: 'Staff' }]}
        actions={
          <Link
            href="/attendance/devices"
            className="text-sm font-medium text-primary-strong hover:underline"
          >
            Platforms &amp; PINs
          </Link>
        }
      />

      <div className="mt-6 space-y-5">
        <div className="inline-flex gap-1 rounded-lg bg-muted p-1">
          {tab('day', 'Today', '/attendance/staff')}
          {tab('month', 'Month', '/attendance/staff?view=month')}
        </div>

        {day && <StaffDayView day={day} canEdit={canEdit} today={schoolToday()} />}
        {month && (
          <StaffMonthView
            month={month}
            schoolName={session.school.name}
            canExport={mayExport}
          />
        )}
      </div>
    </>
  );
}
