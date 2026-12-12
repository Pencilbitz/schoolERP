'use server';

import { revalidatePath } from 'next/cache';

import { describeError, fail, failed, invalid, ok, type ActionResult, refusal } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import { setLoginsEnabledSchema } from '@/features/accounts/schema';
import { isParentPageKey } from '@/lib/auth/parent-permissions';
import { auditedAction } from '@/lib/audit/with-audit';
import { selectAllIn } from '@/lib/supabase/select-all';
import {
  approvalGrantSchema,
  assignRoleSchema,
  customAccessSchema,
  permissionsSchema,
  roleDataScopeSchema,
  roleScreensSchema,
  roleSchema,
  staffRolesSchema,
} from '@/features/access/schema';

const PATHS = ['/settings/roles', '/settings/role-assignment', '/settings/accounts'];

export async function createRole(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = roleSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('roles', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('roles')
      .insert({ ...parsed.data, school_id: session.schoolId })
      .select('id')
      .single();

    if (error) {
      return fail(error.code === '23505' ? 'A role with that name already exists.' : describeError(error));
    }

    for (const path of PATHS) revalidatePath(path);
    return ok({ id: data.id });
  } catch (error) {
    return failed(error, { action: 'createRole' });
  }
}

export async function updateRole(id: string, input: unknown): Promise<ActionResult<null>> {
  const parsed = roleSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('roles', 'edit');
    const supabase = await createClient();

    /**
     * Scope is set once, at creation, and not editable.
     *
     * Flipping a role from staff to parent would leave every grant it holds
     * pointing at the wrong vocabulary — silently, because `role_permissions`
     * is untyped text. A school that picked wrong makes a new role; the old one
     * has users on it and changing what its permissions MEAN under their feet is
     * not an edit, it is a different role wearing the same name.
     */
    const { scope: _scope, ...editable } = parsed.data;
    void _scope;

    const { error } = await supabase.from('roles').update(editable).eq('id', id);
    if (error) {
      return fail(error.code === '23505' ? 'A role with that name already exists.' : describeError(error));
    }

    for (const path of PATHS) revalidatePath(path);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'updateRole' });
  }
}

/**
 * System roles (the seeded Administrator) are protected: deleting one would
 * strip the tenant of its only full-access role.
 */
export async function deleteRole(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('roles', 'edit');
    const supabase = await createClient();

    const { data: role } = await supabase
      .from('roles')
      .select('is_system, name')
      .eq('id', id)
      .maybeSingle();

    if (role?.is_system) return fail(`"${role.name}" is a system role and cannot be deleted.`);

    const { count } = await supabase
      .from('profiles')
      .select('id', { count: 'exact', head: true })
      .eq('role_id', id);

    if ((count ?? 0) > 0) {
      return fail(`${count} user${count === 1 ? '' : 's'} still hold this role. Reassign them first.`);
    }

    const { error } = await supabase.from('roles').delete().eq('id', id);
    if (error) return failed(error, { action: 'deleteRole' });

    for (const path of PATHS) revalidatePath(path);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'deleteRole' });
  }
}

/**
 * Replace a role's whole permission matrix in one write.
 *
 * Only granted rows are stored; an absent page key means no access, which keeps
 * the table small and makes "deny by default" the natural reading.
 */
export async function saveRolePermissions(input: unknown): Promise<ActionResult<null>> {
  const parsed = permissionsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('roles', 'edit');
    const supabase = await createClient();

    const { data: role } = await supabase
      .from('roles')
      .select('id, scope')
      .eq('id', parsed.data.roleId)
      .maybeSingle();
    if (!role) return fail('That role no longer exists.');

    /**
     * The vocabularies do not mix.
     *
     * `permissionsSchema` admits either set, because it cannot see which role is
     * being saved. Here we can: a staff role holding `parent_fees` would grant
     * nothing at all (no dashboard route asks for it) while looking like a
     * permission, and a parent role holding `students` would be a family login
     * carrying a grant that `can_access()` answers TRUE for — which is the one
     * mistake in this file that would actually matter.
     */
    const wantsParent = role.scope === 'parent';
    const mismatched = parsed.data.permissions.filter(
      (p) => isParentPageKey(p.page_key) !== wantsParent,
    );
    if (mismatched.length > 0) {
      return fail(
        wantsParent
          ? 'A parent role can only hold parent-portal permissions.'
          : 'A staff role cannot hold parent-portal permissions.',
      );
    }

    // Any grant at all keeps the row; a page with none is simply absent.
    const granted = parsed.data.permissions.filter(
      (p) => p.can_view || p.can_edit || p.can_approve || p.can_export || p.can_print,
    );

    const { error: deleteError } = await supabase
      .from('role_permissions')
      .delete()
      .eq('role_id', parsed.data.roleId);
    if (deleteError) return failed(deleteError, { action: 'saveRolePermissions' });

    if (granted.length > 0) {
      const { error: insertError } = await supabase.from('role_permissions').insert(
        granted.map((p) => ({
          school_id: session.schoolId,
          role_id: parsed.data.roleId,
          page_key: p.page_key,
          // Any grant without view is meaningless — you cannot export or print
          // a page you may not open. Normalise it here so the database's
          // can_do(), which requires can_view, agrees with what was ticked.
          can_view: true,
          can_edit: p.can_edit,
          can_approve: p.can_approve,
          can_export: p.can_export,
          can_print: p.can_print,
        })),
      );
      if (insertError) return failed(insertError, { action: 'saveRolePermissions' });
    }

    revalidatePath('/', 'layout');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'saveRolePermissions' });
  }
}

/**
 * Which screens this role may not open (0380).
 *
 * ── Why this is a second action and not part of `saveRolePermissions` ──────
 * Because the two answer to different rules and would have to be half-applied
 * together. A module grant is the data boundary — dropping one is enforced by
 * `can_access()` and by every RLS policy behind it. A screen denial is a door
 * closed inside a module the role still holds, enforced by the middleware. If
 * one write succeeded and the other failed, a single action would have to
 * report which half stood; two actions each stand or fall on their own, and the
 * editor saves grants first so a denial can never outlive the grant it refines.
 *
 * A denial on a module this role does not hold is dropped rather than refused:
 * it decides nothing (`requirePage` already turns them away at the module), and
 * keeping it would be a row that springs to life the day somebody widens the
 * role for an unrelated reason.
 */
export async function saveRoleScreens(input: unknown): Promise<ActionResult<null>> {
  const parsed = roleScreensSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('roles', 'edit');
    const supabase = await createClient();

    const { data: role } = await supabase
      .from('roles')
      .select('id, scope')
      .eq('id', parsed.data.roleId)
      .maybeSingle();
    if (!role) return fail('That role no longer exists.');

    const { data: held } = await supabase
      .from('role_permissions')
      .select('page_key')
      .eq('role_id', parsed.data.roleId)
      .eq('can_view', true);

    const granted = new Set((held ?? []).map((row) => row.page_key));
    const rows = parsed.data.denied
      .filter((entry) => granted.has(entry.page_key))
      .map((entry) => ({
        school_id: session.schoolId,
        role_id: parsed.data.roleId,
        page_key: entry.page_key,
        href: entry.href,
      }));

    const { error: deleteError } = await supabase
      .from('role_screen_denials')
      .delete()
      .eq('role_id', parsed.data.roleId);
    if (deleteError) return failed(deleteError, { action: 'saveRoleScreens' });

    if (rows.length > 0) {
      const { error: insertError } = await supabase.from('role_screen_denials').insert(rows);
      if (insertError) return failed(insertError, { action: 'saveRoleScreens' });
    }

    // Every layout, because the sidebar draws from the same list.
    revalidatePath('/', 'layout');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'saveRoleScreens' });
  }
}

/**
 * Move one approval grant, from the screen the approval happens on.
 *
 * ── Why this exists beside `saveRolePermissions` ───────────────────────────
 * Answering "who may sign for a concession?" used to mean leaving the queue,
 * finding the roles matrix, locating the Fees row among sixty pages and reading
 * a column of five checkboxes per role. So in practice nobody looked, and a
 * school ran for a term with one person able to approve and no idea who.
 *
 * This writes exactly one flag and touches nothing else the role holds. It
 * still requires the `roles` edit grant — a bursar cannot promote themselves
 * from the screen they are blocked on — and it still takes a reason, because
 * `permission.granted` is a high-severity audit event and the trail is the
 * whole point of splitting approval from editing.
 *
 * `can_view` is forced true alongside: `can()` refuses every action on a page
 * the role may not open, so an approve grant without view would be a switch
 * that reads as on and does nothing.
 */
export async function setApprovalGrant(input: unknown): Promise<ActionResult<null>> {
  const parsed = approvalGrantSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const handler = async (
    values: typeof parsed.data,
    session: { schoolId: string },
  ): Promise<null> => {
    const supabase = await createClient();

    const { data: role } = await supabase
      .from('roles')
      .select('id, name, scope')
      .eq('id', values.roleId)
      .maybeSingle();

    if (!role) throw new Error('That role no longer exists.');
    // A portal role is ticked against the parent vocabulary; granting it a
    // staff page key would store a permission no dashboard route ever asks for.
    if (role.scope === 'parent') {
      throw new Error('A parent-portal role cannot be given a staff approval.');
    }

    const { data: existing } = await supabase
      .from('role_permissions')
      .select('id, can_view, can_edit, can_approve, can_export, can_print')
      .eq('role_id', values.roleId)
      .eq('page_key', values.pageKey)
      .maybeSingle();

    if (existing) {
      /**
       * Revoking the last grant removes the row.
       *
       * `saveRolePermissions` stores only granted rows — "a page with none is
       * simply absent" — and leaving `can_view: true` behind after a revoke
       * would quietly hand the role the Fees page it never had, granted by a
       * switch that says Revoke.
       */
      const nothingLeft =
        !values.canApprove && !existing.can_edit && !existing.can_export && !existing.can_print;

      const { error } = nothingLeft
        ? await supabase.from('role_permissions').delete().eq('id', existing.id)
        : await supabase
            .from('role_permissions')
            .update({ can_approve: values.canApprove, can_view: true })
            .eq('id', existing.id);
      if (error) throw new Error(describeError(error));
    } else {
      // Nothing to revoke where nothing was granted — and inserting a row of
      // falses to record that would put "no access" in a table whose whole
      // reading is "a row means access".
      if (!values.canApprove) return null;

      const { error } = await supabase.from('role_permissions').insert({
        school_id: session.schoolId,
        role_id: values.roleId,
        page_key: values.pageKey,
        can_view: true,
        can_edit: false,
        can_approve: true,
        can_export: false,
        can_print: false,
      });
      if (error) throw new Error(describeError(error));
    }

    // Every screen re-reads the session's permissions, so the change has to
    // reach the whole tree rather than the two paths that show it.
    revalidatePath('/', 'layout');
    return null;
  };

  const describe = (_result: null, values: typeof parsed.data) => ({
    entityId: values.roleId,
    entityLabel: values.pageKey,
    after: { page_key: values.pageKey, can_approve: values.canApprove },
    // The reason is carried in the summary rather than left to the wrapper's
    // default, which only writes one when no summary is given. A permission
    // change whose trail says what happened but not why answers half the
    // question it exists for.
    summary: `${values.canApprove ? 'Granted' : 'Revoked'} approval on ${values.pageKey} (${values.reason})`,
  });

  // The event is chosen by direction rather than passed through, so the trail
  // says "granted" or "revoked" rather than "permission changed".
  return parsed.data.canApprove
    ? auditedAction({
        page: 'roles',
        event: 'permission.granted',
        schema: approvalGrantSchema,
        input,
        handler,
        describe,
      })
    : auditedAction({
        page: 'roles',
        event: 'permission.revoked',
        schema: approvalGrantSchema,
        input,
        handler,
        describe,
      });
}

/**
 * The one role a person holds here.
 *
 * ── Why this writes two tables ─────────────────────────────────────────────
 * A role lives in two places since 0195: `profiles.role_id`, which is what this
 * screen DISPLAYS, and `school_member_roles`, which is what `my_active_roles()`
 * — and therefore every grant and every RLS policy — actually ENFORCES.
 *
 * This used to update `profiles` alone and leave the rest to 0196's trigger.
 * That worked in one direction only. The trigger inserts the matching
 * membership row when a role is GIVEN, but a removal is `role_id = null` and
 * its insert is guarded on `new.role_id is not null`, so nothing happened at
 * all — and nothing in the application or the database has ever deleted a
 * `school_member_roles` row. Taking a role away therefore changed the label on
 * this screen to "No role (no access)" and left every grant in place.
 *
 * It was worse than a no-op. `activate_membership` copies the enforced role
 * back onto the profile when a door is entered, so the next sign-in restored
 * the role the administrator had just removed, in front of them.
 *
 * ── Why one RPC and not three writes ───────────────────────────────────────
 * This did the obvious thing next — delete the enforced rows, write the
 * pointer, put back the chosen one — and that was wrong in a way a server
 * action cannot fix from here, because those are three PostgREST round trips
 * and a server action is not a transaction.
 *
 * Between the DELETE landing and the `profiles` UPDATE landing, the database
 * sits in exactly the state 0495's door treats as "never synced": nothing
 * enforced, and `profiles.role_id` still naming a role of this school. A
 * person signing in during that window — which is precisely what somebody
 * whose access has just been changed is told to do — had the role ADOPTED and
 * written back. The administrator's UPDATE then nulled the pointer, and
 * nothing removed the row the door had re-inserted: the screen read "No role
 * (no access)" while every grant stayed live.
 *
 * Reordering cannot close that; whichever write lands first, the other state
 * is reachable. `set_member_role` (0496) closes it by doing both inside one
 * function, hence one transaction, so the window never exists. Any future
 * writer that splits those two writes re-opens it.
 *
 * The RPC re-checks the caller itself rather than trusting this one — the
 * lesson of 0287 — so the tenant boundary is drawn where the data is, not
 * here.
 */
export async function assignUserRole(input: unknown): Promise<ActionResult<null>> {
  const parsed = assignRoleSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('roles', 'edit');
    const supabase = await createClient();

    // The membership is the thing roles hang off. No membership means this
    // account cannot hold a role here at all, which is worth saying plainly
    // rather than reporting a successful save that granted nothing.
    const { data: member, error: memberError } = await supabase
      .from('school_members')
      .select('id')
      .eq('user_id', parsed.data.profileId)
      .eq('school_id', session.schoolId)
      .maybeSingle();

    if (memberError) return failed(memberError, { action: 'assignUserRole' });
    if (!member) return fail('That account does not belong to this school.');

    // One statement, because the two tables must move together.
    const { error } = await supabase.rpc('set_member_role', {
      p_profile: parsed.data.profileId,
      p_role_id: parsed.data.roleId,
    });

    // `set_member_role` RAISES rather than matching zero rows, so an error here
    // is a real refusal. That matters: a PostgREST write filtered out by an RLS
    // USING clause answers 204 with `error` null, which the previous shape read
    // as success and reported "Role updated." having changed nothing.
    if (error) return failed(error, { action: 'assignUserRole' });

    for (const path of PATHS) revalidatePath(path);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'assignUserRole' });
  }
}

/** What one save on Settings → Role assignment did. */
export interface StaffRolesOutcome {
  /** Logins whose roles were written. */
  updated: number;
  /** No login yet: the one role was saved on the staff record, for the login to take. */
  noLogin: number;
  /** Administrators (full access whatever their role) and the person saving. */
  skipped: number;
  /** Names that could not be saved, with nothing changed for them. */
  failedNames: string[];
}

/**
 * Write the roles a batch of staff hold, at THIS school.
 *
 * ── Where a role lives ─────────────────────────────────────────────────────
 * Three places, and each screen reads a different one:
 *
 *   school_member_roles   every role held here — what RLS and the session OR
 *                         together, so this is the one that grants anything
 *   profiles.role_id      one of them, the "main" role legacy checks still read
 *   staff.role_id         one of them, what the Staff desk shows and what a
 *                         login is minted with when it does not exist yet
 *
 * The staff form writes only the last, so a role changed there after the login
 * existed never reached the login. This writes all three.
 *
 * ── Order ──────────────────────────────────────────────────────────────────
 * Grant first, then remove. At no instant does the membership hold no role,
 * which is the state `activate_membership` (0495) answers by adopting whatever
 * `profiles.role_id` names — the trap `set_member_role` (0496) exists to avoid.
 * The cost is a moment of holding old and new together, not a moment of none.
 *
 * Written through the service role, after the caller has been checked for
 * `roles` edit: the membership tables' own policies key on the `accounts` grant,
 * and a role editor who may not mint logins may still decide who holds what.
 * Every read and write below is pinned to the caller's school.
 */
async function applyStaffRoles(
  schoolId: string,
  userId: string,
  staffIds: string[],
  roleIds: string[],
  mode: 'replace' | 'add',
): Promise<ActionResult<StaffRolesOutcome>> {
  const admin = createAdminClient();
  const outcome: StaffRolesOutcome = { updated: 0, noLogin: 0, skipped: 0, failedNames: [] };

  const { data: roles, error: rolesError } = await admin
    .from('roles')
    .select('id, name, scope')
    .eq('school_id', schoolId);
  if (rolesError) return failed(rolesError, { action: 'setStaffRoles' });

  const roleById = new Map((roles ?? []).map((role) => [role.id, role] as const));
  for (const id of roleIds) {
    const role = roleById.get(id);
    if (!role) return fail('One of those roles no longer exists. Reload the page and try again.');
    if (role.scope !== 'staff') {
      return fail('Parents always keep the default Parent role. Pick staff roles only.');
    }
  }

  const staff = await selectAllIn(
    staffIds,
    (chunk) =>
      admin
        .from('staff')
        .select('id, first_name, last_name, role_id, profile_id')
        .eq('school_id', schoolId)
        .in('id', chunk),
    { label: 'staff/role-assignment-write' },
  );

  const profileIds = staff
    .map((row) => row.profile_id)
    .filter((value): value is string => Boolean(value));

  const [accounts, members] = await Promise.all([
    selectAllIn(profileIds, (chunk) => admin.from('profiles').select('id, role').in('id', chunk), {
      label: 'profiles/role-assignment-write',
    }),
    selectAllIn(
      profileIds,
      (chunk) =>
        admin
          .from('school_members')
          .select('id, user_id')
          .eq('school_id', schoolId)
          .in('user_id', chunk),
      { label: 'school_members/role-assignment-write' },
    ),
  ]);

  const accountRole = new Map(accounts.map((row) => [row.id, row.role] as const));
  const memberByUser = new Map(members.map((row) => [row.user_id, row.id] as const));

  // What each membership already holds — needed only to ADD on top of it.
  const held = new Map<string, string[]>();
  if (mode === 'add') {
    const rows = await selectAllIn(
      [...memberByUser.values()],
      (chunk) => admin.from('school_member_roles').select('member_id, role_id').in('member_id', chunk),
      // No `id` column to page on; each chunk of memberships holds a handful of rows.
      { orderBy: null, label: 'school_member_roles/role-assignment-write' },
    );
    for (const row of rows) held.set(row.member_id, [...(held.get(row.member_id) ?? []), row.role_id]);
  }

  /** Keep the current main role while it is still held; otherwise the first staff role by name. */
  function mainRole(current: string | null, target: string[]): string {
    if (current && target.includes(current)) return current;
    const named = target.filter((id) => roleById.get(id)?.scope === 'staff');
    named.sort((a, b) => roleById.get(a)!.name.localeCompare(roleById.get(b)!.name));
    return named[0] ?? target[0];
  }

  const grants: { member_id: string; role_id: string }[] = [];
  const replacing: string[] = [];
  const profileMain = new Map<string, string[]>(); // main role → profile ids
  const staffMain = new Map<string, string[]>(); // main role → staff ids
  const push = (map: Map<string, string[]>, key: string, id: string) =>
    map.set(key, [...(map.get(key) ?? []), id]);

  for (const row of staff) {
    const name = [row.first_name, row.last_name].filter(Boolean).join(' ');

    if (!row.profile_id) {
      // No login yet, so no membership: one role, on the staff record, which
      // `activateStaffAccounts` copies onto the login when it is created. Adding
      // to somebody who already has one leaves it alone — there is nowhere to
      // put a second.
      const next = mode === 'add' && row.role_id ? row.role_id : mainRole(row.role_id, roleIds);
      if (next !== row.role_id) push(staffMain, next, row.id);
      outcome.noLogin += 1;
      continue;
    }

    const kind = accountRole.get(row.profile_id);
    if (row.profile_id === userId || kind === 'admin' || kind === 'super_admin') {
      outcome.skipped += 1;
      continue;
    }

    const member = memberByUser.get(row.profile_id);
    if (!member) {
      outcome.failedNames.push(name);
      continue;
    }

    const target =
      mode === 'add' ? [...new Set([...(held.get(member) ?? []), ...roleIds])] : roleIds;
    const main = mainRole(row.role_id, target);

    for (const role_id of target) grants.push({ member_id: member, role_id });
    if (mode === 'replace') replacing.push(member);
    push(profileMain, main, row.profile_id);
    if (main !== row.role_id) push(staffMain, main, row.id);
    outcome.updated += 1;
  }

  // 1. Grant.
  for (let at = 0; at < grants.length; at += 500) {
    const { error } = await admin
      .from('school_member_roles')
      .upsert(grants.slice(at, at + 500), { onConflict: 'member_id,role_id', ignoreDuplicates: true });
    if (error) return failed(error, { action: 'setStaffRoles' });
  }

  // 2. Then take away the STAFF roles no longer held. Every person in a replace
  //    ends with exactly `roleIds` of those, so one statement per chunk covers
  //    them all. A parent role on the same login is not this screen's to touch.
  const dropped = (roles ?? [])
    .filter((role) => role.scope === 'staff' && !roleIds.includes(role.id))
    .map((role) => role.id);
  for (let at = 0; dropped.length > 0 && at < replacing.length; at += 200) {
    const { error } = await admin
      .from('school_member_roles')
      .delete()
      .in('member_id', replacing.slice(at, at + 200))
      .in('role_id', dropped);
    if (error) return failed(error, { action: 'setStaffRoles' });
  }

  // 3. The single-role pointers. The profile's only where this school is the
  //    account's active one — the pointer means "the role in the school on
  //    screen", and the membership above already holds the grant either way.
  for (const [main, ids] of profileMain) {
    for (let at = 0; at < ids.length; at += 200) {
      const { error } = await admin
        .from('profiles')
        .update({ role_id: main })
        .in('id', ids.slice(at, at + 200))
        .eq('school_id', schoolId);
      if (error) return failed(error, { action: 'setStaffRoles' });
    }
  }
  for (const [main, ids] of staffMain) {
    for (let at = 0; at < ids.length; at += 200) {
      const { error } = await admin
        .from('staff')
        .update({ role_id: main })
        .in('id', ids.slice(at, at + 200))
        .eq('school_id', schoolId);
      if (error) return failed(error, { action: 'setStaffRoles' });
    }
  }

  for (const path of PATHS) revalidatePath(path);
  revalidatePath('/staff');
  return ok(outcome);
}

/**
 * Give one or more members of staff their roles — Settings → Role assignment.
 *
 * Staff only. A parent login always holds the school's default Parent role,
 * and what a family can open is changed by editing that role, not by moving
 * families between roles.
 */
export async function setStaffRoles(input: unknown): Promise<ActionResult<StaffRolesOutcome>> {
  const parsed = staffRolesSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('roles', 'edit');
    return await applyStaffRoles(
      session.schoolId,
      session.userId,
      parsed.data.staffIds,
      parsed.data.roleIds,
      parsed.data.mode,
    );
  } catch (error) {
    return failed(error, { action: 'setStaffRoles' });
  }
}

/**
 * "Particular access": a role made for one member of staff, which becomes the
 * role they hold.
 *
 * It starts empty, or as a copy of an existing staff role — its page
 * permissions, the screens it withholds and how much data it sees — so the
 * usual case, "a Teacher who also does admissions", is one role opened and
 * one module ticked rather than forty. The caller opens it next to tick pages.
 */
export async function createCustomAccess(
  input: unknown,
): Promise<ActionResult<{ roleId: string; name: string; outcome: StaffRolesOutcome }>> {
  const parsed = customAccessSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('roles', 'edit');
    const supabase = await createClient();
    const admin = createAdminClient();

    const { data: person, error: personError } = await admin
      .from('staff')
      .select('id, first_name, last_name, profile_id')
      .eq('id', parsed.data.staffId)
      .eq('school_id', session.schoolId)
      .maybeSingle();
    if (personError) return failed(personError, { action: 'createCustomAccess' });
    if (!person) return fail('That member of staff is no longer on the roll.');
    if (person.profile_id === session.userId) return fail('You cannot change your own access.');
    if (person.profile_id) {
      const { data: account } = await admin
        .from('profiles')
        .select('role')
        .eq('id', person.profile_id)
        .maybeSingle();
      if (account?.role === 'admin' || account?.role === 'super_admin') {
        return fail('Administrators already have full access.');
      }
    }

    const base = parsed.data.copyFromRoleId ?? null;
    if (base) {
      const { data: from } = await supabase
        .from('roles')
        .select('id, scope')
        .eq('id', base)
        .maybeSingle();
      if (!from) return fail('The role to copy from no longer exists.');
      if (from.scope !== 'staff') return fail('Only a staff role can be copied for a member of staff.');
    }

    // "<Name> (custom)", numbered if the school already has one.
    const fullName = [person.first_name, person.last_name].filter(Boolean).join(' ');
    const { data: existing } = await supabase.from('roles').select('name');
    const taken = new Set((existing ?? []).map((row) => row.name.toLowerCase()));
    const stem = `${fullName.slice(0, 48)} (custom)`;
    let name = stem;
    for (let n = 2; taken.has(name.toLowerCase()); n += 1) name = `${stem} ${n}`;

    const { data: role, error: roleError } = await supabase
      .from('roles')
      .insert({
        school_id: session.schoolId,
        name,
        description: `Access made for ${fullName} only.`,
        scope: 'staff',
      })
      .select('id')
      .single();
    if (roleError) {
      return fail(
        roleError.code === '23505' ? 'A role with that name already exists.' : describeError(roleError),
      );
    }

    if (base) {
      const [{ data: grants, error: grantsError }, { data: denials, error: denialsError }] =
        await Promise.all([
          supabase
            .from('role_permissions')
            .select('page_key, can_view, can_edit, can_approve, can_export, can_print')
            .eq('role_id', base),
          supabase.from('role_screen_denials').select('page_key, href').eq('role_id', base),
        ]);
      if (grantsError) return failed(grantsError, { action: 'createCustomAccess' });
      if (denialsError) return failed(denialsError, { action: 'createCustomAccess' });

      if (grants?.length) {
        const { error } = await supabase
          .from('role_permissions')
          .insert(grants.map((grant) => ({ ...grant, school_id: session.schoolId, role_id: role.id })));
        if (error) return failed(error, { action: 'createCustomAccess' });
      }
      if (denials?.length) {
        const { error } = await supabase
          .from('role_screen_denials')
          .insert(denials.map((denial) => ({ ...denial, school_id: session.schoolId, role_id: role.id })));
        if (error) return failed(error, { action: 'createCustomAccess' });
      }

      // "Their own classes only" travels with the copy, or a Teacher's copy
      // would quietly see every class in the school.
      const { data: scope } = await supabase.rpc('role_data_scope', { p_role_id: base });
      if (scope && grants?.length) {
        const { error } = await supabase.rpc('set_role_data_scope', {
          p_role_id: role.id,
          p_scope: scope,
        });
        if (error) return refusal(error, describeError(error), { action: 'createCustomAccess' });
      }
    }

    const assigned = await applyStaffRoles(
      session.schoolId,
      session.userId,
      [person.id],
      [role.id],
      'replace',
    );
    if (!assigned.ok) return assigned;

    return ok({ roleId: role.id, name, outcome: assigned.data });
  } catch (error) {
    return failed(error, { action: 'createCustomAccess' });
  }
}

/**
 * Replace a school's whole chat permission matrix in one write — same
 * delete-then-bulk-insert shape as `saveRolePermissions` above. Row
 * existence in `chat_permission_matrix` (0125) means "allowed"; an absent
 * pair is denied by default, so only the checked set needs to be stored.
 */
export async function setUserActive(
  profileId: string,
  isActive: boolean,
): Promise<ActionResult<null>> {
  const result = await setUsersActive({ ids: [profileId], enabled: isActive });
  if (!result.ok) return result;
  if (result.data.self) return fail('You cannot deactivate your own account.');
  return ok(null);
}

/**
 * Switch many accounts on or off at once (it served the All users tab, removed
 * 2026-12-04).
 *
 * Also keeps the desks' own flags in step: `staff.login_enabled` and
 * `guardians.login_enabled` are what the Staff and Parents tabs show, and a
 * person switched off here used to stay "active" there.
 */
export async function setUsersActive(
  input: unknown,
): Promise<ActionResult<{ updated: number; skipped: number; self: boolean }>> {
  const parsed = setLoginsEnabledSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('roles', 'edit');
    const self = !parsed.data.enabled && parsed.data.ids.includes(session.userId);
    const ids = parsed.data.ids.filter((id) => !(self && id === session.userId));

    const supabase = await createClient();
    const admin = createAdminClient();
    let updated = 0;

    for (let at = 0; at < ids.length; at += 200) {
      const chunk = ids.slice(at, at + 200);
      // Through the tenant client, so RLS decides which of these are ours.
      const { data, error } = await supabase
        .from('profiles')
        .update({ is_active: parsed.data.enabled })
        .in('id', chunk)
        .select('id');
      if (error) return failed(error, { action: 'setUsersActive' });

      const touched = (data ?? []).map((row) => row.id);
      updated += touched.length;
      if (touched.length === 0) continue;

      await Promise.all([
        admin
          .from('staff')
          .update({ login_enabled: parsed.data.enabled })
          .in('profile_id', touched)
          .eq('school_id', session.schoolId),
        admin
          .from('guardians')
          .update({ login_enabled: parsed.data.enabled })
          .in('profile_id', touched)
          .eq('school_id', session.schoolId),
      ]);
    }

    for (const path of PATHS) revalidatePath(path);
    return ok({ updated, skipped: parsed.data.ids.length - updated, self });
  } catch (error) {
    return failed(error, { action: 'setUsersActive' });
  }
}

/**
 * How far a role can see.
 *
 * ── Why this is its own action ─────────────────────────────────────────────
 * `saveRolePermissions` decides WHAT a role may do — view, edit, approve. This
 * decides HOW MUCH it may do it to: the whole school, or only the classes a
 * person is mapped to. They are separate questions and a school changes them at
 * separate moments, so they are separate saves; folding the reach into the
 * permission matrix would make every tick of a checkbox rewrite eighty-eight
 * grant scopes as a side effect.
 *
 * The work is in `public.set_role_data_scope` (0400), because the grants live in
 * the `iam` schema, which PostgREST does not expose. The function re-checks the
 * caller itself rather than trusting this one — a `security definer` that takes
 * an id and believes its caller is how 0287 happened.
 */
export async function saveRoleDataScope(input: unknown): Promise<ActionResult<{ changed: number }>> {
  const parsed = roleDataScopeSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('roles', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('set_role_data_scope', {
      p_role_id: parsed.data.roleId,
      p_scope: parsed.data.scope,
    });

    // The sentence the function raises is the one worth showing — "a role can
    // see its school, its assigned classes…" says more than "that failed".
    if (error) return refusal(error, describeError(error), { action: 'saveRoleDataScope' });

    revalidatePath('/settings/roles');
    revalidatePath(`/settings/roles/${parsed.data.roleId}`);
    return ok({ changed: data ?? 0 });
  } catch (error) {
    return failed(error, { action: 'saveRoleDataScope' });
  }
}
