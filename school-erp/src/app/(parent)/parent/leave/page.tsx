import type { Metadata } from 'next';

import { CalendarClock, CircleCheck, CircleX } from '@/components/icons';
import { MetricTile } from '@/components/dashboard/metric-tile';
import { PageHeader } from '@/components/shared/page-header';
import { requireParentPage, sessionCan } from '@/lib/auth/parent-session';
import { getLeaveDocumentsFor } from '@/features/leave/attachments';
import { ChildLeavePanel, type ChildLeaveRequest } from '@/features/parents/child-leave-panel';
import { PreviewNotice } from '@/features/parents/portal-states';
import { createClient } from '@/lib/supabase/server';
import { fullName } from '@/lib/format';
import { schoolToday } from '@/lib/school-time';

export const metadata: Metadata = { title: 'Leave' };

/**
 * The one screen a family applies for leave from.
 *
 * The student portal shows the same requests read-only and the office logs one
 * from the student's record — but a request that a family opens starts here, so
 * there is a single place to look when a parent asks "did it go through?".
 */
export default async function ParentLeavePage() {
  const session = await requireParentPage('parent_leave');
  const child = session.activeChild;

  if (!child) {
    return (
      <>
        <PageHeader title="Leave" description="Apply for your child's leave and see the answer." />
        <PreviewNotice what="leave" />
      </>
    );
  }

  const supabase = await createClient();

  const [{ data: requests }, { data: teacher }] = await Promise.all([
    supabase
      .from('student_leave_requests')
      .select('id, leave_type, start_date, end_date, days, reason, status, decision_note, created_at')
      .eq('student_id', child.id)
      .order('created_at', { ascending: false }),
    // Through the definer function (0095), not a read of `sections`: a parent
    // holds no grant on that table, so a direct read is empty every time and
    // the card would say "no class teacher" for every section that has one.
    supabase.rpc('class_teacher_for_student', { p_student_id: child.id }).maybeSingle(),
  ]);

  // One query for every request on screen rather than one per row. A family
  // with a year of history has a dozen, and a paper-clip is not worth a dozen
  // round trips.
  const documents = Object.fromEntries(
    await getLeaveDocumentsFor(
      (requests ?? []).map((row) => row.id),
      'student',
    ),
  );

  const count = (status: string) =>
    (requests ?? []).filter((row) => row.status === status).length;
  /* Cancelled and withdrawn requests are counted by neither: a day the family
     took back is not a day the school granted. */
  const days = (status: string) =>
    (requests ?? [])
      .filter((row) => row.status === status)
      .reduce((sum, row) => sum + Number(row.days ?? 0), 0);

  return (
    <>
      <PageHeader
        title="Leave"
        description={
          session.isReadOnlyYear
            ? `${child.first_name}'s leave for that year, and what the class teacher decided.`
            : `Apply for ${child.first_name}'s leave, and see what the class teacher decided.`
        }
      />
      {/* The three answers a request can come back with, counted — the same
          figure row the staff leave screens open with. Days rather than
          requests: a family thinks in days off school, and one request for a
          week is not the same as five for a day.

          Two up on a phone, three from `sm`. Stacked one per row these three
          pushed the apply form — the only thing on this page a family can act
          on — most of a screen down. */}
      {(requests ?? []).length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
          <MetricTile
            label="Days approved"
            value={days('approved')}
            hint={`${count('approved')} request${count('approved') === 1 ? '' : 's'} granted`}
            icon={CircleCheck}
            tone="success"
            index={0}
          />
          <MetricTile
            label="Awaiting a decision"
            value={count('pending')}
            hint={
              count('pending') === 0
                ? 'Nothing with the class teacher'
                : 'With the class teacher now'
            }
            icon={CalendarClock}
            tone={count('pending') > 0 ? 'primary' : 'neutral'}
            index={1}
          />
          <MetricTile
            label="Not granted"
            value={count('rejected')}
            hint={
              count('rejected') === 0
                ? 'Nothing has been refused'
                : 'The teacher gave a reason on each'
            }
            icon={CircleX}
            tone={count('rejected') > 0 ? 'destructive' : 'neutral'}
            index={2}
          />
        </div>
      )}

      <ChildLeavePanel
        schoolId={session.schoolId}
        documents={documents}
        childName={child.first_name}
        classTeacherName={
          teacher ? fullName(teacher.first_name, teacher.last_name) : null
        }
        requests={(requests ?? []) as ChildLeaveRequest[]}
        /*
          Not in a year the family is only reading. `applyStudentLeave` already
          refuses one — but the banner above this page promises the year cannot
          be acted on, and a form rendered under that promise is the page
          arguing with itself. `ChildLeavePanel` gives the request list the full
          width when this is false, so what remains is the history, which is
          exactly what another year has to offer.
        */
        canApply={sessionCan(session, 'parent_leave', 'edit') && !session.isReadOnlyYear}
        /*
          The school's today, not the browser's. The panel uses it to fill the
          quick-pick chips and to say whether an approved request is running now
          — and a parent reading this from another timezone would otherwise get
          "tomorrow" meaning a day the school has already had.
        */
        today={schoolToday()}
      />
    </>
  );
}
