import 'server-only';

import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { createClient } from '@/lib/supabase/server';
import { mobileCallerToken } from '@/lib/auth/mobile-caller';
import {
  describeAuthLoss,
  holdsAuthCookie,
  meansSignedOut,
  type AuthFailure,
} from '@/lib/auth/auth-failure';
import { getAcademicYear, isYearLockedPage, readOnlyMessage } from '@/lib/academic-year';
import { canEdit, type PageKey, type PermissionAction, type PermissionMap } from '@/lib/auth/permissions';
import { PermissionSet, type CompiledPermissions, type IamContext } from '@/lib/auth/iam';
import { getPageSession } from '@/lib/auth/page-session';
import { shadowCan } from '@/lib/auth/shadow';
import { STAFF_READ_ONLY_MESSAGE } from '@/lib/auth/internal-staff';
import { currentStaffMode } from '@/lib/auth/staff-mode';
import { publicStorageUrl } from '@/lib/storage/public';
import type { ProfileRow, SchoolRow, UserRole } from '@/types/database';

export interface SessionContext {
  userId: string;
  email: string | null;
  profile: ProfileRow;
  school: SchoolRow | null;
  schoolId: string;
  role: UserRole;
  permissions: PermissionMap;
  /**
   * Every role held in the ACTIVE school, by name — "Teacher", "Accountant".
   *
   * `profile.role_id` names only one of them. Since 0195 a person can hold
   * several in the same school, and the header shows all of them so somebody
   * signed in at two schools can see which hat they are currently wearing.
   * Empty for operators, who hold no school role at all.
   */
  roleNames: string[];
  /**
   * The compiled IAM permission set (ADR-I6).
   *
   * Loaded but not yet authoritative: phase I-1 runs it in shadow behind
   * `can()`. Nothing should gate on this until the I-2 flag flip — use
   * `requirePage()` / `can()` as before.
   */
  iam: IamContext;
}

/**
 * Resolves the caller's tenant context once per request.
 *
 * `cache()` dedupes it across every server component in the same render, so a
 * page that renders a header, a sidebar and three panels still issues one set
 * of queries.
 */
export const getSession = cache(async (): Promise<SessionContext | null> => {
  const supabase = await createClient();

  /**
   * The identity, established WITHOUT asking the auth server.
   *
   * This used to be `getUser()`, which is a network round trip to
   * `/auth/v1/user` — measured at ~257ms against this project, on every single
   * page, and paid a second time by the middleware on the same request. It was
   * the most expensive thing the application did, and it did it before it had
   * begun to look at the page anybody asked for.
   *
   * The project signs its tokens with ES256, so the signature can be checked
   * here instead: `getClaims()` verifies it against the project's published
   * JWKS — fetched once and cached — and answers in ~2ms. It is a verification,
   * not a decoding; a forged or tampered token fails it exactly as it would
   * fail at the auth server.
   *
   * ── What is given up, and why it is affordable ─────────────────────────────
   * `getUser()` also asks the auth server whether the account still exists and
   * is still allowed in, so a ban or a deletion takes effect on the next click.
   * Local verification cannot know that, so a token already issued stays good
   * until it expires — up to its one-hour lifetime.
   *
   * That window is not actually widened by this change. Postgres is where
   * authorisation is enforced, and PostgREST admits a request on the same test
   * applied here — a valid signature that has not expired. A revoked user's
   * token was already accepted by the database for the rest of its hour; asking
   * the auth server in the application layer never closed that door, it only
   * charged 257ms to look at it. The two places that must act immediately still
   * do: `is_active` is checked against the database by the middleware on every
   * request, and a deactivated account is signed out there.
   */
  // A phone carries its token in a header, not a cookie (see mobile-caller.ts):
  // the same signature check, on the token the route has already proved.
  const bearer = mobileCallerToken();
  const { data: claimsData, error: claimsError } = bearer
    ? await supabase.auth.getClaims(bearer)
    : await supabase.auth.getClaims();
  const claims = claimsData?.claims;

  /**
   * A failed CALL is not a signed-out user — the same rule the profile read
   * below already follows, applied to the check above it.
   *
   * This used to be `if (!claims?.sub) return null`, with the error discarded
   * entirely. `requireSession` turns every `null` into `redirect('/login')`, so
   * ANY reason `getClaims()` came back empty — a JWKS fetch that did not
   * return, a 429 from a burst of refreshes, a socket closed under a cold
   * serverless instance — showed the user a login screen. The middleware was
   * taught to tell these apart; this was not, so a request the middleware
   * deliberately let through arrived here and was signed out anyway. The fix
   * upstream could not be seen from the user's seat.
   *
   * Cold starts are why it looks like a timeout. Leave a tab alone for twenty
   * minutes, the instance behind it is recycled, and the next click lands on a
   * cold one that has to fetch the JWKS before it can verify anything. That is
   * the request most likely to come back with no answer — and it is the exact
   * moment the user describes as "it logged me out while I was away".
   *
   * So: an ANSWER about the credential (401/403, or a code naming the token
   * revoked) means signed out and returns `null`. Anything else, from a browser
   * that is still carrying an auth cookie, is thrown — surfacing a retryable
   * error page instead of a false sign-out, exactly as `profileError` does.
   *
   * `meansSignedOut` rather than `isAuthoritative` because the commonest answer
   * of all carries no error to inspect: `getClaims()` returns no claims and no
   * error when there is no session in the cookie jar to resolve. Weighed as an
   * error, that silence looked transient and threw — so a browser holding a
   * cookie from a retired project ref, which resolves to nothing every single
   * time, got a permanent error page with no way through to /login. See the
   * note on `meansSignedOut` for the whole shape of it.
   */
  if (!claims?.sub) {
    const failure = claimsError as AuthFailure;
    const carrying = holdsAuthCookie((await cookies()).getAll());

    if (carrying && !meansSignedOut(failure)) {
      console.warn(describeAuthLoss('getSession', { getClaims: failure }, { treatedAs: 'transient' }));
      throw new Error('Could not confirm your session just now. Please try again.');
    }

    if (carrying) {
      console.warn(describeAuthLoss('getSession', { getClaims: failure }, { treatedAs: 'signed-out' }));
    }
    return null;
  }

  /**
   * The whole session, in ONE round trip.
   *
   * This was five waves of queries in strict dependency order: the profile, the
   * session identity, then the roles held in the school that identity names,
   * then the grants those roles carry, then the academic year list. Every page
   * in the application waited for all of it, in sequence, because each wave
   * needs the answer from the one before.
   *
   * Measured against the Mumbai database that chain is 260ms. The statements
   * inside it — read off `pg_stat_statements`, mean execution time — are 1.7ms,
   * 2.1ms, 4.8ms, 2.9ms and 2.8ms. Under 15ms of database work inside 260ms of
   * waiting: the cost was distance, not queries, and no amount of indexing
   * would have touched it.
   *
   * `my_page_session()` (0376) composes the same helpers server-side and
   * answers in 72ms. It CALLS `my_session_context()`, `my_active_roles()` and
   * `iam_my_permissions()` rather than reimplementing them, so there is no
   * second copy of those rules here to drift from the ones RLS applies.
   */
  const { payload, error: sessionError } = await getPageSession();

  /**
   * A failed query is not a missing account.
   *
   * `!row` used to cover both, and this function's only caller for "no
   * session" is `requireSession`, which sends that straight to `/login`. A
   * blip here therefore signed out a real session — and disagreed with the
   * middleware's OWN profile read on the very next request, which is what
   * turned a single blip into `/setup` and `/dashboard` chasing each other.
   * Throwing instead surfaces the blip as a retryable error page, not as a
   * session that was never actually lost.
   */
  if (sessionError) throw new Error(sessionError.message);
  if (!payload?.profile) return null;

  // A fresh object, so the overwrite below changes nothing shared or cached.
  const profile = { ...payload.profile } as ProfileRow;

  /**
   * The session's identity OVERWRITES the profile's, in place.
   *
   * Not carried alongside it, which was the first shape and the wrong one:
   * `profile.school_id` and `profile.role` are read all over the application —
   * `requireTenant` decides on the first, the middleware and `shadowCan` on the
   * second — and leaving the stale account-wide values sitting on the object
   * would mean every one of those call sites had to learn about sessions, with
   * whichever ones were missed silently answering for the other browser. One
   * overwrite here and the whole app is consistent by construction.
   */
  const context = payload.context;
  if (context) {
    profile.school_id = context.school_id;
    profile.role = context.role as UserRole;
    profile.role_id = context.role_id;
  }

  /**
   * The crest, already the ACTIVE school's.
   *
   * This used to be the profile's school from an embedded join, followed by a
   * SIXTH round trip whenever the session had been pinned somewhere else. The
   * function resolves it from `active_school_id()` in the same statement, so
   * the divergent case — one account standing in two schools at once — now
   * costs exactly what the ordinary one does.
   *
   * The two pictures leave here as addresses, not as the storage paths the row
   * holds (see `@/lib/storage/public`), so every screen that draws the crest
   * can hand `logo_url` straight to an `<img>`. A fresh object, like `profile`.
   */
  const school = payload.school
    ? {
        ...payload.school,
        logo_url: publicStorageUrl('logos', payload.school.logo_url),
        photo_url: publicStorageUrl('logos', payload.school.photo_url),
      }
    : null;

  /**
   * Which roles is this person holding HERE, and what do they carry?
   *
   * `profile.role_id` is one role; since 0195 a membership may carry several,
   * and `can_access()` in the database honours all of them. The grants arrive
   * already OR-ed across every held role — `bool_or` in 0376, which is the same
   * OR `can_access()` applies — so an Accountant who also teaches cannot LOSE
   * fee editing to a Teacher row that says false. Doing the union in SQL rather
   * than in a loop here also fixes a quiet trim: `role_permissions_select`
   * admits only `current_role_id()`'s rows to a caller who cannot administer
   * roles, so a multi-role user used to be shown the grants of ONE of their
   * roles while RLS in the database went on honouring all of them.
   */
  const roleNames = payload.role_names ?? [];

  const permissions: PermissionMap = {};
  for (const [key, grant] of Object.entries(payload.grants ?? {})) {
    permissions[key as PageKey] = {
      view: grant.view,
      edit: grant.edit,
      approve: grant.approve,
      export: grant.export,
      print: grant.print,
    };
  }

  return {
    userId: claims.sub,
    email: claims.email ?? profile.email,
    profile,
    school,
    schoolId: profile.school_id ?? '',
    role: profile.role,
    permissions,
    roleNames,
    iam: {
      role: profile.role,
      permissions: new PermissionSet(
        (payload.iam ?? {}) as CompiledPermissions,
      ),
    },
  };
});

/** Session or bust — for any page inside the authenticated shell. */
export async function requireSession(): Promise<SessionContext> {
  const session = await getSession();
  if (!session) redirect('/login');
  return session;
}

/** Session bound to a tenant. Super admins have no school and are sent away. */
export async function requireTenant(): Promise<SessionContext & { school: SchoolRow }> {
  const session = await requireSession();
  if (session.role === 'super_admin') redirect('/master');
  if (!session.school) {
    if (session.profile.school_id) {
      // The profile has a school_id, but the school row could not be read 
      // (either deleted, or RLS is blocking access due to inactivity, etc.)
      // Sending them to /setup creates an infinite loop with middleware.ts.
      throw new Error('Your school account could not be accessed. Please contact an administrator.');
    }
    redirect('/setup');
  }
  return session as SessionContext & { school: SchoolRow };
}

/**
 * Tenant session that additionally holds `view` on a page. Rendering is blocked
 * here as well as in RLS — defence in depth, and it gives a clean redirect
 * instead of an empty screen.
 *
 * It is also where a closed academic year stops being a visual convention and
 * becomes a rule. Greying out the Save button is not read-only; the request is
 * still there to be made, and every one of these actions can be called
 * directly. Because every write in the app already passes through here for its
 * grant, this is the one place that catches all of them.
 */
export async function requirePage(page: PageKey, mode: PermissionAction = 'view') {
  const session = await requireTenant();

  // A SchoolRadar employee in read-only mode (0707): said here, in a sentence,
  // before the database says it with an error code.
  if ((mode === 'edit' || mode === 'approve') && (await currentStaffMode()) === 'read') {
    throw new Error(STAFF_READ_ONLY_MESSAGE);
  }

  if (mode === 'edit' && isYearLockedPage(page)) {
    const year = await getAcademicYear();
    // Thrown, not redirected: a server action's caller gets `describeError`'s
    // sentence back in the form, whereas a redirect from inside an action is a
    // navigation the user did not ask for. A *page* that needs the same check
    // should call `requireWritablePage` instead, which hands the year back
    // so the screen can explain itself.
    if (year.isHistorical) throw new Error(readOnlyMessage(year));
  }

  // `shadowCan` asks both engines and returns the legacy answer, recording any
  // disagreement. Its return value is `can(...)` exactly — during I-1 the new
  // engine cannot change what a user sees. See src/lib/auth/shadow.ts.
  const allowed = shadowCan(
    { role: session.role, permissions: session.permissions, iam: session.iam },
    page,
    mode,
    `requirePage:${page}`,
  );

  if (!allowed) {
    redirect('/dashboard?denied=' + page);
  }
  return session;
}

/**
 * A page that exists only in order to write — the "new record" screens.
 *
 * Checks the edit grant, then hands the year back rather than acting on it. It
 * used to redirect when the year was closed, which looked right and behaved
 * badly: `(dashboard)/loading.tsx` opens a Suspense boundary, so the response
 * has already begun streaming by the time the page runs and Next can no longer
 * answer with a 307. It falls back to a `<meta http-equiv="refresh">`, which
 * does navigate — after sitting on a blank page for a second.
 *
 * So the page explains itself instead. It renders immediately, says which year
 * is selected and why nothing can be created in it, and offers the way back.
 */
export async function requireWritablePage(page: PageKey) {
  const session = await requirePage(page, 'view');

  if ((await currentStaffMode()) === 'read') {
    redirect('/dashboard?denied=' + page);
  }

  if (
    !shadowCan(
      { role: session.role, permissions: session.permissions, iam: session.iam },
      page,
      'edit',
      `requireWritablePage:${page}`,
    )
  ) {
    redirect('/dashboard?denied=' + page);
  }

  const year = isYearLockedPage(page) ? await getAcademicYear() : null;
  return { session, year, yearClosed: Boolean(year?.isHistorical) };
}

/**
 * `canEdit` with the academic year taken into account — what a screen should ask
 * before rendering a Save button. The grant alone is no longer the whole answer:
 * a user who may edit students still may not edit a student in a year that has
 * closed, and `requirePage` will refuse the write either way.
 */
export async function canEditNow(
  session: Pick<SessionContext, 'role' | 'permissions'>,
  page: PageKey,
): Promise<boolean> {
  if (!canEdit({ role: session.role, permissions: session.permissions }, page)) return false;
  if ((await currentStaffMode()) === 'read') return false;
  if (!isYearLockedPage(page)) return true;
  return !(await getAcademicYear()).isHistorical;
}

export async function requireSuperAdmin(): Promise<SessionContext> {
  const session = await requireSession();
  if (session.role !== 'super_admin') redirect('/dashboard');
  return session;
}
