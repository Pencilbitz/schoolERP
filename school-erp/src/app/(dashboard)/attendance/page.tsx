import type { Metadata } from 'next';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { getAcademicYear } from '@/lib/academic-year';
import { can } from '@/lib/auth/permissions';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { schoolToday } from '@/lib/school-time';
import { createClient } from '@/lib/supabase/server';
import { STATUS_TYPE_COLUMNS, toCustomStatus } from '@/features/attendance/status-types';
import { MarkAttendance } from './mark-attendance';

export const metadata: Metadata = { title: 'Attendance Register' };

export default async function AttendancePage({
  searchParams,
}: {
  /**
   * `?class=` and `?section=` name the register to open on.
   *
   * The attendance dashboard's "Registers still to be taken" panel hangs every
   * blank and part-done row off `/attendance?class=7-B&section=A`, and this
   * page used to take no search parameters at all — so clicking "7-B · nothing
   * marked" opened whichever class sorted first with its roll loaded and
   * everybody defaulted to present. One Save and the WRONG class had a
   * fabricated full-attendance day while 7-B was still blank.
   *
   * They are matched by class NAME, because the name is what the register's
   * own select writes and what the dashboard counts by.
   */
  searchParams: Promise<{ class?: string; section?: string }>;
}) {
  const session = await requirePage('attendance');
  const params = await searchParams;
  const year = await getAcademicYear();
  const supabase = await createClient();

  // The register follows the sidebar's year. Marking a register in a year that
  // has closed is refused by `requirePage`, so the screen shows it read-only
  // rather than letting someone fill in a day that will not save.
  const activeSession = year.selected;

  if (!activeSession) {
    return (
      <>
        <PageHeader title="Attendance Register" />
        <EmptyState
          title="Create an academic session first"
          description="Attendance is recorded against an academic year, class and section."
          action={
            <Button asChild>
              <Link href="/settings/academic-sessions">Go to academic sessions</Link>
            </Button>
          }
        />
      </>
    );
  }

  /**
   * The staffroom tab is gated on `staff`, not on `attendance` — the same split
   * the dedicated staff screen has always used. When a teacher arrived is a
   * staff record, and the class teacher who marks the children's register has
   * no business reading the staffroom's arrival times. A role without the grant
   * simply never sees the tab, and the server actions behind it refuse it again
   * on their own account.
   */
  const access = { role: session.role, permissions: session.permissions };
  const showStaff = can(access, 'staff');

  /*
   * The school's own statuses for each register (0627), archived ones too: a
   * day already marked "On Duty" must still say so after the status is
   * retired. The registers offer only the active ones. The staff list is read
   * only for somebody who will see the staff tab — its row security would
   * answer nothing to anybody else anyway.
   */
  const [{ data: classes }, { data: sections }, { data: studentTypes }, { data: staffTypes }] =
    await Promise.all([
      supabase
        .from('classes')
        .select('id, name')
        .eq('academic_session_id', activeSession.id)
        .order('sort_order')
        .order('name'),
      supabase.from('sections').select('class_id, name').order('sort_order').order('name'),
      supabase
        .from('student_attendance_status_types')
        .select(STATUS_TYPE_COLUMNS)
        .order('sort_order')
        .order('name'),
      showStaff
        ? supabase
            .from('staff_attendance_status_types')
            .select(STATUS_TYPE_COLUMNS)
            .order('sort_order')
            .order('name')
        : Promise.resolve({ data: [] }),
    ]);

  const classNameById = new Map((classes ?? []).map((c) => [c.id, c.name]));
  const sectionsByClass: Record<string, string[]> = {};
  for (const section of sections ?? []) {
    const className = classNameById.get(section.class_id);
    if (!className) continue;
    (sectionsByClass[className] ??= []).push(section.name);
  }

  /*
   * A requested class is honoured only if this year actually has it, and a
   * requested section only if it belongs to that class. A link carried over
   * from another year — or hand-edited — otherwise seeds the register with a
   * class whose roll will never load, which looks like an empty class rather
   * than a bad link.
   */
  const requestedClass =
    params.class && (classes ?? []).some((c) => c.name === params.class) ? params.class : null;
  const requestedSection =
    requestedClass && params.section && sectionsByClass[requestedClass]?.includes(params.section)
      ? params.section
      : null;

  return (
    <>
      <PageHeader
        title="Attendance Register"
        description={
          year.isHistorical
            ? `${activeSession.name} has closed. Its registers can be read and printed, but not changed.`
            : `The daily register for ${activeSession.name} — children and staff. Re-marking a day corrects the existing entries.`
        }
        actions={
          <Link
            href="/attendance/reports/register"
            className="text-sm font-medium text-primary-strong hover:underline"
          >
            Monthly register
          </Link>
        }
      />

      <div className="mt-6">
        <MarkAttendance
          sessionId={activeSession.id}
          sessionName={activeSession.name}
          classes={(classes ?? []).map((c) => c.name)}
          sectionsByClass={sectionsByClass}
          canEditStudents={await canEditNow(session, 'attendance')}
          showStaff={showStaff}
          canEditStaff={showStaff && (await canEditNow(session, 'staff'))}
          today={schoolToday()}
          initialClass={requestedClass}
          initialSection={requestedSection}
          studentStatusTypes={(studentTypes ?? []).map(toCustomStatus)}
          staffStatusTypes={(staffTypes ?? []).map(toCustomStatus)}
        />
      </div>
    </>
  );
}
