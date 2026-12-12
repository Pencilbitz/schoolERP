import type { Metadata } from 'next';

import { Megaphone } from '@/components/icons';
import { EmptyState } from '@/components/shared/states';
import { NoticeList } from './notice-list';
import { schoolToday } from '@/lib/school-time';
import {
  STUDENT_AUDIENCE_LABEL,
  portalNoticeItems,
} from '@/features/communication/portal-notice-items';
import { getAcademicYear } from '@/lib/academic-year';
import { requireStudentPage } from '@/lib/auth/student-session';

export const metadata: Metadata = { title: 'Notices' };

/**
 * The notice board — CM-3.
 *
 * The `notice` channel has existed since 0008 and reached nobody: it is not
 * delivered anywhere (correctly — it is a board) and until 0117 it was not
 * readable anywhere either. This is the board.
 *
 * There is no audience check below. 0117 put it in the SELECT policy, so this
 * query returns what this family may read and nothing else.
 */

export default async function MyNoticesPage() {
  const session = await requireStudentPage('parent_notices');

  if (!session.student) {
    return (
      <EmptyState
        icon={Megaphone}
        title="No student is linked to this login"
        description="Sign in with your parent or student account to see notices."
      />
    );
  }

  const year = await getAcademicYear();

  /* A student session carries a section and not a class; 0451 lets the board
     work the class out in SQL. Board, receipts, files and likes come from
     `portalNoticeItems`, shared with the detail page. */
  const items = await portalNoticeItems({
    schoolId: session.schoolId,
    academicYearId: year.selected?.id ?? null,
    classId: null,
    sectionId: session.student.section_id,
    audienceLabels: STUDENT_AUDIENCE_LABEL,
  });

  if (items.length === 0) {
    return (
      <EmptyState
        icon={Megaphone}
        title="Nothing on the board"
        description="Notices from the school appear here."
      />
    );
  }

  return <NoticeList notices={items} today={schoolToday()} basePath="/my/notices" />;
}
