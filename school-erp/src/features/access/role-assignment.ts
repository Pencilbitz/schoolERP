import 'server-only';

import { createAdminClient } from '@/lib/supabase/server';
import { selectAll, selectAllIn } from '@/lib/supabase/select-all';

/** A staff role somebody can be given, with how much of the app it opens. */
export interface AssignableRole {
  id: string;
  name: string;
  description: string | null;
  /** Pages it grants at all — "3 pages", so an empty role is visible before it is given. */
  pages: number;
}

/** One member of staff, and every role they hold at this school. */
export interface StaffRoleRow {
  id: string;
  name: string;
  employee_no: string | null;
  /** "Teacher · Academics" — what tells two Deepas apart. */
  detail: string;
  has_login: boolean;
  login_enabled: boolean;
  /** An administrator opens everything whatever role they hold. */
  is_admin: boolean;
  is_self: boolean;
  /**
   * The roles held. With a login, read from the membership — what is actually
   * enforced. Without one, the single role on the staff record, which the login
   * will be created with.
   */
  role_ids: string[];
}

/**
 * How many people hold each role here — every role they hold, not only the main
 * one on `profiles.role_id`.
 *
 * Counting the pointer was right while a person held one role. Since Role
 * assignment gives several, it undercounts every role that is somebody's second:
 * a Teacher who is also the Accountant would count only once, under whichever
 * sorts first.
 */
export async function countRoleHolders(schoolId: string): Promise<Map<string, number>> {
  const admin = createAdminClient();
  const members = await selectAll(
    () => admin.from('school_members').select('id').eq('school_id', schoolId),
    { label: 'school_members/role-counts' },
  );
  const held = await selectAllIn(
    members.map((row) => row.id),
    (chunk) => admin.from('school_member_roles').select('member_id, role_id').in('member_id', chunk),
    { orderBy: null, label: 'school_member_roles/role-counts' },
  );
  const counts = new Map<string, number>();
  for (const row of held) counts.set(row.role_id, (counts.get(row.role_id) ?? 0) + 1);
  return counts;
}

/** Everybody holding one role at this school, as the role editor lists them. */
export async function loadRoleMembers(
  schoolId: string,
  roleId: string,
): Promise<{ id: string; full_name: string | null; email: string | null; is_active: boolean }[]> {
  const admin = createAdminClient();
  // A role id is one school's — the same-school trigger on this table keeps a
  // membership from holding another school's role — and the membership read
  // below is pinned to the school as well.
  const held = await selectAll(
    () => admin.from('school_member_roles').select('member_id').eq('role_id', roleId),
    { orderBy: 'member_id', label: 'school_member_roles/role-members' },
  );
  const members = await selectAllIn(
    held.map((row) => row.member_id),
    (chunk) =>
      admin.from('school_members').select('id, user_id').eq('school_id', schoolId).in('id', chunk),
    { label: 'school_members/role-members' },
  );
  const people = await selectAllIn(
    members.map((row) => row.user_id),
    (chunk) =>
      admin.from('profiles').select('id, full_name, email, is_active').in('id', chunk),
    { label: 'profiles/role-members' },
  );
  return people.sort((a, b) => (a.full_name ?? '').localeCompare(b.full_name ?? ''));
}

export interface RoleAssignmentData {
  staff: StaffRoleRow[];
  roles: AssignableRole[];
  /** The role every parent login is given, or null if the school has none yet. */
  parentRole: { id: string; name: string; pages: number } | null;
  parentLogins: number;
}

/**
 * Everything Settings → Role assignment shows.
 *
 * Read through the service role, scoped to `schoolId` on every query, and only
 * ever called after `requirePage('roles')` has passed. The page belongs to the
 * `roles` grant, while the rows it lists sit behind `staff` and `accounts`
 * policies — a role editor who may not open the staff room would otherwise be
 * shown an empty list and told nobody works here.
 */
export async function loadRoleAssignment(
  schoolId: string,
  userId: string,
): Promise<RoleAssignmentData> {
  const admin = createAdminClient();

  const [roles, grants, staff, { count: parentLogins }] = await Promise.all([
    selectAll(
      () =>
        admin
          .from('roles')
          .select('id, name, description, scope, created_at')
          .eq('school_id', schoolId),
      { label: 'roles/role-assignment' },
    ),
    selectAll(
      () => admin.from('role_permissions').select('id, role_id').eq('school_id', schoolId),
      { label: 'role_permissions/role-assignment' },
    ),
    selectAll(
      () =>
        admin
          .from('staff')
          .select(
            'id, first_name, last_name, employee_no, department, designation, role_id, profile_id, login_enabled',
          )
          .eq('school_id', schoolId)
          .eq('status', 'active'),
      { label: 'staff/role-assignment' },
    ),
    admin
      .from('guardians')
      .select('id', { count: 'exact', head: true })
      .eq('school_id', schoolId)
      .not('profile_id', 'is', null),
  ]);

  const pagesByRole = new Map<string, number>();
  for (const row of grants) pagesByRole.set(row.role_id, (pagesByRole.get(row.role_id) ?? 0) + 1);

  const profileIds = staff
    .map((row) => row.profile_id)
    .filter((value): value is string => Boolean(value));

  const [accounts, members] = await Promise.all([
    selectAllIn(profileIds, (chunk) => admin.from('profiles').select('id, role').in('id', chunk), {
      label: 'profiles/role-assignment',
    }),
    selectAllIn(
      profileIds,
      (chunk) =>
        admin
          .from('school_members')
          .select('id, user_id')
          .eq('school_id', schoolId)
          .in('user_id', chunk),
      { label: 'school_members/role-assignment' },
    ),
  ]);

  const held = await selectAllIn(
    members.map((row) => row.id),
    (chunk) => admin.from('school_member_roles').select('member_id, role_id').in('member_id', chunk),
    // No `id` to page on; a chunk of memberships holds a handful of rows each.
    { orderBy: null, label: 'school_member_roles/role-assignment' },
  );

  const accountRole = new Map(accounts.map((row) => [row.id, row.role] as const));
  const memberOf = new Map(members.map((row) => [row.user_id, row.id] as const));
  const rolesOf = new Map<string, string[]>();
  for (const row of held) rolesOf.set(row.member_id, [...(rolesOf.get(row.member_id) ?? []), row.role_id]);

  const staffRoles = roles.filter((role) => role.scope === 'staff');
  const known = new Set(staffRoles.map((role) => role.id));
  const nameOf = new Map(staffRoles.map((role) => [role.id, role.name] as const));
  const byName = (a: string, b: string) => (nameOf.get(a) ?? '').localeCompare(nameOf.get(b) ?? '');

  const rows: StaffRoleRow[] = staff
    .map((row) => {
      const member = row.profile_id ? memberOf.get(row.profile_id) : undefined;
      const kind = row.profile_id ? accountRole.get(row.profile_id) : undefined;
      const ids = row.profile_id
        ? (member ? (rolesOf.get(member) ?? []) : [])
        : row.role_id
          ? [row.role_id]
          : [];
      return {
        id: row.id,
        name: [row.first_name, row.last_name].filter(Boolean).join(' '),
        employee_no: row.employee_no,
        detail: [row.designation, row.department].filter(Boolean).join(' · '),
        has_login: Boolean(row.profile_id),
        login_enabled: row.login_enabled,
        is_admin: kind === 'admin' || kind === 'super_admin',
        is_self: row.profile_id === userId,
        role_ids: ids.filter((id) => known.has(id)).sort(byName),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  // The same rule `resolveParentRoleId` mints logins with: the oldest parent role.
  const parent = roles
    .filter((role) => role.scope === 'parent')
    .sort((a, b) => a.created_at.localeCompare(b.created_at))[0];

  return {
    staff: rows,
    roles: staffRoles
      .map((role) => ({
        id: role.id,
        name: role.name,
        description: role.description,
        pages: pagesByRole.get(role.id) ?? 0,
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    parentRole: parent
      ? { id: parent.id, name: parent.name, pages: pagesByRole.get(parent.id) ?? 0 }
      : null,
    parentLogins: parentLogins ?? 0,
  };
}
