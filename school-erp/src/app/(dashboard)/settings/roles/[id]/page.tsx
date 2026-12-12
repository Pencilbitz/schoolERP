import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { loadRoleMembers } from '@/features/access/role-assignment';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type { RoleScope } from '@/types/database';
import { groupGrants, type PageGrantRow } from '../rows';
import { RoleEditor } from './role-editor';

export const metadata: Metadata = { title: 'Role' };

/** A role somebody could copy grants from — same vocabulary, not this one. */
export interface SiblingRole {
  id: string;
  name: string;
  is_system: boolean;
  permissions: Record<string, PageGrantRow>;
  /** Screens this role withholds — copied along with its grants. */
  deniedScreens: string[];
}

export interface RoleMember {
  id: string;
  name: string;
  email: string | null;
  is_active: boolean;
}

/**
 * One role, and the whole screen to say what it may do.
 *
 * ── Why the siblings are loaded too ───────────────────────────────────────
 * "Like the Accountant, but without refunds" is how a school describes the role
 * it wants, and building it from an empty grid means opening the Accountant in
 * another tab and copying thirty-four rows by eye. The editor offers to fill
 * itself from another role of the same vocabulary, which is one query here and
 * removes the tab. Nothing is saved by copying — it fills the draft, and the
 * save bar still has to be pressed, because "copy" and "commit" being one click
 * is how somebody hands out the bursar's grants by accident.
 *
 * ── Why the members are loaded too ────────────────────────────────────────
 * Narrowing a role is a change to named people's mornings. The count was on the
 * roster; the names belong here, next to the switches, so the question "who am
 * I about to lock out of the fee counter" is answered on the screen where it is
 * being decided rather than two screens away in Users.
 */
export default async function RoleDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requirePage('roles');
  const { id } = await params;
  const supabase = await createClient();

  const { data: role } = await supabase
    .from('roles')
    .select('id, name, description, is_system, scope')
    .eq('id', id)
    .maybeSingle();

  if (!role) notFound();

  /* How far this role currently sees (0400). Its own RPC because the grants
     live in the `iam` schema, which PostgREST does not expose. */
  const { data: dataScope } = await supabase.rpc('role_data_scope', { p_role_id: id });

  const scope: RoleScope = role.scope === 'parent' ? 'parent' : 'staff';

  const [{ data: siblings }, { data: grants }, { data: members }, { data: denials }] =
    await Promise.all([
      supabase.from('roles').select('id, name, is_system, scope').order('name'),
      supabase
        .from('role_permissions')
        .select('role_id, page_key, can_view, can_edit, can_approve, can_export, can_print'),
      // Everyone holding it, as a second or third role too — not only the people
      // whose main role it is (Role assignment gives several).
      loadRoleMembers(session.schoolId, id).then((data) => ({ data })),
      /*
       * Every role's withheld screens, for the same reason the grants are read
       * in full: "copy from the Accountant" has to copy what the Accountant may
       * NOT open, or the copy is quietly wider than the thing it was copied
       * from.
       */
      supabase.from('role_screen_denials').select('role_id, href'),
    ]);

  const grantsByRole = groupGrants(grants ?? []);

  const denialsByRole = new Map<string, string[]>();
  for (const row of denials ?? []) {
    denialsByRole.set(row.role_id, [...(denialsByRole.get(row.role_id) ?? []), row.href]);
  }

  /*
   * Same vocabulary only. A staff role filled from a parent one would hold
   * grants `saveRolePermissions` refuses — the mismatch is caught there, but
   * offering the option at all is offering a button that can only fail.
   */
  const copyable: SiblingRole[] = (siblings ?? [])
    .filter((other) => other.id !== id)
    .filter((other) => (other.scope === 'parent' ? 'parent' : 'staff') === scope)
    .map((other) => ({
      id: other.id,
      name: other.name,
      is_system: other.is_system,
      permissions: grantsByRole.get(other.id) ?? {},
      deniedScreens: denialsByRole.get(other.id) ?? [],
    }));

  const roster: RoleMember[] = (members ?? []).map((member) => ({
    id: member.id,
    name: member.full_name ?? '—',
    email: member.email,
    is_active: member.is_active ?? true,
  }));

  return (
    <RoleEditor
      role={{
        id: role.id,
        name: role.name,
        description: role.description,
        is_system: role.is_system,
        scope,
        permissions: grantsByRole.get(role.id) ?? {},
      }}
      members={roster}
      copyable={copyable}
      deniedScreens={denialsByRole.get(id) ?? []}
      dataScope={dataScope ?? null}
      canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'roles')}
    />
  );
}
