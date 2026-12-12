import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { countRoleHolders } from '@/features/access/role-assignment';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { groupGrants, type RoleWithGrants } from './rows';
import { RolesIndex } from './roles-index';

export const metadata: Metadata = { title: 'Roles & permissions' };

/**
 * Roles & permissions — the roster, and nothing else.
 *
 * ── Why the matrix moved off this screen ──────────────────────────────────
 * It used to be here: a rail of roles down the left, and every one of the
 * thirty-four pages as a row of five checkboxes on the right, in one scroll.
 * That is a hundred and seventy switches on a screen whose first job is to
 * answer "what roles does this school have, and who is on them" — a question
 * the matrix pushed below the fold and then answered nowhere.
 *
 * So the two questions are two screens. This one is the roster: who exists,
 * which vocabulary it is ticked against, how many people hold it, how much of
 * the app it reaches. Opening one lands on `/settings/roles/[id]`, where the
 * whole screen belongs to that role and the rail can be what it should always
 * have been — the MODULES, not the roles.
 *
 * It also makes a role an address. "Send me what the Accountant can do" was,
 * until now, a screenshot.
 */
export default async function RolesPage() {
  const session = await requirePage('roles');
  const supabase = await createClient();

  const [{ data: roles }, { data: grants }, userCounts] = await Promise.all([
    supabase.from('roles').select('id, name, description, is_system, scope').order('name'),
    supabase
      .from('role_permissions')
      .select('role_id, page_key, can_view, can_edit, can_approve, can_export, can_print'),
    // Every role each person holds, not only their main one.
    countRoleHolders(session.schoolId),
  ]);

  const grantsByRole = groupGrants(grants ?? []);

  const rows: RoleWithGrants[] = (roles ?? []).map((role) => ({
    ...role,
    userCount: userCounts.get(role.id) ?? 0,
    permissions: grantsByRole.get(role.id) ?? {},
  }));

  return (
    <>
      <PageHeader
        title="Roles & permissions"
        description="A role gives access to one page at a time. Approve, export and print are separate permissions from edit, because correcting a record and approving one are different responsibilities. Staff roles and parent roles are set against different page lists: staff roles use the dashboard modules, and parent roles use the family portal. Administrators always have full access. Everyone else has no access unless you grant it."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Roles & permissions' }]}
      />

      <RolesIndex
        roles={rows}
        canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'roles')}
      />
    </>
  );
}
