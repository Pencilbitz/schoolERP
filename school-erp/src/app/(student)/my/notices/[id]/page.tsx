import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { ArrowLeft } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { ageOf, describeWhen } from '../notice-when';
import { NoticeMarkRead } from '../notice-mark-read';
import { NoticePost } from '../notice-post';
import {
  STUDENT_AUDIENCE_LABEL,
  portalNoticeItems,
} from '@/features/communication/portal-notice-items';
import { getAcademicYear } from '@/lib/academic-year';
import { requireStudentPage } from '@/lib/auth/student-session';
import { schoolToday } from '@/lib/school-time';

export const metadata: Metadata = { title: 'Notice' };

/**
 * One notice, opened as a post — where a push notification lands. Looked up on
 * this student's own board, so it can only show what the board would.
 */
export default async function MyNoticePage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireStudentPage('parent_notices');
  const { id } = await params;
  if (!session.student) notFound();

  const year = await getAcademicYear();
  const items = await portalNoticeItems({
    schoolId: session.schoolId,
    academicYearId: year.selected?.id ?? null,
    classId: null,
    sectionId: session.student.section_id,
    audienceLabels: STUDENT_AUDIENCE_LABEL,
  });

  const notice = items.find((item) => item.id === id);
  if (!notice) notFound();

  const today = schoolToday();

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Button asChild variant="ghost" size="sm" className="-ml-2">
        <Link href="/my/notices">
          <ArrowLeft className="size-4" aria-hidden />
          All notices
        </Link>
      </Button>
      <NoticeMarkRead id={notice.id} read={notice.read} />
      <NoticePost notice={notice} when={describeWhen(notice, ageOf(notice, today))} />
    </div>
  );
}
