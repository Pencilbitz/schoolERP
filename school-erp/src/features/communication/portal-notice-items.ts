import 'server-only';

import type { NoticeItem } from '@/app/(student)/my/notices/notice-list';
import {
  cachedNoticeBoard,
  signBoardAttachments,
} from '@/features/communication/portal-notices-cache';
import { loadNoticeEngagement, NO_ENGAGEMENT } from '@/features/communication/notice-engagement';
import { createClient } from '@/lib/supabase/server';

/** Who else got it, in the parent portal's words. */
export const PARENT_AUDIENCE_LABEL: Record<string, string> = {
  all: 'Sent to everyone at the school',
  students: 'Sent to students',
  parents: 'Sent to all parents',
  staff: 'Sent to school staff',
  class: "Sent to your child's class",
};

/** The same, in the student portal's words. */
export const STUDENT_AUDIENCE_LABEL: Record<string, string> = {
  all: 'Whole school',
  students: 'Students',
  parents: 'Parents',
  staff: 'Staff',
  class: 'Your class',
};

/**
 * The school-local DATE a notice was sent — 'YYYY-MM-DD', never a time.
 *
 * `sent_at` is an instant and nothing in this deployment sets TZ, so it is
 * pinned to Asia/Kolkata here, on the server, so the board states one date
 * everywhere (a developer's machine and Vercel used to disagree by a day).
 */
export function sentOnSchoolDate(sentAt: string | null): string | null {
  if (!sentAt) return null;
  const at = Date.parse(sentAt);
  if (Number.isNaN(at)) return null;
  return new Date(at).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

/**
 * One classroom's notice board, ready to draw, for the reader in front of us.
 *
 * Shared by `/parent/notices`, `/my/notices` and both of their detail pages,
 * so a notice opened on its own reads exactly as it does on the board — and a
 * detail page can only ever show a notice that is ON this reader's board,
 * which is the same scoping rule (`notice-scope.ts`) the list follows.
 *
 * Three halves, and only one of them is shared:
 *  - the BOARD comes from the per-classroom cache;
 *  - the READ RECEIPTS and the LIKES are this person's, so they are read per
 *    request through RLS / `notice_engagement` and never cached;
 *  - the FILES are signed per request, because a cached signed URL is a dead
 *    link on the notice somebody opens next month.
 */
export async function portalNoticeItems(input: {
  schoolId: string;
  academicYearId: string | null;
  classId: string | null;
  sectionId: string | null;
  audienceLabels: Record<string, string>;
}): Promise<NoticeItem[]> {
  const supabase = await createClient();

  const [notices, { data: reads }] = await Promise.all([
    cachedNoticeBoard(input.schoolId, input.academicYearId, input.classId, input.sectionId),
    supabase.from('communication_reads').select('communication_id'),
  ]);

  const readIds = new Set((reads ?? []).map((row) => row.communication_id));

  const [attachmentsOf, engagementOf] = await Promise.all([
    signBoardAttachments(notices),
    loadNoticeEngagement(notices.map((notice) => notice.id)),
  ]);

  return notices.map((notice) => {
    const engagement = engagementOf.get(notice.id) ?? NO_ENGAGEMENT;
    return {
      id: notice.id,
      title: notice.title,
      body: notice.body,
      sentOn: sentOnSchoolDate(notice.sent_at),
      audienceLabel: input.audienceLabels[notice.audience] ?? 'Notice',
      read: readIds.has(notice.id),
      attachments: attachmentsOf.get(notice.id),
      views: engagement.views,
      likes: engagement.likes,
      liked: engagement.liked,
    };
  });
}
