import type { Metadata } from 'next';

import { Megaphone } from '@/components/icons';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { NoticeList } from '@/app/(student)/my/notices/notice-list';
import {
  PARENT_AUDIENCE_LABEL,
  portalNoticeItems,
} from '@/features/communication/portal-notice-items';
import { requireParentPage } from '@/lib/auth/parent-session';
import { schoolToday } from '@/lib/school-time';
import { noticeBoardScopeForChild } from '@/app/(parent)/parent/notices/notice-scope';

export const metadata: Metadata = { title: 'Notices' };

/**
 * The notice board, for a parent.
 *
 * `NoticeList` is reused from the student portal unchanged — it is the same
 * board, the same read receipts and the same self-marking behaviour; only the
 * word for "your class" differs, and that is decided here rather than by a prop
 * on the component.
 *
 * ── What decides which notices appear ──────────────────────────────────────
 * The ACTIVE child's class — see `noticeBoardScopeForChild`, which is the one
 * place that rule is written down and the thing to read before changing any of
 * this.
 *
 * This comment used to say "there is no audience filter below; 0117 put it in
 * the SELECT policy, so this query returns what this family may read and nothing
 * else". That stopped being true when the board moved to `portal_notice_board`
 * (0450/0451): the policy is still there, but it is now a CEILING — its class arm
 * is `any (iam.guardian_student_ids())`, every child of this guardian — and the
 * narrowing to one classroom is done here, by the ids this page passes. Leaving
 * the old sentence up made the scoping look like somebody else's business and is
 * how the phone app came to show two siblings' boards merged into one.
 */
export default async function ParentNoticesPage() {
  const session = await requireParentPage('parent_notices');

  /* One classroom, named by the one function that decides which — see
     `notice-scope.ts`. The board, the receipts, the files and the likes are
     put together by `portalNoticeItems`, shared with the detail page. */
  const scope = noticeBoardScopeForChild(session.activeChild);

  const items = await portalNoticeItems({
    schoolId: session.schoolId,
    academicYearId: session.activeYear?.id ?? null,
    classId: scope.classId,
    sectionId: scope.sectionId,
    audienceLabels: PARENT_AUDIENCE_LABEL,
  });

  return (
    <>
      <PageHeader
        title="Notices"
        description="Read school notices. New notices are at the top."
      />
      {items.length === 0 ? (
        <EmptyState
          icon={Megaphone}
          title="No messages yet"
          description="School notices show up here when the school sends them."
        />
      ) : (
        /*
          No figure row.

          It was two `MetricTile`s — "On the board 2" and "Unread 0" — and both
          were answering questions the board itself answers better. The count
          is the length of a list the reader is looking at; "unread" is already
          said per row, on the row, by the badge. And the unread tile carried a
          green "You are up to date" above a board whose newest item was six
          weeks old, which is the most confident false impression this page was
          giving: it is not wrong about the read receipts, it is wrong about
          what a parent takes from them.
        */
        <NoticeList notices={items} today={schoolToday()} basePath="/parent/notices" />
      )}
    </>
  );
}
