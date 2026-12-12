import type { Metadata } from 'next';
import Link from 'next/link';
import { Wand2 } from '@/components/icon-set';

import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { readIssuedPasswordStates, type IssuedPasswordState } from '@/lib/auth/issued-password';
import { requirePage } from '@/lib/auth/session';
import { selectAll, selectAllIn } from '@/lib/supabase/select-all';
import { createClient } from '@/lib/supabase/server';
import { AccountActivation, type StaffOption as StaffRow } from './account-activation';
import { AccountTabs } from './account-tabs';
import type { PasswordInfo } from './login-tools';
import { ParentDirectory, type ParentRow } from './parent-directory';

export const metadata: Metadata = { title: 'User accounts' };

/**
 * One screen for every login (2026-12-03).
 *
 * Three settings tiles used to lead to two pages — "Create Logins", "Parent App
 * Logins" (the same page on its other tab) and "User Accounts" at
 * /settings/users. Staff and Parents are the two tabs of this page: each creates
 * logins, sets and resets passwords and switches logins on and off. A third
 * tab, "All users", listed every profile with its role from 2026-12-03 until it
 * was taken out on 2026-12-04; /settings/users now lands here.
 */

const PRIVATE: PasswordInfo = { state: 'private', mustChange: false, issuedAt: null };

/** What the Password column shows for a login, from its 0639 row (or none). */
function passwordInfo(state: IssuedPasswordState | undefined): PasswordInfo {
  if (!state) return PRIVATE;
  if (state.stored) {
    return { state: 'stored', mustChange: state.mustChange, issuedAt: state.issuedAt };
  }
  if (state.source === 'otp') return { state: 'otp', mustChange: false, issuedAt: state.issuedAt };
  return PRIVATE;
}

/**
 * Every login this school issues, on one screen.
 *
 * Staff and parents were two desks at two addresses — the parent directory lived
 * at /settings/parents and the staff desk here, with a banner in between
 * explaining which one you wanted. They do the same job (turn somebody already
 * on the roll into somebody who can sign in), differ only in what the username
 * is derived from, and are used in the same sitting when a year starts. So they
 * are two tabs of one page now, and the old address redirects into the Parents
 * tab.
 *
 * A third desk used to sit here: one login per STUDENT, named after the
 * admission number, opening `/my`. It is gone. A family already gets an account
 * from the Parents tab — one per adult, keyed on the mobile number and covering
 * every child that shares it — and having both meant two answers to "who signs
 * in for this child" and two sets of credentials to send. `activateStudentAccounts`
 * survives untouched; the screen that made more of them does not.
 *
 * ── Do the sheets the old desk printed still open anything? ─────────────────
 * Yes, and here is the evidence rather than the assurance — because the
 * assurance is what kept a dead end invisible for as long as it was one.
 *
 * `activateStudentAccounts` mints the profile with `role: 'parent'` and leaves
 * exactly ONE trace of what it made: `students.profile_id`. It writes no
 * `guardians` row. `listDoors` (src/lib/auth/doors.ts) used to emit a parent
 * door only for an ACTIVE `guardians` row carrying that `profile_id`, so for a
 * student login it answered `[]` — and because `profile.school_id` was set,
 * `signIn` signed them straight back out with "This account is not attached to
 * any school yet. Ask your administrator.", a sentence that blamed the school
 * for a door model with no door for them. `finishMobileSignIn` refused the same
 * way, which made every sheet the old desk printed open nothing anywhere and
 * put the whole `(student)/my` group behind it.
 *
 * `listDoors` now emits a third `DoorKind`, `student`, built from
 * `students.profile_id` — the only evidence such a login leaves, which is why
 * that column and not a `guardians` row is what the door is read from. So the
 * sheets work because a door is derived from the thing the minting actually
 * wrote. If that derivation is ever removed, this paragraph is false again: do
 * not restate it as a promise, re-read `listDoors`.
 *
 * Both read through the RLS-bound client and are gated on `accounts` — the same
 * grant, because creating a login is the same act whoever it is for.
 */

/**
 * `9000000001@demo.staff.local` -> `9000000001`; a real address is left whole.
 *
 * A synthetic domain is noise on a screen that has already said, once, at the
 * top, what the domain is. A real address is not noise: it is the entire thing
 * the person types.
 */
function shortLogin(email: string | null): string | null {
  if (!email) return null;
  return /\.(staff|student|parent)\.local$/i.test(email) ? email.split('@')[0] : email;
}

export default async function AccountsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const session = await requirePage('accounts');

  const supabase = await createClient();
  const isAdmin = session.role === 'admin' || session.role === 'super_admin';

  // Wrapped once in a real promise because two things wait on it below, and a
  // PostgREST builder sends its request again every time it is `.then`-ed.
  const staffRead = Promise.resolve(
    supabase
      .from('staff')
      .select(
        'id, first_name, last_name, employee_no, phone, email, department, designation, role_id, profile_id, username, login_enabled, status',
      )
      .eq('status', 'active')
      .order('first_name'),
  );

  /*
    The address each existing login actually signs in with.

    `staff.username` is written by `activateStaffAccounts` and is null for every
    account minted another way — the seeded administrator, anybody attached by
    the "already has an account" link, a profile created before this screen
    existed. Those rows have a login and no name for it, and the badge rendered
    as an empty pill: a member of staff who plainly can sign in, next to a blank
    where the answer to "as what?" belongs.

    Chained on the staff read rather than awaited after the whole wave, so it
    costs one round trip behind the staff list and not one behind the slowest
    paged read. In chunks, because one `.in()` naming every staff login is a URL
    long enough for the proxy to refuse — and supabase-js retries that refusal
    for about nine seconds before handing back nothing.
  */
  const loginsRead = staffRead.then(({ data }) =>
    selectAllIn(
      (data ?? [])
        .map((row) => row.profile_id)
        .filter((value): value is string => Boolean(value)),
      (chunk) => supabase.from('profiles').select('id, email').in('id', chunk),
      { label: 'profiles/accounts-desk-logins' },
    ),
  );

  const [
    { data: staff },
    logins,
    { data: roles },
    guardians,
    links,
    students,
    { data: parentRoles },
    parentProfiles,
    { data: sessions },
    params,
  ] = await Promise.all([
    staffRead,
    loginsRead,
    // The role each login is minted with. Read separately rather than embedded:
    // `staff.role_id` is a nullable FK and PostgREST would drop the staff who
    // have no role at all — which is precisely the row this screen must warn
    // about, because `activateStaffAccounts` copies it onto the profile and a
    // login with none opens a dashboard with every page refused.
    supabase.from('roles').select('id, name').eq('scope', 'staff'),
    /*
     * Paged, all three of them, because this screen is the one that operates at
     * family scale.
     *
     * A school of eight thousand families has more than a thousand guardians,
     * more than a thousand links and more than a thousand parent logins — and
     * PostgREST stops at a thousand without saying so. Unpaged, the credential
     * desk for a large school simply does not list most of its parents, shows
     * the wrong children against the ones it does, and reports a role of "none"
     * for parents who have one. The last of those is the worst: it is not a
     * blank, it is an operator being invited to re-assign a role that already
     * exists (SCALE-PLAN.md OI-18).
     */
    selectAll<{
      id: string;
      // NOT NULL in the schema — and the directory's own type says so too.
      full_name: string;
      phone: string;
      email: string | null;
      relation: string;
      username: string | null;
      profile_id: string | null;
      login_enabled: boolean;
      credentials_sent_at: string | null;
      is_active: boolean;
      created_at: string;
    }>(
      () =>
        supabase
          .from('guardians')
          .select(
            'id, full_name, phone, email, relation, username, profile_id, login_enabled, credentials_sent_at, is_active, created_at',
          ),
      { orderBy: 'full_name', label: 'guardians/accounts-desk' },
    ),
    selectAll<{
      guardian_id: string;
      student_id: string;
      relation: string;
      is_primary: boolean;
    }>(
      () =>
        supabase.from('guardian_students').select('guardian_id, student_id, relation, is_primary'),
      { label: 'guardian_students/accounts-desk' },
    ),
    /*
      The children each parent is linked to, by name and class. Promoted rows
      are excluded because a link is about the year being taught: a child
      promoted out of this session has a row in both.

      Read here to NAME the linked children, and only on the server. The whole
      roll used to travel to the browser as well, for the "Add a child" menu —
      which drew the first two hundred of it. That menu searches the server now
      (`searchStudentsToLink`), so a school of eight thousand pays for none of
      them in the page.

      Paged like the guardians and links above, and for the same reason: past a
      thousand students the rest were missing here, so their parents showed as
      having no child linked — and were counted in the "no child linked" warning.
    */
    selectAll<{
      id: string;
      first_name: string;
      last_name: string | null;
      admission_no: string | null;
      class_name: string | null;
      section: string | null;
      academic_session_id: string | null;
    }>(
      () =>
        supabase
          .from('students')
          .select('id, first_name, last_name, admission_no, class_name, section, academic_session_id')
          .eq('status', 'active')
          .eq('promoted', false),
      { label: 'students/accounts-desk' },
    ),
    supabase.from('roles').select('id, name, scope').eq('scope', 'parent').order('name'),
    // Which portal role each login currently holds. Read separately rather
    // than embedded: `guardians.profile_id` is a nullable FK and PostgREST
    // would drop the parents who have no login at all — which are exactly the
    // rows this screen exists to act on.
    selectAll<{ id: string; role_id: string | null }>(
      () => supabase.from('profiles').select('id, role_id').eq('role', 'parent'),
      { label: 'profiles/accounts-desk' },
    ),
    // The academic year each child is enrolled for. Read as its own row set
    // rather than embedded, for the same reason the roles are: a student whose
    // `academic_session_id` is null is still a student this screen must list.
    supabase.from('academic_sessions').select('id, name'),
    searchParams,
  ]);

  // The issued-password state of every login, for the Password column. Only an
  // administrator can reveal one, so only an administrator's page reads it.
  const passwordStates = isAdmin
    ? await readIssuedPasswordStates(session.schoolId)
    : new Map<string, IssuedPasswordState>();

  const roleName = new Map((roles ?? []).map((role) => [role.id, role.name] as const));

  const loginEmail = new Map(logins.map((row) => [row.id, row.email] as const));

  const staffOptions: StaffRow[] = (staff ?? []).map((row) => ({
    id: row.id,
    first_name: row.first_name,
    last_name: row.last_name,
    employee_no: row.employee_no,
    phone: row.phone,
    email: row.email,
    department: row.department,
    designation: row.designation,
    role_name: row.role_id ? (roleName.get(row.role_id) ?? null) : null,
    // What they type. The stored username when this screen minted the account;
    // otherwise the local part of the address on the profile, which is the same
    // string for a synthetic `@code.staff.local` login and the whole address
    // for somebody signing in with a real one.
    username:
      row.username ??
      (row.profile_id ? shortLogin(loginEmail.get(row.profile_id) ?? null) : null),
    login_enabled: row.login_enabled,
    // `login_enabled` alone cannot answer "does an account exist" — it is false
    // for a login that was created and then disabled, and this screen must offer
    // that person a reset rather than a second account.
    has_login: Boolean(row.profile_id),
    password: row.profile_id ? passwordInfo(passwordStates.get(row.profile_id)) : null,
  }));

  const sessionName = new Map((sessions ?? []).map((row) => [row.id, row.name] as const));

  const studentById = new Map(students.map((student) => [student.id, student] as const));

  const childrenByGuardian = new Map<string, ParentRow['children']>();
  for (const link of links ?? []) {
    const student = studentById.get(link.student_id);
    if (!student) continue;
    const list = childrenByGuardian.get(link.guardian_id) ?? [];
    list.push({
      id: student.id,
      name: [student.first_name, student.last_name].filter(Boolean).join(' '),
      class_label: [student.class_name, student.section].filter(Boolean).join(' · '),
      admission_no: student.admission_no,
      academic_year: student.academic_session_id
        ? (sessionName.get(student.academic_session_id) ?? null)
        : null,
      relation: link.relation,
      is_primary: link.is_primary,
    });
    childrenByGuardian.set(link.guardian_id, list);
  }

  const roleIdByProfile = new Map(
    parentProfiles.map((row) => [row.id, row.role_id] as const),
  );

  const parents: ParentRow[] = guardians.map((guardian) => ({
    id: guardian.id,
    full_name: guardian.full_name,
    phone: guardian.phone,
    email: guardian.email,
    relation: guardian.relation,
    username: guardian.username,
    login_enabled: guardian.login_enabled,
    has_login: Boolean(guardian.profile_id),
    credentials_sent_at: guardian.credentials_sent_at,
    is_active: guardian.is_active,
    role_id: guardian.profile_id ? (roleIdByProfile.get(guardian.profile_id) ?? null) : null,
    children: childrenByGuardian.get(guardian.id) ?? [],
    password: guardian.profile_id ? passwordInfo(passwordStates.get(guardian.profile_id)) : null,
  }));

  /*
    What each desk's card says before you open it.

    Deliberately only two numbers per desk and no tile row of its own: both desks
    already open onto four of their own, and eight tiles above the first table is
    a page that has to be scrolled past rather than read. The exception is the
    childless count — a parent login with no child on it opens a portal with
    nothing in it, which is invisible on every screen in the product, including
    the parent's own — so it rides on the card as a warning rather than as a
    fifth tile nobody asked for.
  */
  const staffLive = staffOptions.filter((row) => row.login_enabled).length;
  const parentsLive = parents.filter((row) => row.login_enabled).length;
  const childless = parents.filter((row) => row.children.length === 0).length;

  return (
    <>
      <PageHeader
        title="User accounts"
        description="Create logins for staff and parents, see or set their passwords, send login details by SMS, email or app notification, and switch logins on or off — one person at a time or all at once. A parent login uses the mobile number and covers every child registered with it."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'User accounts' }]}
      />

      {/*
        The way in for somebody who has not done this before.

        Two desks side by side have no opinion about which to open first, and
        the order matters here more than on any other settings screen: the role
        is copied onto the profile as the account is minted, and a child linked
        after the fact does not retro-fill the portal a family has already
        signed in to. The guide is that opinion, on its own route, and this is
        the only sentence on this page that names it.
      */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button asChild variant="outline" className="gap-2">
          <Link href="/settings/accounts/guide">
            <Wand2 className="size-4" aria-hidden />
            Walk me through it
          </Link>
        </Button>
        <p className="text-xs text-muted-foreground">
          Follow six steps to set staff roles, create logins, check the parent list and send login details.
        </p>
      </div>

      <AccountTabs
        initial={params.tab}
        staffCount={staffOptions.length}
        staffActive={staffLive}
        parentCount={parents.length}
        parentActive={parentsLive}
        parentAlert={
          childless > 0
            ? `${childless} with no child linked`
            : null
        }
        staff={
          <AccountActivation
            staff={staffOptions}
            schoolCode={session.school.code}
            isAdmin={isAdmin}
          />
        }
        parents={
          <ParentDirectory
            parents={parents}
            parentRoles={(parentRoles ?? []).map((role) => ({ id: role.id, name: role.name }))}
            schoolCode={session.school.code}
            isAdmin={isAdmin}
          />
        }
      />
    </>
  );
}
