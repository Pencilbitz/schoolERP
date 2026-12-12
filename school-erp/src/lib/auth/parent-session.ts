import 'server-only';

import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import type { Database, GuardianRow, ProfileRow, RolePermissionRow } from '@/types/database';
import { signStoredMany } from '@/lib/storage/signed';
import { mobileCallerToken } from '@/lib/auth/mobile-caller';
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

/**
 * Which child the portal is currently looking at.
 *
 * ── A cookie, not a route segment ──────────────────────────────────────────
 * The obvious alternative is `/parent/c/{childId}/attendance`, and it is better
 * in one respect: a link a parent sends themselves still points at the right
 * child a week later. It is worse in the one that decides it — every link in the
 * sidebar would have to be rebuilt per child, which makes the nav a client
 * component that reads the current segment and rewrites eleven hrefs, and makes
 * every `redirect()` in every action responsible for carrying an id it has no
 * business knowing.
 *
 * So the selection is state, held where state belongs, and the switcher is a
 * server action that sets it. A parent with one child never sees the control at
 * all.
 */
export const ACTIVE_CHILD_COOKIE = 'parent_child';

/**
 * Which academic year the portal is looking at.
 *
 * ── Why the year needs a control of its own ────────────────────────────────
 * A promotion copies a child into a NEW `students` row under the new session
 * and carries the guardian links with it (0118), so a family at the school for
 * three years is three rows sharing one admission number and one parent linked
 * to all three. Every record a portal page shows — attendance, fees, marks,
 * leave, the bus — is keyed on `student_id`, and a student_id is year-specific.
 *
 * That has two consequences. The switcher used to list one entry per child PER
 * YEAR, identical name and photo, no way to tell them apart. And "show me last
 * year" needs no new filter anywhere: it is the act of pointing the portal at
 * the previous year's row. So the year is a second cookie beside the child, and
 * between them they name exactly one `students` row.
 *
 * Same cookie-not-a-route-segment trade as the child; see above.
 */
export const ACTIVE_YEAR_COOKIE = 'parent_year';

export interface PortalChild {
  id: string;
  first_name: string;
  last_name: string | null;
  admission_no: string | null;
  class_name: string | null;
  section: string | null;
  section_id: string | null;
  class_id: string | null;
  photo_url: string | null;
  roll_no: number | null;
  /** How this login is related to the child; `self` for a student's own login. */
  relation: string;
  is_primary: boolean;
  academic_session_id: string | null;
  /** The session's name — "2026-2027". Null on a row with no session at all. */
  academic_year: string | null;
  /** The session's start date — the only ordering the sessions table guarantees. */
  session_start: string | null;
  /** The school's current session. */
  is_current_session: boolean;
  /** Set on the row a child was promoted OUT of: a closed record. */
  is_closed: boolean;
}

/** One academic year this family has a child in. */
export interface PortalYear {
  id: string;
  name: string;
  isCurrent: boolean;
  /**
   * Where this year sits relative to the school's current session.
   *
   * Not the same question as `isCurrent`, and getting it wrong is a visible
   * lie: a school that has already created next year's session and promoted
   * children into it gives a parent a year that is neither current nor past,
   * and a banner reading "you are looking at a PAST academic year" over next
   * year's class list is worse than no banner. Derived from `start_date`, which
   * is the only ordering the sessions table actually guarantees.
   */
  tense: 'past' | 'current' | 'future';
  /**
   * Which class the child was in that year — "UKG A", "Grade 5 B".
   *
   * The year is the KEY, but it is not what a family remembers. A parent asking
   * for last year's attendance thinks "when she was in LKG", not "2025-2026",
   * and a switcher offering only four-digit spans makes them count backwards to
   * find the record they came for. Resolved against the ACTIVE CHILD wherever
   * that child can be found in the year (see the admission-number match below),
   * so a parent of three is offered each year labelled with the class of the
   * child they are actually looking at.
   *
   * Null when the family had a child in the year but the enrolment carries no
   * class — a record still being set up, which is a real state and not worth
   * inventing a label for.
   */
  classLabel: string | null;
}

/**
 * What `my_parent_session()` (0401) returns.
 *
 * Declared here rather than in `@/types/database`, for the same reason
 * `PageSessionPayload` is: the RPC is typed `Returns: unknown` there, and the
 * shape is narrowed at the one place that reads it. Two declarations of the
 * same jsonb object would be two things to keep in step.
 *
 * `children` rows are `my_children()`'s columns verbatim — the mapping below
 * is unchanged from when this was a direct `rpc('my_children')` call.
 */
interface ParentSessionPayload {
  /** `profiles`, narrowed to the five columns the resolver reads. */
  profile: Pick<ProfileRow, 'school_id' | 'is_active' | 'role' | 'role_id' | 'full_name'> | null;
  guardian: Pick<GuardianRow, 'id' | 'full_name' | 'phone' | 'email'> | null;
  /** `my_children()`'s columns verbatim — see `Database['public']['Functions']`. */
  children: Database['public']['Functions']['my_children']['Returns'];
  grants: Pick<RolePermissionRow, 'page_key' | 'can_view' | 'can_edit' | 'can_print'>[];
}

export interface ParentPortalSession {
  userId: string;
  schoolId: string;
  /** The coarse `profiles.role` — `parent`, `student`, or an admin previewing. */
  role: string;
  fullName: string | null;
  /** The `guardians` row behind this login, absent for 0093-era student logins. */
  guardian: { id: string; full_name: string; phone: string; email: string | null } | null;
  /**
   * True for an admin/super_admin browsing the portal to see what a family sees
   * before handing a login out — the same exception the student portal makes
   * (`src/lib/auth/student-session.ts`). Such a login is linked to no child, so
   * the screens show an explicit preview state rather than inventing a family.
   */
  isAdminPreview: boolean;
  /**
   * The children in the ACTIVE year only — one entry per child, which is what
   * makes the switcher a list of people again rather than a list of enrolments.
   */
  children: PortalChild[];
  /** Every year this family has a child in, newest first. */
  years: PortalYear[];
  /** The year every page on the screen is scoped to. Null only in preview. */
  activeYear: PortalYear | null;
  /**
   * True when the active year is not the school's current one.
   *
   * The portal stays fully READABLE in another year — that is the whole point
   * of the switcher — but nothing may be written into one. A leave request
   * against a session the child has already been promoted out of is a row no
   * class teacher will ever see; one against a session that has not started is
   * a row nobody can action yet. Both are the same answer: read here, act in
   * the current year.
   */
  isReadOnlyYear: boolean;
  /** The child every page on the screen is about. Null only in preview. */
  activeChild: PortalChild | null;
  permissions: ParentPermissionMap;
}

/**
 * Resolves the caller's parent-portal context once per request.
 *
 * `cache()` dedupes it across the layout, the switcher and the page inside them
 * — the same reason `getSession()` is cached, and it matters more here because
 * three of those callers each want the child list.
 *
 * Unlike `requireStudentPortal()`, this DOES read `role_permissions`: since 0133
 * a portal login holds a role like everybody else, and what a family may open is
 * the school's decision rather than a fixed list. The database enforces the same
 * grants in RLS, so a page that skipped this check would render an empty table
 * rather than a wrong one — but an empty table is a worse answer than an honest
 * "your school does not show this here".
 */
export const getParentPortalSession = cache(async (): Promise<ParentPortalSession | null> => {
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
  // A phone carries its token in a header, not a cookie (see mobile-caller.ts),
  // and the bearer client has no session to read claims from — so the token is
  // handed over explicitly, exactly as `getSession` in session.ts does. Without
  // it every `/api/mobile/parent/*` call resolved to "not signed in".
  const bearer = mobileCallerToken();
  const { data: claimsData, error: claimsError } = bearer
    ? await supabase.auth.getClaims(bearer)
    : await supabase.auth.getClaims();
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
      console.warn(describeAuthLoss('getParentPortalSession', { getClaims: failure }, { treatedAs: 'transient' }));
      throw new Error('Could not confirm your session just now. Please try again.');
    }
    // The only case that really is "not signed in".
    return null;
  }

  /**
   * The profile, the guardian, the children and the grants — in ONE call.
   *
   * This was a `profiles` read, and then a `Promise.all` of three more that
   * could not START until it came back, because two of them need `role_id`.
   * Two sequential waves, on the path of every page a family opens. 0401
   * composes the same four reads server-side; `my_children()` is called inside
   * it verbatim, so 0320's year semantics stay in one place.
   *
   * The narrowing below is unchanged — only the number of round trips is.
   */
  const { data: payload } = await supabase.rpc('my_parent_session');
  const session = (payload ?? null) as ParentSessionPayload | null;

  const profile = session?.profile ?? null;
  if (!profile || !profile.is_active || !profile.school_id) return null;

  const isAdminPreview = profile.role === 'admin' || profile.role === 'super_admin';
  const isFamily = profile.role === 'parent' || profile.role === 'student';
  if (!isFamily && !isAdminPreview) return null;

  const guardian = session?.guardian ?? null;
  const childRows = session?.children ?? [];
  const grants = session?.grants ?? [];

  const permissions: ParentPermissionMap = {};
  for (const row of grants ?? []) {
    if (!isParentPageKey(row.page_key)) continue;
    permissions[row.page_key] = {
      view: row.can_view,
      edit: row.can_edit,
      print: row.can_print,
    };
  }

  /* `student-docs` went private in 0394, so `photo_url` is a storage path. It is
     signed HERE, at the one place the portal builds its children, rather than in
     each of the three screens that show a face — the switcher, the greeting and
     the profile page all read `session.children`, and three copies of the
     signing would be three chances for one of them to be forgotten. */
  const childPhotos = await signStoredMany(
    'student-docs',
    (childRows ?? []).map((row) => row.photo_url),
  );

  /** Every enrolment this login can see — one row per child PER YEAR. */
  const enrolments: PortalChild[] = (childRows ?? []).map((row) => ({
    id: row.id,
    first_name: row.first_name,
    last_name: row.last_name,
    admission_no: row.admission_no,
    class_name: row.class_name,
    section: row.section,
    section_id: row.section_id,
    class_id: row.class_id,
    photo_url: row.photo_url ? (childPhotos.get(row.photo_url.trim()) ?? null) : null,
    roll_no: row.roll_no,
    relation: row.relation,
    is_primary: row.is_primary,
    academic_session_id: row.academic_session_id,
    academic_year: row.session_name,
    session_start: row.session_start,
    is_current_session: row.is_current_session,
    is_closed: row.is_closed,
  }));

  /**
   * The years this family actually has a child in — not the school's whole
   * calendar.
   *
   * A parent whose child joined last September has no business being offered
   * the four sessions before that: every one of them would open an empty
   * portal, and an empty portal reads as a fault rather than as an absence.
   * `my_children()` already returns newest-first, so first-seen is newest.
   */
  const seen: { id: string; name: string; isCurrent: boolean; startsOn: string | null }[] = [];
  for (const row of enrolments) {
    if (!row.academic_session_id || !row.academic_year) continue;
    if (seen.some((year) => year.id === row.academic_session_id)) continue;
    seen.push({
      id: row.academic_session_id,
      name: row.academic_year,
      isCurrent: row.is_current_session,
      startsOn: row.session_start,
    });
  }

  // The anchor every other year is described against. A family with no child in
  // the current session has no anchor, and every year they DO have is then
  // simply "not now" — which `tense` reports as past, the safer of the two
  // since it is the one that reads as a closed record.
  const currentStart = seen.find((year) => year.isCurrent)?.startsOn ?? null;

  const years: Omit<PortalYear, 'classLabel'>[] = seen.map((year) => ({
    id: year.id,
    name: year.name,
    isCurrent: year.isCurrent,
    tense: year.isCurrent
      ? ('current' as const)
      : currentStart && year.startsOn && year.startsOn > currentStart
        ? ('future' as const)
        : ('past' as const),
  }));

  /**
   * A family login with no children attached is still a signed-in user.
   *
   * This used to `return null`, which `requireParentPortal` turns into
   * `redirect('/login')` — and that is the worst available answer for two
   * reasons. It shows a login screen to somebody whose session is perfectly
   * good, which is indistinguishable from being timed out; and the middleware
   * sends a family login at /login straight back to /parent, so the pair can
   * bounce a half-activated account between them until the browser gives up.
   *
   * The premise it rested on — "no honest empty state to show it in" — was
   * simply not true. Every page in this portal already renders one when
   * `activeChild` is null, because an administrator previewing the portal is in
   * exactly this position: see the `PreviewNotice` in `parent/page.tsx` and its
   * six siblings. An unlinked family login gets the same treatment, stays
   * signed in, and can be fixed by the school without anybody re-typing a
   * password that was never wrong.
   */

  const store = await cookies();

  /**
   * The year, then the child within it — in that order, because the child list
   * depends on the year and not the other way round.
   *
   * A stored year that this family no longer has a child in is ignored rather
   * than honoured: the alternative is a portal that opens empty for somebody
   * whose child simply left, with a control they have to discover to fix it.
   * The fallback is the school's current session when the family is in it, and
   * otherwise the most recent year they were.
   */
  const storedYear = store.get(ACTIVE_YEAR_COOKIE)?.value;
  const activeYear =
    years.find((year) => year.id === storedYear) ??
    years.find((year) => year.isCurrent) ??
    years[0] ??
    null;

  /*
    One entry per child. An enrolment with no session at all still has to appear
    somewhere or the child vanishes from a portal their parent can see them in,
    so those rows ride along with whichever year is active.
  */
  const children = activeYear
    ? enrolments.filter(
        (child) =>
          child.academic_session_id === activeYear.id || child.academic_session_id === null,
      )
    : enrolments;

  const selected = store.get(ACTIVE_CHILD_COOKIE)?.value;
  const activeChild =
    children.find((child) => child.id === selected) ??
    /*
      The stored child is last year's row for the same person — which is exactly
      what happens the moment somebody switches year — so fall back to the same
      ADMISSION NUMBER in this year before falling back to the first child. A
      parent of three who switches year should still be looking at the child
      they were looking at.
    */
    (() => {
      const previous = enrolments.find((child) => child.id === selected);
      if (!previous?.admission_no) return null;
      return children.find((child) => child.admission_no === previous.admission_no) ?? null;
    })() ??
    children[0] ??
    null;

  /**
   * The class each year is remembered by.
   *
   * Resolved LAST, because it depends on `activeChild` — and `activeChild`
   * depends on the active year, which depends on the year list. The chain only
   * runs one way, so the label is bolted on at the end rather than the list
   * being built twice.
   *
   * The match across years is by ADMISSION NUMBER, the same join the child
   * fallback above makes and for the same reason: a promotion copies a child
   * into a new `students` row with a new id, and the admission number is the one
   * column that survives it. Without a child to aim at (a preview login, or a
   * sibling who simply was not enrolled that year) it falls back to the distinct
   * classes the family had in the year, capped at two so a large family gets a
   * label rather than a paragraph.
   */
  const classLabelFor = (yearId: string): string | null => {
    const inYear = enrolments.filter((row) => row.academic_session_id === yearId);
    const mine = activeChild?.admission_no
      ? inYear.find((row) => row.admission_no === activeChild.admission_no)
      : undefined;

    const labels = [
      ...new Set(
        (mine ? [mine] : inYear)
          .map((row) => [row.class_name, row.section].filter(Boolean).join(' '))
          .filter((label) => label.length > 0),
      ),
    ];

    if (labels.length === 0) return null;
    return labels.length > 2 ? `${labels.slice(0, 2).join(', ')} +${labels.length - 2}` : labels.join(', ');
  };

  const datedYears: PortalYear[] = years.map((year) => ({
    ...year,
    classLabel: classLabelFor(year.id),
  }));

  return {
    years: datedYears,
    activeYear: datedYears.find((year) => year.id === activeYear?.id) ?? null,
    isReadOnlyYear: Boolean(activeYear) && !activeYear?.isCurrent,
    userId,
    schoolId: profile.school_id,
    role: profile.role,
    fullName: profile.full_name,
    guardian: guardian ?? null,
    isAdminPreview,
    children,
    activeChild,
    permissions,
  };
});

export async function requireParentPortal(): Promise<ParentPortalSession> {
  const session = await getParentPortalSession();
  if (!session) redirect('/login');
  return session;
}

/**
 * Portal session that additionally holds a grant on one portal page.
 *
 * Sends a refused caller back to the portal home rather than to /login: they are
 * signed in and entitled to be here, they simply may not open this. Bouncing
 * them to a sign-in screen would read as "your password is wrong", which is the
 * kind of wrong message that generates a phone call to the office.
 */
export async function requireParentPage(
  page: ParentPageKey,
  action: ParentAction = 'view',
): Promise<ParentPortalSession> {
  const session = await requireParentPortal();
  if (!parentCan({ role: session.role, permissions: session.permissions }, page, action)) {
    redirect('/parent?denied=' + page);
  }
  return session;
}

/**
 * Either family door: a parent at `/parent`, or a student at `/my`.
 *
 * ── What this exists to stop ───────────────────────────────────────────────
 * Chat is one feature reached from both portals, and its two portal actions —
 * `startConversationFromPortal` and `sendMessageFromPortal` — authorised through
 * `requireStudentPortal()`. That resolver looks up a `students` row for the
 * signed-in profile, which a PARENT does not have: it found none, decided this
 * caller belonged at the other portal, and redirected to `/parent`.
 *
 * So every parent who picked somebody to message was answered 303 and landed
 * back on their own home screen — no thread, no toast, no explanation, on a
 * page whose own copy says "Message the class teacher or the office, any time".
 * The student portal was unaffected, which is why it survived: the guard is
 * correct for `/my` and wrong for the half of the audience it also served.
 *
 * Resolving the parent portal first and falling back to the student one covers
 * both without either portal having to know about the other. A caller who
 * belongs to neither still ends up wherever their own resolver sends them.
 */
export async function requireFamilyPortal(): Promise<{ userId: string; schoolId: string }> {
  const parent = await getParentPortalSession();
  if (parent) return { userId: parent.userId, schoolId: parent.schoolId };

  const { requireStudentPortal } = await import('@/lib/auth/student-session');
  const student = await requireStudentPortal();
  return { userId: student.userId, schoolId: student.schoolId };
}

/** `parentCan` bound to a resolved session — for hiding a control, not for gating. */
export function sessionCan(
  session: Pick<ParentPortalSession, 'role' | 'permissions'>,
  page: ParentPageKey,
  action: ParentAction = 'view',
): boolean {
  return parentCan({ role: session.role, permissions: session.permissions }, page, action);
}
