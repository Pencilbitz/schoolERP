import 'server-only';

import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { createClient } from '@/lib/supabase/server';
import {
  describeAuthLoss,
  holdsAuthCookie,
  isAuthoritative,
  type AuthFailure,
} from '@/lib/auth/auth-failure';
import {
  isParentPageKey,
  parentCan,
  type ParentAction,
  type ParentPageKey,
  type ParentPermissionMap,
} from '@/lib/auth/parent-permissions';

export interface StudentPortalStudent {
  id: string;
  first_name: string;
  last_name: string | null;
  class_name: string | null;
  section: string | null;
  section_id: string | null;
}

export interface StudentPortalSession {
  userId: string;
  schoolId: string;
  /**
   * True for an admin/super_admin login browsing the portal to see what it
   * looks like before handing a real login out — see the middleware exception
   * in `src/lib/supabase/middleware.ts`. Such a login is never itself a
   * student, so `student` is null and the UI shows an explicit preview state
   * rather than pretending to be a family that does not exist.
   */
  isAdminPreview: boolean;
  student: StudentPortalStudent | null;
  /** The coarse `profiles.role`, for `parentCan`'s admin-preview arm. */
  role: string;
  /**
   * The portal grants this login's role holds (0133).
   *
   * This portal predates them and did not ask. That was a hole rather than a
   * simplification: `/my` and `/parent` are two doors onto the same family, so a
   * school that switched Results off for parents had it switched off at one door
   * and open at the other — and for the accounts `activateStudentAccounts` mints,
   * whose `students.profile_id` link makes `iam.current_student_id()` non-null,
   * the RLS clause admits the rows through that door too.
   */
  permissions: ParentPermissionMap;
}

/**
 * Resolves the caller's student-portal context once per request — `cache()`
 * dedupes it across the layout and the page it wraps, same reason
 * `getSession()` in `./session.ts` is cached.
 *
 * Deliberately does not go through `requireTenant()`/`requirePage()` — those
 * gate the staff dashboard on `role_permissions`, which a parent or student
 * profile has no row in (their `role_id` is null). The only question here is
 * "is this a signed-in, active login with a student record attached, OR an
 * admin previewing" — there is no page-permission matrix for a parent to hold
 * a grant in.
 */
/**
 * Either the portal session, or where this caller should have gone instead.
 *
 * The distinction matters because `redirect('/login')` is a claim — it says
 * "you are not signed in" — and it was being made about people who plainly
 * were. A parent opening `/my` has no `students.profile_id` row of their own,
 * so this resolver came up empty and the caller was shown a login screen; the
 * middleware then bounced them off /login to /parent, which is where they
 * belonged all along. The session was never in question. It looked exactly like
 * being timed out, on a URL the middleware deliberately keeps open for parents
 * who bookmarked it before the two portals split.
 */
type StudentPortalOutcome =
  | { session: StudentPortalSession }
  | { redirectTo: string };

const resolveStudentPortal = cache(async (): Promise<StudentPortalOutcome> => {
  const supabase = await createClient();

  /**
   * The identity, verified locally — the same way `getSession()` does it for
   * staff (`@/lib/auth/session`).
   *
   * This was `getUser()`, and it was the reason a family could be signed out by
   * a hiccup. `getUser()` is a network round trip to the auth server on every
   * render, its error was discarded rather than inspected, and a missing user
   * for ANY reason — a timeout, a 502, a rate limit, a phone coming off a lift
   * — returned null here and `redirect('/login')` in the caller. A parent on a
   * patchy mobile connection is the single most likely person in this system to
   * hit that, and the portal is the one place it was still possible: the
   * middleware was hardened against it twice and the staff session was moved
   * off `getUser()`, but these two resolvers were never brought along.
   *
   * `getClaims()` checks the ES256 signature against the project's cached JWKS
   * — no round trip on the common path, so there is no call left to blip. It is
   * a verification, not a decode: a forged or tampered token fails it exactly
   * as it failed at the auth server. And by the time a page renders, the
   * middleware has already established this same identity and refreshed the
   * cookie, so the page now agrees with the router instead of asking a
   * different question over the network and sometimes getting no answer.
   */
  const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
  const userId = claimsData?.claims?.sub;

  /**
   * A failed CALL is not a signed-out family — see `@/lib/auth/auth-failure`.
   *
   * The comment above is right that the common path makes no round trip, but
   * "no round trip" is not "cannot fail": the JWKS behind the verification is
   * fetched once per instance, and the instance a tab comes back to after
   * twenty minutes idle is a cold one that has not fetched it yet. That request
   * is the one that comes back with no answer — and discarding the error turned
   * it into a login screen for somebody who never signed out.
   */
  if (!userId) {
    const failure = claimsError as AuthFailure;
    if (holdsAuthCookie((await cookies()).getAll()) && !isAuthoritative(failure)) {
      console.warn(describeAuthLoss('getStudentPortalSession', { getClaims: failure }, { treatedAs: 'transient' }));
      throw new Error('Could not confirm your session just now. Please try again.');
    }
    // The only case that really is "not signed in".
    return { redirectTo: '/login' };
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('school_id, is_active, role, role_id')
    .eq('id', userId)
    .maybeSingle();

  if (!profile || !profile.is_active || !profile.school_id) return { redirectTo: '/login' };

  const [{ data: student }, { data: grants }] = await Promise.all([
    // The live (non-promoted) row: a student carries one row per academic
    // session, and the promoted ones are history — same rule as
    // `iam.current_student_id()`.
    supabase
      .from('students')
      .select('id, first_name, last_name, class_name, section, section_id')
      .eq('profile_id', userId)
      .eq('promoted', false)
      .maybeSingle(),
    profile.role_id
      ? supabase
          .from('role_permissions')
          .select('page_key, can_view, can_edit, can_print')
          .eq('role_id', profile.role_id)
      : Promise.resolve({
          data: [] as {
            page_key: string;
            can_view: boolean;
            can_edit: boolean;
            can_print: boolean;
          }[],
        }),
  ]);

  const permissions: ParentPermissionMap = {};
  for (const row of grants ?? []) {
    if (!isParentPageKey(row.page_key)) continue;
    permissions[row.page_key] = {
      view: row.can_view,
      edit: row.can_edit,
      print: row.can_print,
    };
  }

  const isAdminPreview = profile.role === 'admin' || profile.role === 'super_admin';

  if (!student && !isAdminPreview) {
    /**
     * Signed in, but this is not a student — a parent, whose portal is the
     * other one. `/parent` always resolves for a family login now (see
     * `getParentPortalSession`), including one with no children yet, so this
     * terminates rather than handing the pair something to bounce.
     */
    const isFamily = profile.role === 'parent' || profile.role === 'student';
    return { redirectTo: isFamily ? '/parent' : '/login' };
  }

  return { session: {
    userId,
    schoolId: profile.school_id,
    isAdminPreview,
    student: student ?? null,
    role: profile.role,
    permissions,
  } };
});

/** The session, or null — the shape the rest of the app already expects. */
export const getStudentPortalSession = cache(async (): Promise<StudentPortalSession | null> => {
  const outcome = await resolveStudentPortal();
  return 'session' in outcome ? outcome.session : null;
});

export async function requireStudentPortal(): Promise<StudentPortalSession> {
  const outcome = await resolveStudentPortal();
  if (!('session' in outcome)) redirect(outcome.redirectTo);
  return outcome.session;
}

/**
 * The same gate `/parent` uses, applied to `/my`.
 *
 * The two portals are two doors onto one family, and a permission that holds at
 * one and not the other is not a permission. A refused caller is sent to `/my`
 * rather than `/login` for the reason `requireParentPage` gives: they are signed
 * in and entitled to be here, they simply may not open this, and a sign-in
 * screen would read as "your password is wrong".
 */
export async function requireStudentPage(
  page: ParentPageKey,
  action: ParentAction = 'view',
): Promise<StudentPortalSession> {
  const session = await requireStudentPortal();
  if (!parentCan({ role: session.role, permissions: session.permissions }, page, action)) {
    redirect('/my?denied=' + page);
  }
  return session;
}

/** `parentCan` bound to a resolved portal session — for hiding a control. */
export function studentSessionCan(
  session: Pick<StudentPortalSession, 'role' | 'permissions'>,
  page: ParentPageKey,
  action: ParentAction = 'view',
): boolean {
  return parentCan({ role: session.role, permissions: session.permissions }, page, action);
}
