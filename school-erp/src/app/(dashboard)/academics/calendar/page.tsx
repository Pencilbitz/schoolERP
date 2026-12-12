import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { CalendarWorkspace } from '@/features/calendar/calendar-workspace';
import { getCalendarLookups, listCalendarSeries } from '@/features/calendar/queries';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'School calendar' };

/**
 * The school year, on one screen.
 *
 * Sits under Academics rather than Settings because it is not configuration a
 * school does once: the office adds to it all year, and a screen people visit
 * weekly does not belong three clicks deep behind the bell schedule. Settings →
 * Periods & calendar keeps the two things that ARE set up once — the periods
 * and the working week — and points here for the rest.
 */
export default async function SchoolCalendarPage() {
  const session = await requirePage('timetable');

  const [series, lookups] = await Promise.all([listCalendarSeries(), getCalendarLookups()]);

  return (
    <>
      {/*
        The Academics module menu is a nav GROUP, and a group's own page is
        served at `/settings/<slug>` (see `lib/navigation`). `/academics` is not
        a route, so a breadcrumb pointing there is a dead link.
      */}
      <PageHeader
        title="School calendar"
        description="See holidays, exams, sports days, meetings and events for the school, class or department. Attendance is left out on days marked as school closures."
        breadcrumbs={[
          { label: 'Academics', href: '/settings/academics' },
          { label: 'School calendar' },
        ]}
      />

      <CalendarWorkspace
        series={series}
        lookups={lookups}
        canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'timetable')}
      />
    </>
  );
}
