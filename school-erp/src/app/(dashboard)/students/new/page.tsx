import type { Metadata } from 'next';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { requireWritablePage } from '@/lib/auth/session';
import { getStudentFormOptions } from '@/features/students/queries';
import { getDirectEnrolNotice } from '@/features/students/direct-enrol';
import { DirectEnrolGate } from '@/features/students/direct-enrol-dialog';
import { StudentForm } from '@/features/students/student-form';

export const metadata: Metadata = { title: 'Add student' };

const CRUMBS = [{ label: 'Student Hub', href: '/students' }, { label: 'Add student' }];

export default async function NewStudentPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { year, yearClosed } = await requireWritablePage('students');

  // A closed year is explained here rather than redirected away from. The
  // redirect was the first instinct and the wrong one: this route streams, so
  // Next answers with a meta refresh instead of a 307 and the user watches a
  // blank page for a second before being moved. This renders at once and says
  // what to do.
  if (yearClosed) {
    return (
      <>
        <PageHeader title="Add student" breadcrumbs={CRUMBS} />
        <EmptyState
          title={`${year?.selected?.name ?? 'This year'} has closed`}
          description="To add a student, select the current school year in the side menu. Go back to see this year’s student list."
          action={
            <Button asChild variant="outline">
              <Link href="/students">Back to the roll</Link>
            </Button>
          }
        />
      </>
    );
  }

  /**
   * Was the desk-or-form question already answered?
   *
   * `?direct=1` is set by the Student Hub's own button, which asks before it
   * navigates. Every other arrival — the admin dashboard's quick path, the
   * students dashboard, a bookmark, a link pasted into a message — reaches the
   * form without having been asked, and is asked here. The notice answers
   * `ask: false` by itself for a school that does not run admissions.
   */
  const acknowledged = (await searchParams).direct === '1';
  const [options, directEnrol] = await Promise.all([
    getStudentFormOptions(),
    acknowledged ? null : getDirectEnrolNotice(),
  ]);

  return (
    <>
      <PageHeader
        title="Add student"
        description="Enrol a student directly. Confirming an admission creates one of these automatically."
        breadcrumbs={CRUMBS}
      />
      {directEnrol && <DirectEnrolGate notice={directEnrol} />}
      <StudentForm student={null} canEdit {...options} />
    </>
  );
}
