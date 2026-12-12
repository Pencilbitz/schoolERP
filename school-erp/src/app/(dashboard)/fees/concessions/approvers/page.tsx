import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import {
  ConcessionApprovers,
  type ApproverRole,
} from '@/features/fees/concession-approvers';
import { ConcessionTabs } from '@/features/fees/concession-tabs';
import { LedgerMeta, LedgerScreen } from '@/features/fees/ui';
import { can } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { formatNumber } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Who can approve a concession' };

/**
 * Who may sign for money the school gives away.
 *
 * ── Why this is its own tab, and its own gate ──────────────────────────────
 * The three tabs beside it are the school's money — what it discounts, who
 * receives it, what is waiting. This one is the school's ACCESS, and the two
 * are not the same question: a bursar works the first three every morning and
 * has no business in the fourth, while the person who does have business in it
 * opens it twice a year.
 *
 * It sat under the approval queue for a while, which put a list of roles and a
 * pair of permission switches under the eyes of everybody clearing requests —
 * including the people the split between "propose" and "approve" exists to
 * keep apart.
 *
 * So it is gated twice. `requirePage('fees')` says you are in this module at
 * all; the `roles` view grant says you may read who holds what — which is the
 * same grant the roles matrix itself is behind, and the one RLS enforces on
 * these tables anyway (0016). A refused user is redirected exactly as
 * `requirePage` would have done, so the denial reads the same as every other
 * in the product rather than as a blank tab.
 */
export default async function ConcessionApproversPage() {
  const session = await requirePage('fees');

  const access = { role: session.role, permissions: session.permissions };
  // Not hidden-and-hoped: the tab strip omits this link for a user without the
  // grant, and this line is what makes typing the URL answer the same way.
  if (!can(access, 'roles', 'view')) redirect('/dashboard?denied=roles');

  const mayManageRoles = can(access, 'roles', 'edit');
  const supabase = await createClient();

  const [{ data: roleRows }, { data: grantRows }, { data: profileRows }] = await Promise.all([
    supabase.from('roles').select('id, name, description, is_system, scope').order('name'),
    supabase.from('role_permissions').select('role_id, can_approve').eq('page_key', 'fees'),
    supabase.from('profiles').select('role_id, role'),
  ]);

  const approvesByRole = new Map(
    ((grantRows ?? []) as { role_id: string; can_approve: boolean }[]).map((row) => [
      row.role_id,
      row.can_approve,
    ]),
  );

  const peopleByRole = new Map<string, number>();
  const adminsByRole = new Map<string, number>();
  let admins = 0;
  for (const row of (profileRows ?? []) as { role_id: string | null; role: string | null }[]) {
    // Counted off `profiles.role`, which is what `can()` reads — a role NAMED
    // "Administrator" is not the same thing as the coarse role that bypasses
    // the matrix, and only the second one can always approve.
    const bypasses = row.role === 'admin' || row.role === 'super_admin';
    if (bypasses) admins += 1;
    if (row.role_id) {
      peopleByRole.set(row.role_id, (peopleByRole.get(row.role_id) ?? 0) + 1);
      if (bypasses) adminsByRole.set(row.role_id, (adminsByRole.get(row.role_id) ?? 0) + 1);
    }
  }

  const roles: ApproverRole[] = (
    (roleRows ?? []) as {
      id: string;
      name: string;
      description: string | null;
      is_system: boolean;
      scope: string;
    }[]
  )
    // Parent-portal roles are ticked against a different vocabulary and can
    // hold no staff grant at all, so listing them would offer a switch the
    // action refuses.
    .filter((row) => row.scope !== 'parent')
    .map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      people: peopleByRole.get(row.id) ?? 0,
      adminHolders: adminsByRole.get(row.id) ?? 0,
      approves: approvesByRole.get(row.id) === true,
      isSystem: row.is_system,
    }));

  const approving = roles.filter((role) => role.approves);
  const signatories =
    approving.reduce((total, role) => total + (role.people - role.adminHolders), 0) + admins;

  return (
    <LedgerScreen
      eyebrow="Fees"
      title="Who can approve a concession"
      description="A fee discount needs approval. This page lists who can approve it."
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Concessions', href: '/fees/concessions' },
        { label: 'Who can approve' },
      ]}
      meta={
        <LedgerMeta
          items={[
            {
              label: 'Can sign',
              value: formatNumber(signatories),
              tone: signatories === 0 ? 'danger' : 'default',
            },
            { label: 'Administrators', value: formatNumber(admins) },
            { label: 'Roles allowed', value: formatNumber(approving.length) },
          ]}
        />
      }
    >
      <ConcessionTabs active="approvers" />

      <ConcessionApprovers roles={roles} admins={admins} canManage={mayManageRoles} />
    </LedgerScreen>
  );
}
