'use server';

import { revalidatePath } from 'next/cache';

import { brandingForHost } from '@/features/auth/branding';
import { fail, failed, ok, type ActionResult } from '@/lib/actions/result';
import type { DoorKind } from '@/lib/auth/doors';
import { listDoors } from '@/lib/auth/doors';
import { enterDoor } from '@/lib/auth/enter-door';
import { createClient } from '@/lib/supabase/server';

/**
 * Walk through one of this account's doors.
 *
 * ── Why this is not a second sign-in ───────────────────────────────────────
 * The credentials were already checked; what is left is which of that person's
 * ways in the session should be scoped to. Asking for a password again would be
 * theatre — the browser is holding a live token for this same account either
 * way — and would make the two-school case cost twice what the one-school case
 * costs, which is the thing this whole flow exists to avoid.
 *
 * ── What makes it safe ─────────────────────────────────────────────────────
 * Three independent noes, because the cost of a wrong yes is one school's rows
 * rendered inside another's session:
 *
 *  1. The caller is read from the verified cookie, never from the form.
 *  2. The door must appear in THIS caller's own list — and that list is
 *     computed narrowed by the address, so a tenant subdomain cannot be talked
 *     into opening a door at a school it may not admit exists.
 *  3. `activate_membership` / `enter_parent_door` re-check the membership and
 *     the guardian row on their own account, and refuse if either has gone.
 *  4. The session pinned is the one that asked — its id comes from the verified
 *     claims, and the database refuses a `p_session` that is not a live session
 *     belonging to that user. So this can only ever move the browser it was
 *     called from.
 */
export async function enterDoorAs(
  schoolId: string,
  kind: DoorKind,
): Promise<ActionResult<{ redirectTo: string }>> {
  try {
    const supabase = await createClient();
    const { data: claimsData } = await supabase.auth.getClaims();
    const userId = claimsData?.claims?.sub;

    if (!userId) return fail('Your session has ended. Please sign in again.');

    /*
      Which browser is asking. Read from the SAME verified claims as the user id,
      so the door being opened is pinned to this session and no other — the whole
      point of 0343. `session_id` is standard in every Supabase access token; the
      cast is only because `getClaims()` types the payload loosely.
    */
    const sessionId =
      typeof (claimsData?.claims as { session_id?: unknown } | undefined)?.session_id === 'string'
        ? ((claimsData!.claims as { session_id: string }).session_id)
        : null;

    const hostSchool = await brandingForHost();
    const doors = await listDoors(userId, hostSchool?.id ?? null);
    const target = doors.find((door) => door.schoolId === schoolId && door.kind === kind);

    // Not "you do not have permission": from where the user is standing this is
    // a row that was on screen a moment ago, so the honest reading is that the
    // list has moved on — somebody closed the membership, or unlinked the child.
    if (!target) return fail('That way in is no longer available.');

    const entered = await enterDoor(userId, target, sessionId);
    if (!entered.ok) return fail('That way in is no longer available.');

    // Every server component holds a session scoped to the door just left — the
    // nav tree, the year, the permission map. All of it is now wrong.
    revalidatePath('/', 'layout');

    return ok({ redirectTo: entered.redirectTo });
  } catch (error) {
    return failed(error, { action: 'enterDoorAs' });
  }
}
