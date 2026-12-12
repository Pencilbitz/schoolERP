import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { ArrowLeft } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { ageOf, describeWhen } from '@/app/(student)/my/notices/notice-when';
import { NoticeMarkRead } from '@/app/(student)/my/notices/notice-mark-read';
import { NoticePost } from '@/app/(student)/my/notices/notice-post';
import { noticeBoardScopeForChild } from '@/app/(parent)/parent/notices/notice-scope';
import {
  PARENT_AUDIENCE_LABEL,
  portalNoticeItems,
} from '@/features/communication/portal-notice-items';
import { requireParentPage } from '@/lib/auth/parent-session';
import { schoolToday } from '@/lib/school-time';

export const metadata: Metadata = { title: 'Notice' };

/**
 * One notice, opened as a post — where a push notification lands.
 *
 * Looked up on THIS family's board rather than by id alone, so the page can
 * only ever show a notice the board would have shown: the same classroom
 * scoping (`notice-scope.ts`), and a 404 for anything else — "that exists but
 * is not yours" would itself be a disclosure.
 */
export default async function ParentNoticePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireParentPage('parent_notices');
  const { id } = await params;

  const scope = noticeBoardScopeForChild(session.activeChild);
  const items = await portalNoticeItems({
    schoolId: session.schoolId,
    academicYearId: session.activeYear?.id ?? null,
    classId: scope.classId,
    sectionId: scope.sectionId,
    audienceLabels: PARENT_AUDIENCE_LABEL,
  });

  const notice = items.find((item) => item.id === id);
  if (!notice) notFound();

  const today = schoolToday();

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Button asChild variant="ghost" size="sm" className="-ml-2">
        <Link href="/parent/notices">
          <ArrowLeft className="size-4" aria-hidden />
          All notices
        </Link>
      </Button>
      <NoticeMarkRead id={notice.id} read={notice.read} />
      <NoticePost notice={notice} when={describeWhen(notice, ageOf(notice, today))} />
    </div>
  );
}
