import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { getStudentFamilyBoard } from '@/features/students/family/queries';
import { StudentFamilyWorkspace } from './student-family-workspace';

export const metadata: Metadata = { title: 'Siblings & staff children' };

/**
 * The families behind the children already on the roll.
 *
 * The admission board (0259) answers this for applicants, and applicants are
 * only some of the school. A child typed straight into the student list, four
 * hundred uploaded from a spreadsheet, or a whole roll carried over when the
 * school went live never touched an admission record — so the sibling
 * concession, the one-challan-per-family rule and the "do not put this child in
 * their mother's section" rule have nothing to hang on.
 *
 * This is the same table, the same two kinds and the same two answers, asked
 * about `students` instead (0260).
 */
export default async function StudentFamilyPage() {
  const session = await requirePage('students');
  const board = await getStudentFamilyBoard();

  const editable = canEdit({ role: session.role, permissions: session.permissions }, 'students');

  const waiting =
    board.siblings.filter((row) => !row.decision).length +
    board.staffChildren.filter((row) => !row.decision).length;

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumbs={[{ label: 'Student Hub', href: '/students' }, { label: 'Siblings & staff children' }]}
        title="Siblings & staff children"
        description="Enrolled children whose family is already known to the school, such as a brother or sister in another class, or a parent on the staff. The system matches them on the parents' names, mobile number and email. A staff member then confirms the match."
        badge={
          waiting > 0 ? (
            <span className="rounded-full bg-info-subtle px-2 py-0.5 text-xs font-medium text-info-strong">
              {waiting} to answer
            </span>
          ) : undefined
        }
      />

      <StudentFamilyWorkspace board={board} canEdit={editable} />
    </div>
  );
}
