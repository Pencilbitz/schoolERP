'use server';

import { revalidatePath } from 'next/cache';

import { failed, ok, type ActionResult } from '@/lib/actions/result';
import { requireTenant } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

/**
 * A family says they have read a notice.
 *
 * ── Why this needs no permission check ────────────────────────────────────
 * The insert policy on `communication_reads` (0117) allows exactly one row: the
 * caller's own, in the caller's own school. There is nothing here for a check
 * to add, and a check that duplicated it would be a second opinion to keep in
 * step. `requireTenant` rather than `requirePage` because a parent holds no
 * page grant at all — that is the whole reason the self-read exception exists.
 *
 * ── Why a repeat read is not an error ─────────────────────────────────────
 * Opening a notice twice is what people do. The primary key makes the second
 * one a no-op, and `ignoreDuplicates` keeps the first `read_at` — which is the
 * answer to "when did they see it", not "when did they last look".
 */
export async function markNoticeRead(communicationId: string): Promise<ActionResult<null>> {
  try {
    const session = await requireTenant();
    const supabase = await createClient();

    const { error } = await supabase.from('communication_reads').upsert(
      {
        communication_id: communicationId,
        profile_id: session.userId,
        school_id: session.schoolId,
      },
      { onConflict: 'communication_id,profile_id', ignoreDuplicates: true },
    );

    if (error) return failed(error, { action: 'markNoticeRead' });

    revalidatePath('/my/notices');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'markNoticeRead' });
  }
}

/**
 * Like a notice, or take the like back — the feed post's heart.
 *
 * `toggle_notice_like` (0651) does the check and the flip in one statement:
 * it refuses a notice the caller may not read, and answers with where the like
 * now stands so the button shows the server's count, not a guess.
 *
 * No `revalidatePath`: the button already holds the answer, and re-rendering
 * the whole board for one heart would also re-sign every attachment on it.
 */
export async function toggleNoticeLike(
  communicationId: string,
): Promise<ActionResult<{ liked: boolean; likes: number }>> {
  try {
    await requireTenant();
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('toggle_notice_like', { p_id: communicationId });
    if (error) return failed(error, { action: 'toggleNoticeLike' });

    const row = data?.[0];
    return ok({ liked: row?.liked ?? false, likes: row?.like_count ?? 0 });
  } catch (error) {
    return failed(error, { action: 'toggleNoticeLike' });
  }
}
