import 'server-only';

import { createClient } from '@/lib/supabase/server';

/** What sits under a notice, the way it sits under a feed post. */
export interface NoticeEngagement {
  /** People who have opened it — `communication_reads`, one per person. */
  views: number;
  likes: number;
  liked: boolean;
}

export const NO_ENGAGEMENT: NoticeEngagement = { views: 0, likes: 0, liked: false };

/**
 * Views, likes and "did I like it" for the notices on screen, read as the
 * viewer through `notice_engagement` (0651), which leaves out anything the
 * viewer may not read.
 *
 * Per request and never cached: `liked` is this reader's and nobody else's,
 * the same reason the board's read receipts are not cached (portal-notices-cache).
 *
 * A failure yields zeros rather than a broken board: the counts decorate the
 * notice, they are not the notice.
 */
export async function loadNoticeEngagement(
  ids: readonly string[],
): Promise<Map<string, NoticeEngagement>> {
  const out = new Map<string, NoticeEngagement>();
  if (ids.length === 0) return out;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('notice_engagement', { p_ids: [...ids] });
  if (error) {
    console.error('[notice-engagement]', error.message);
    return out;
  }

  for (const row of data ?? []) {
    out.set(row.communication_id, {
      views: row.view_count,
      likes: row.like_count,
      liked: row.liked_by_me,
    });
  }
  return out;
}
