import 'server-only';

import { publicStorageUrl } from '@/lib/storage/public';
import { createAdminClient, createClient } from '@/lib/supabase/server';

/**
 * A **door**: one way this person can enter the system.
 *
 * ── Why a door and not a school ────────────────────────────────────────────
 * The chooser started as a list of schools, which is right until one school
 * offers two ways in. A teacher whose own child attends the school she teaches
 * at has one membership there and two entirely different sessions behind it —
 * the dashboard, where she marks a register, and the family portal, where she
 * reads her daughter's report. Those are not one row with a toggle. They land
 * in different shells, carry different grants, and answer different questions.
 *
 * So the unit is (school × kind), and "which school?" and "as what?" are the
 * same question asked once. A school with one way in produces one door and the
 * distinction costs the user nothing.
 *
 * ── The evidence for each kind ─────────────────────────────────────────────
 * `staff` — a `school_members` row whose `coarse_role` is admin or staff.
 * `parent` — an active `guardians` row carrying this `profile_id`. That row is
 * what actually attaches somebody to a child, so it is what the door is built
 * from; the membership's `coarse_role` cannot express "and also a parent"
 * because there is only one of it per school (0195).
 * `student` — a live `students` row carrying this `profile_id`. That is where
 * `activateStudentAccounts` puts the link, and it is the ONLY evidence such a
 * login leaves anywhere.
 *
 * ── Why `student` had to be added ──────────────────────────────────────────
 * Because without it those logins could sign in nowhere at all. The student
 * activation desk mints `<username>@<code>.student.local` with `role:'parent'`
 * and a `school_id`, and links it from `students.profile_id` — never from
 * `guardians`. So the parent arm below found nothing, the staff arm found a
 * `coarse_role` of 'parent', no door was produced, and `signIn` read an empty
 * list as "this account is not attached to any school yet. Ask your
 * administrator." — a refusal that blamed the school for a credential sheet
 * the school itself had printed, on both the browser and the phone, while
 * `/settings/accounts` went on claiming those logins still worked. The whole
 * `(student)/my` route group and the `student` arm of `landingFor` sat behind
 * it as dead code.
 */
export type DoorKind = 'staff' | 'parent' | 'student';

export interface Door {
  schoolId: string;
  schoolName: string;
  schoolCode: string;
  logoUrl: string | null;
  address: string | null;
  kind: DoorKind;
  /** Named roles held here — staff doors. "Teacher, Accountant". */
  roleNames: string[];
  /**
   * The children this door is about — parent doors.
   *
   * On the sign-in screen because it is the only thing that tells two parent
   * doors apart at a glance: a father with a son at one school and a daughter
   * at another is choosing between his children, not between two words that
   * both say "Parent".
   *
   * A `student` door carries the one name it is about — the student's own — for
   * the same reason: it is what makes the card say something.
   */
  childNames: string[];
  /** True when the coarse role is `admin` — used only for the landing route. */
  isAdmin: boolean;
}

/**
 * Every way in, for one person.
 *
 * ── Why the service role ───────────────────────────────────────────────────
 * Every row is, by definition, about a tenant the session is not currently
 * scoped to — `current_school_id()` names one school and RLS admits that one.
 * Asked through the user's own client this could only ever return the school
 * they are already in, which is a quiet wrong answer rather than an error.
 *
 * The widening is one question — "where does THIS person belong?" — about a
 * `userId` the caller has already proved. Nothing here is reachable from the
 * browser; the actions in `@/features/auth/school-actions` are.
 *
 * @param onlySchoolId when the address named a school (a tenant subdomain),
 *   the answer is narrowed to it. Not filtered in the UI afterwards: a school
 *   this person also belongs to must not be sent to a browser that is only ever
 *   allowed to see one of them.
 */
export async function listDoors(userId: string, onlySchoolId?: string | null): Promise<Door[]> {
  const admin = createAdminClient();

  /**
   * All three parts of the question at once — this screen is on the critical
   * path of every sign-in, and each round trip is a whole hop the person waits
   * for.
   *
   * Neither the guardian rows nor the student row needs the membership list to
   * be asked for: both are "where is THIS person a guardian / a student", and
   * the school narrowing is a filter applied to the answer rather than a
   * condition the query needs. Asking them together keeps the whole lookup at
   * two waves however many kinds of evidence there are.
   */
  const [
    { data: memberships, error },
    { data: allGuardians },
    { data: allStudentRows },
  ] = await Promise.all([
    admin.rpc('memberships_for', { p_user: userId }),
    /*
      Not paged, and that is a decision rather than an omission.

      `scan-unbounded.mjs` classes `guardians` and `students` by TABLE, so both
      reads below are reported as growing with the roll. They do not: each is
      keyed on `profile_id = userId` and answers "where is THIS person a
      guardian / a student". The ceiling is one human belonging to a thousand
      schools, which is not a scale this platform has. Paging them would buy a
      second round trip on the one screen every sign-in waits for.
    */
    admin.from('guardians').select('id, school_id').eq('profile_id', userId).eq('is_active', true),
    /*
      "Is this login a student here?" — asked in the same wave, for the same
      reason the guardian rows are: it is a question about THIS person, not one
      that needs the membership list first, so it costs no extra hop.

      The live row only. A student carries one row per academic session and the
      promoted ones are history, which is the same rule `iam.current_student_id()`
      and `resolveStudentPortal` apply — a door built from a frozen row would
      open a portal that then resolves to nobody.
    */
    admin
      .from('students')
      .select('school_id, first_name, last_name')
      .eq('profile_id', userId)
      .eq('promoted', false)
      .eq('status', 'active'),
  ]);

  if (error || !memberships?.length) return [];

  const relevant = onlySchoolId
    ? memberships.filter((row) => row.school_id === onlySchoolId)
    : memberships;

  if (relevant.length === 0) return [];

  const schoolIds = relevant.map((row) => row.school_id);

  /*
    The narrowing the query used to do, done here instead. It still happens
    BEFORE anything is read about these guardians and before any door is built,
    so a school outside the address's reach is never looked up and never sent.
  */
  const allowed = new Set(schoolIds);
  const guardians = (allGuardians ?? []).filter((guardian) => allowed.has(guardian.school_id));

  /*
    The student rows, narrowed by exactly the same rule — a school the address
    does not reach is not a door, whatever the row says.

    Narrowed by the MEMBERSHIP list and not independently of it, because
    entering this door goes through `activate_membership`, which needs that row
    to exist. `profile_membership_sync` writes one for every profile whose role
    is admin, staff or parent — and a student login's role IS 'parent' (0197's
    backfill covered the ones minted before the trigger), so the membership is
    there. A student login somehow missing one would be refused at the door
    rather than listed and then refused, which is the honest order.
  */
  const studentRows = (allStudentRows ?? []).filter((row) => allowed.has(row.school_id));
  const studentSchools = new Set(studentRows.map((row) => row.school_id));

  /**
   * The children behind each parent door, and the crest on every card.
   *
   * One query for every guardian row rather than one per door: a parent at
   * three schools is three round trips otherwise, on a screen nobody has
   * finished loading yet. The students ride along on the link rows as an
   * embed — one FK from `guardian_students` to `students`, so there is nothing
   * for PostgREST to disambiguate — rather than a second round trip keyed on
   * the ids the first one returned.
   */
  const [{ data: schools }, { data: links }] = await Promise.all([
    admin.from('schools').select('id, logo_url, address').in('id', schoolIds),
    guardians.length
      ? admin
          .from('guardian_students')
          .select('guardian_id, students!guardian_students_student_id_fkey(first_name, last_name)')
          .in(
            'guardian_id',
            guardians.map((guardian) => guardian.id),
          )
      : Promise.resolve({ data: [] as never[] }),
  ]);

  const branding = new Map((schools ?? []).map((school) => [school.id, school]));

  const childNames = new Map<string, string[]>();
  if (guardians.length) {
    const schoolOf = new Map(guardians.map((guardian) => [guardian.id, guardian.school_id]));

    for (const link of links ?? []) {
      const schoolId = schoolOf.get(link.guardian_id);
      /*
        Through `unknown` because `src/types/database.ts` declares
        `Relationships: []` on every table, so no embed is typeable there and
        the select resolves to `SelectQueryError`. The relation is real — one
        FK, `guardian_students_student_id_fkey`, named explicitly above — and
        PostgREST answers a to-one embed with an object; the array arm is the
        same defensive normalisation `describeUser` does in `account-vault`.
      */
      const embedded = link.students as unknown as
        | { first_name: string | null; last_name: string | null }
        | { first_name: string | null; last_name: string | null }[]
        | null;
      const student = Array.isArray(embedded) ? (embedded[0] ?? null) : embedded;
      const name = [student?.first_name, student?.last_name].filter(Boolean).join(' ');
      if (!schoolId || !name) continue;
      childNames.set(schoolId, [...(childNames.get(schoolId) ?? []), name]);
    }
  }

  const parentSchools = new Set(guardians.map((guardian) => guardian.school_id));

  const doors: Door[] = [];

  for (const row of relevant) {
    const base = {
      schoolId: row.school_id,
      schoolName: row.school_name,
      schoolCode: row.school_code,
      // An address, not the stored path: the mobile apps read this field as-is.
      logoUrl: publicStorageUrl('logos', branding.get(row.school_id)?.logo_url),
      address: branding.get(row.school_id)?.address ?? null,
    };

    if (row.coarse_role === 'admin' || row.coarse_role === 'staff') {
      doors.push({
        ...base,
        kind: 'staff',
        roleNames: row.role_names ?? [],
        childNames: [],
        isAdmin: row.coarse_role === 'admin',
      });
    }

    if (parentSchools.has(row.school_id)) {
      doors.push({
        ...base,
        kind: 'parent',
        roleNames: [],
        childNames: (childNames.get(row.school_id) ?? []).sort((a, b) => a.localeCompare(b)),
        isAdmin: false,
      });
    }

    /*
      The student's own door. Independent of the two above on purpose: a child
      who is also enrolled as a student and whose login happens to carry a
      guardian row would hold both, and the pair is a real pair.
    */
    if (studentSchools.has(row.school_id)) {
      doors.push({
        ...base,
        kind: 'student',
        roleNames: [],
        childNames: studentRows
          .filter((student) => student.school_id === row.school_id)
          .map((student) => [student.first_name, student.last_name].filter(Boolean).join(' '))
          .filter((name) => name.length > 0),
        isAdmin: false,
      });
    }
  }

  /*
    School name first, then by kind — so the doors of one school sit together
    and always in the same order (parent, staff, student, as it happens: the
    comparison is on the kind's own name). A list that reshuffles because a
    role name changed is one somebody has to re-read every time.
  */
  return doors.sort(
    (a, b) => a.schoolName.localeCompare(b.schoolName) || a.kind.localeCompare(b.kind),
  );
}

/**
 * How many ways in the CALLER has — the number the avatar menu needs.
 *
 * Resolves the caller from the verified cookie rather than taking an argument,
 * so it is safe to drop into a layout's `Promise.all` before the session has
 * resolved: `getClaims()` verifies locally, with no round trip.
 *
 * @param onlySchoolId narrows to one school, so a tenant subdomain never offers
 *   a switch to a school it is not supposed to admit knowing about.
 */
export async function countMyDoors(onlySchoolId?: string | null): Promise<number> {
  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const userId = claimsData?.claims?.sub;
  if (!userId) return 0;

  return (await listDoors(userId, onlySchoolId)).length;
}
