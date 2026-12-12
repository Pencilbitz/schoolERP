import 'server-only';

import type { Door } from '@/lib/auth/doors';
import { landingFor } from '@/lib/auth/landing';
import { createAdminClient } from '@/lib/supabase/server';

/**
 * Walk through one door, and say where it lands.
 *
 * ── Why both kinds go through a database function ──────────────────────────
 * `profiles.school_id`, `role` and `role_id` decide, between them, which
 * tenant's rows RLS admits, which shell renders, and which grants apply.
 * Applied from application code they are three statements, and any two of them
 * landing without the third leaves a session the database and the middleware
 * disagree about — one school's role standing against another school's rows,
 * which is the one failure this whole area exists to prevent. So each kind is a
 * single statement inside a definer function: `activate_membership` (0195) for
 * staff, `enter_parent_door` (0224) for parents. A `student` door reuses the
 * first of those — see the note at the bottom of this function.
 *
 * ── Why it is here and not in the action ───────────────────────────────────
 * Two callers need it and must not drift: `signIn`, which walks somebody
 * through their only door without ever showing them a chooser, and
 * `enterDoorAs`, which is the chooser. A second copy would differ the first
 * time a landing route moved.
 *
 * The caller is responsible for having proved the user — `signIn` has just
 * checked a password, `enterDoorAs` has read the verified cookie. Both database
 * functions re-check the membership or the guardian row anyway, so a caller
 * that gets this wrong is refused rather than obeyed.
 *
 * ── Why the session id comes in ────────────────────────────────────────────
 * `sessionId` is what makes this door THIS browser's rather than the account's.
 * Since 0343 both functions also write `session_identity`, keyed on the
 * `session_id` claim, and every tenancy check in the database reads that row in
 * preference to the profile — so two machines signed in as one person can stand
 * in two different schools instead of dragging each other about.
 *
 * Passing `null` is not an error, only a weaker outcome: the profile columns are
 * still written, so the session resolves through the fallback and behaves as it
 * did before 0343. That is what an operator with no token to hand gets, and it
 * is why this could ship under live sessions.
 */
export async function enterDoor(
  userId: string,
  door: Door,
  sessionId: string | null = null,
): Promise<{ ok: true; redirectTo: string } | { ok: false }> {
  const admin = createAdminClient();

  if (door.kind === 'parent') {
    const { data: entered } = await admin.rpc('enter_parent_door', {
      p_user: userId,
      p_school: door.schoolId,
      p_session: sessionId,
    });

    if (!entered) return { ok: false };
    return { ok: true, redirectTo: landingFor('parent', door.schoolId) };
  }

  const { data: activated } = await admin.rpc('activate_membership', {
    p_user: userId,
    p_school: door.schoolId,
    p_session: sessionId,
  });

  if (!activated) return { ok: false };

  /**
   * A student door is pinned by the membership and lands at `/my`.
   *
   * There is no third database function and it would have nothing to do: a
   * student login's membership already carries `coarse_role = 'parent'` and the
   * school's parent role, which is exactly what `activate_membership` writes —
   * so entering here pins the session and changes none of the account's own
   * columns. What differs is only the LANDING, and that is this function's job
   * to decide: `landingFor('student')` is `/my`, the portal that resolves a
   * student by `students.profile_id`. Sending them to `/parent` instead — which
   * is where `landingFor('parent')` would have put them, the session's role
   * being 'parent' — would open the portal about somebody's children at a login
   * that is the child.
   *
   * Placed after the RPC rather than beside the parent branch above, because
   * `enter_parent_door` insists on a guardians row and a student login has
   * none: routed through it, every student door was refused as "your access to
   * that school has been withdrawn".
   */
  if (door.kind === 'student') {
    return { ok: true, redirectTo: landingFor('student', door.schoolId) };
  }

  // `landingFor` only distinguishes the portals from the dashboard, so admin and
  // staff land in the same place — the difference between them is what the
  // dashboard then shows, not where it is.
  return { ok: true, redirectTo: landingFor(door.isAdmin ? 'admin' : 'staff', door.schoolId) };
}
