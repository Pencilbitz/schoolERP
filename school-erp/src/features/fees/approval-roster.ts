import 'server-only';

import { PERMISSION_ACTIONS, type PermissionAction } from '@/lib/auth/permissions';
import { createClient } from '@/lib/supabase/server';

/**
 * Which roles hold which grant on the fee module, and how many people are in
 * each.
 *
 * ── Why this is on the settings screen at all ──────────────────────────────
 * The approval switches next to it decide whether a second signature is needed.
 * They cannot answer the question that immediately follows — "who can give it?"
 * — and until now the only way to find out was to open Roles & permissions and
 * read a thirty-row matrix across thirty-one pages looking for one column.
 *
 * A school that turns concession approval on and has nobody holding the
 * `approve` grant has built a queue with no one at the end of it. That is a
 * configuration mistake this screen can see, and it is the reason this loader
 * exists rather than a link.
 *
 * ── Why it is read-only ────────────────────────────────────────────────────
 * Granting is one editor, in one place, gated on the `roles` permission — which
 * is a different authority from the fee grant this page is gated on. A bursar
 * who may set the counter's rules is not thereby allowed to give themselves the
 * right to approve their own discounts, and an editable copy here would be
 * exactly that.
 */
export interface FeeGrantHolder {
  roleId: string;
  roleName: string;
  isSystem: boolean;
  /** How many staff accounts carry this role. Zero means the grant is theoretical. */
  people: number;
  grants: Record<PermissionAction, boolean>;
}

export interface FeeGrantRoster {
  roles: FeeGrantHolder[];
  /** Roles that can approve something in Fees. Empty is the state worth warning about. */
  approvers: FeeGrantHolder[];
  /** People holding an admin role, who bypass the matrix entirely. */
  admins: number;
  /** Whether this reader could see the roles at all — RLS may say no. */
  readable: boolean;
}

export async function loadFeeGrantRoster(): Promise<FeeGrantRoster> {
  const supabase = await createClient();

  const [{ data: roles, error }, { data: grants }, { data: profiles }] = await Promise.all([
    // `scope` matters: parent roles are ticked against the family portal's page
    // list, which has no `fees` key, so listing them here would show a column
    // of empty boxes for roles that could never hold the grant.
    supabase.from('roles').select('id, name, is_system, scope').order('name'),
    supabase
      .from('role_permissions')
      .select('role_id, can_view, can_edit, can_approve, can_export, can_print')
      .eq('page_key', 'fees'),
    supabase.from('profiles').select('role_id, role'),
  ]);

  const headcount = new Map<string, number>();
  let admins = 0;
  for (const row of profiles ?? []) {
    if (row.role === 'admin' || row.role === 'super_admin') admins += 1;
    if (row.role_id) headcount.set(row.role_id, (headcount.get(row.role_id) ?? 0) + 1);
  }

  const grantByRole = new Map(
    (grants ?? []).map((row) => [
      row.role_id,
      {
        view: row.can_view,
        edit: row.can_edit,
        approve: row.can_approve,
        export: row.can_export,
        print: row.can_print,
      } as Record<PermissionAction, boolean>,
    ]),
  );

  const holders: FeeGrantHolder[] = (roles ?? [])
    .filter((role) => role.scope !== 'parent')
    .map((role) => ({
      roleId: role.id,
      roleName: role.name,
      isSystem: role.is_system,
      people: headcount.get(role.id) ?? 0,
      grants:
        grantByRole.get(role.id) ??
        (Object.fromEntries(PERMISSION_ACTIONS.map((action) => [action, false])) as Record<
          PermissionAction,
          boolean
        >),
    }))
    // A role with no view permission on Fees has nothing to say on this screen, and
    // a school with twenty roles would otherwise get eighteen empty rows.
    .filter((role) => role.grants.view);

  return {
    roles: holders,
    approvers: holders.filter((role) => role.grants.approve),
    admins,
    readable: !error,
  };
}
