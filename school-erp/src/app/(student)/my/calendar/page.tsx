import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { PortalCalendar } from '@/features/calendar/portal-calendar';
import { cachedPortalCalendar } from '@/features/calendar/portal-cache';
import { getAcademicYear } from '@/lib/academic-year';
import { requireStudentPage } from '@/lib/auth/student-session';
import { schoolToday } from '@/lib/school-time';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Calendar' };

/**
 * The school calendar, for the student's own login.
 *
 * Since 0322 an event can name the classes it is for, so this shows the
 * school-wide entries plus the ones for this student's class. The class has to
 * be looked up rather than read off the session: `StudentPortalSession` carries
 * `section_id` and the class NAME, and a name is not a key — two years' "Grade
 * 5" are two different rows, and matching on the string would show this year's
 * student last year's exam schedule.
 */
export default async function StudentPortalCalendarPage() {
  const session = await requireStudentPage('parent_calendar');

  let classId: string | null = null;
  if (session.student?.section_id) {
    const supabase = await createClient();
    const { data } = await supabase
      .from('sections')
      .select('class_id')
      .eq('id', session.student.section_id)
      .maybeSingle();
    classId = data?.class_id ?? null;
  }

  /*
    The school's calendar, from the cache — see `portal-cache.ts`. A student
    portal has no year switcher, so the year is the school's current one; it is
    in the key regardless, because an entry built for one year must never be
    served to a reader of another.
  */
  const year = await getAcademicYear();
  const series = await cachedPortalCalendar(
    session.schoolId,
    year.selected?.id ?? null,
    classId,
  );

  return (
    <>
      <PageHeader
        title="Calendar"
        description={
          session.student?.class_name
            ? `Holidays, events and closures for the school and for ${session.student.class_name}.`
            : 'Holidays, vacations and school events for this year.'
        }
      />

      {/* The school's day, not the server's — `toISOString()` names yesterday in IST. */}
      <PortalCalendar series={series} today={schoolToday()} />
    </>
  );
}
