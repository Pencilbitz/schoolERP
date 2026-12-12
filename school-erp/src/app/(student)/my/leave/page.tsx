import type { Metadata } from 'next';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { Info, UserRoundX } from '@/components/icons';
import { requireStudentPage } from '@/lib/auth/student-session';
import { createClient } from '@/lib/supabase/server';
import { getLeaveDocumentsFor } from '@/features/leave/attachments';
import { LeaveRequestList } from '@/features/student-leave/leave-request-list';
import { getClassTeacher, getMyStudentLeaveRequests } from '@/features/student-leave/queries';

export const metadata: Metadata = { title: 'Leave' };

/**
 * A student's own leave, read-only.
 *
 * Applying happens in the parent portal, not here: a request for a child to
 * miss school is the family's to make, and one screen owning it means the
 * teacher never has to work out which of two logins opened a request.
 */
export default async function StudentPortalLeavePage() {
  const session = await requireStudentPage('parent_leave');

  if (!session.student) {
    return (
      <>
        <PageHeader title="Leave" description="Your leave requests and what the teacher decided." />
        <EmptyState
          icon={UserRoundX}
          title="No student linked to this login"
          description="You are viewing this page as a school admin. Use a parent or student account to see their leave requests."
        />
      </>
    );
  }

  const supabase = await createClient();

  const [requests, classTeacher] = await Promise.all([
    getMyStudentLeaveRequests(supabase, session.student.id),
    getClassTeacher(supabase, session.student.id),
  ]);

  // One query for the whole list, keyed on the request ids.
  const documents = Object.fromEntries(
    await getLeaveDocumentsFor(
      requests.map((row) => row.id),
      'student',
    ),
  );

  return (
    <>
      <PageHeader title="Leave" description="Your leave requests and what the teacher decided." />

      <Card>
        <CardHeader>
          <CardTitle>Your requests</CardTitle>
          <CardDescription>Most recent first.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="flex items-start gap-2 rounded-md bg-info-subtle px-3 py-2 text-sm text-info-strong">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              To ask for leave, a parent applies from the parent portal
              {classTeacher ? `. ${classTeacher.name} decides it as your class teacher.` : '.'}
            </span>
          </p>

          {/* The student is covered by the read policy — `student_leave_is_mine`
              matches on `iam.current_student_id()` — so the papers a parent
              attached are hers to open too. Read-only: a child does not take a
              certificate back off their own application. */}
          <LeaveRequestList
            requests={requests}
            documents={documents}
            surface="portal"
            emptyTitle="No leave requests yet"
            emptyDescription="Once a parent applies, the request and the teacher's answer show up here."
          />
        </CardContent>
      </Card>
    </>
  );
}
