import type { Metadata } from 'next';

import { ShieldCheck } from '@/components/icons';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { canApprove, canEdit } from '@/lib/auth/permissions';
import { requireTenant } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { getLeaveDocumentsFor } from '@/features/leave/attachments';
import { getMyStaffId } from '@/features/leave/queries';
import { StudentLeaveApprovals } from '@/features/student-leave/student-leave-approvals';
import {
  getAllPendingStudentRequests,
  getStudentRequestsAwaitingMe,
} from '@/features/student-leave/queries';

export const metadata: Metadata = { title: 'Student leave approvals' };

function SectionHeading({ title, hint, count }: { title: string; hint: string; count: number }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <div>
        <h2 className="text-sm font-semibold tracking-tight">{title}</h2>
        <p className="text-sm text-muted-foreground">{hint}</p>
      </div>
      <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium tabular-nums text-muted-foreground">
        {count} waiting
      </span>
    </div>
  );
}

/**
 * ── Why this page does not sit behind `student_leave` ────────────────────────
 * Because deciding the leave of the class you are class teacher OF is not
 * administering the student-leave module, and the two were conflated here until
 * 2026-11-24.
 *
 * `requirePage('student_leave')` guarded the whole route. `starting_role_grants()`
 * (0482) does not give that key to a Teacher — verified on DEMO: Farida Qureshi
 * is the class teacher named on her section's requests and holds no
 * `student_leave`, no `students` and no `leave_management` grant at all. So the
 * one person the request was routed to could not open the queue it was waiting
 * in, which is the same wall 0585 built `leave_queue_students` to get around on
 * the phone.
 *
 * It matters more now that a family can attach a certificate: the document is
 * the basis of the decision, and the decider could not reach the screen it is
 * on.
 *
 * Nothing is widened. `student_leave_requests_select` already lets the named
 * class teacher read her own rows (`class_teacher_id = iam.current_staff_id()`),
 * `decide_student_leave` re-checks the same thing and raises "Only the class
 * teacher, or HR, can decide this request", and the school-wide section below
 * still requires the key. What this page now decides is WHAT IS ON IT.
 */
export default async function StudentLeaveApprovalsPage() {
  const session = await requireTenant();
  const supabase = await createClient();

  // Through 0583's definer, not the `staff` table: `staff_select` wants the
  // `staff` page key, so a class teacher reading her OWN row gets null — and
  // that null was then read as "no queue", which is how a teacher with eight
  // waiting requests saw an empty screen.
  const myStaffId = await getMyStaffId(supabase);

  const ctx = { role: session.role, permissions: session.permissions };
  const isOverride = canEdit(ctx, 'student_leave') || canApprove(ctx, 'student_leave');

  const [mine, all] = await Promise.all([
    myStaffId ? getStudentRequestsAwaitingMe(supabase, myStaffId) : Promise.resolve([]),
    isOverride ? getAllPendingStudentRequests(supabase) : Promise.resolve([]),
  ]);

  const mineIds = new Set(mine.map((row) => row.id));
  const others = all.filter((row) => !mineIds.has(row.id));

  // Both sections in one query. A certificate is usually the basis of the
  // decision, so it is fetched with the queue rather than on opening a row.
  const documents = Object.fromEntries(
    await getLeaveDocumentsFor([...mine, ...others].map((row) => row.id), 'student'),
  );

  return (
    <>
      <PageHeader
        title="Leave approvals"
        description="Requests waiting for a decision. Approving one also marks attendance as leave for those dates."
        breadcrumbs={[
          { label: 'Student Hub', href: '/students' },
          { label: 'Student leave', href: '/students/leave' },
          { label: 'Approvals' },
        ]}
      />

      {mine.length === 0 && others.length === 0 ? (
        <EmptyState
          icon={ShieldCheck}
          title="Nothing waiting for a decision"
          description="Requests come here when a family applies for leave for a student in a section you teach or look after."
        />
      ) : (
        <div className="space-y-6">
          {mine.length > 0 && (
            <section className="space-y-3">
              <SectionHeading
                title="Your sections"
                hint="You are the class teacher for these students."
                count={mine.length}
              />
              <StudentLeaveApprovals rows={mine} documents={documents} />
            </section>
          )}

          {others.length > 0 && (
            <section className="space-y-3">
              <SectionHeading
                title="Everyone else"
                hint="Other school requests still waiting for a decision. You can decide them here."
                count={others.length}
              />
              <StudentLeaveApprovals rows={others} documents={documents} />
            </section>
          )}
        </div>
      )}
    </>
  );
}
