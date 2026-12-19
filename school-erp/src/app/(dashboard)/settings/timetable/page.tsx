import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { CalendarClock } from '@/components/icons';
import { getAcademicYear } from '@/lib/academic-year';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import {
  getTimetable,
  getWorkingDays,
  listClasses,
  listPeriods,
  listSections,
  listSubjects,
  listTeachers,
} from '@/features/academic-setup/queries';
import { TimetableWorkspace } from './timetable-workspace';

export const metadata: Metadata = { title: 'Timetable' };

export default async function TimetablePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePage('timetable');
  const params = await searchParams;

  const [periods, allClasses, allSections, subjects, teachers, workingDays, year] = await Promise.all([
    listPeriods(),
    listClasses(),
    listSections(),
    listSubjects(),
    listTeachers(),
    getWorkingDays(),
    getAcademicYear(),
  ]);

  // Both lists are every year's, so "Nursery A" appeared once per year with
  // nothing to say whose timetable was being edited.
  const yearId = year.selected?.id ?? null;
  const classes = yearId
    ? allClasses.filter((row) => row.academic_session_id === yearId)
    : allClasses;
  // Class by class, in the school's own order.
  const sections = classes.flatMap((cls) => allSections.filter((row) => row.class_id === cls.id));

  const requested = Array.isArray(params.section) ? params.section[0] : params.section;
  const selectedSectionId = sections.some((s) => s.id === requested)
    ? (requested as string)
    : sections[0]?.id;

  // Only fetch a grid once there is something to hang it on.
  const entries = selectedSectionId ? await getTimetable(selectedSectionId) : [];

  const header = (
    <PageHeader
      title="Timetable"
      description="Make a weekly timetable for each section. A teacher can teach only one class in a period. The site checks this even when two people edit the timetable at the same time."
      breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Timetable' }]}
    />
  );

  if (periods.length === 0 || sections.length === 0) {
    return (
      <>
        {header}
        <EmptyState
          icon={CalendarClock}
          title={periods.length === 0 ? 'No periods defined' : 'No sections yet'}
          description={
            periods.length === 0
              ? 'Set the times for each period first. Go to Settings → Periods & calendar.'
              : 'Add classes and sections first. Go to Settings → Classes & Sections. Then make the timetable.'
          }
        />
      </>
    );
  }

  return (
    <>
      {header}
      <TimetableWorkspace
        periods={periods}
        classes={classes}
        sections={sections}
        subjects={subjects}
        teachers={teachers}
        workingDays={workingDays}
        entries={entries}
        selectedSectionId={selectedSectionId ?? ''}
        canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'timetable')}
      />
    </>
  );
}
