import type { Metadata } from 'next';
import Link from 'next/link';
import { ShieldCheck } from '@/components/icon-set';

import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { loadRoleAssignment } from '@/features/access/role-assignment';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { RoleAssignment } from './role-assignment';

export const metadata: Metadata = { title: 'Role assignment' };

/**
 * Who holds which role — staff only (2026-12-04).
 *
 * Roles & permissions says what each role may open; this says who holds it.
 * Staff are given one role, several ("Teacher" and "Exam cell"), or a role made
 * for them alone, copied from an existing one and then adjusted. Parents are
 * not assigned: every parent login holds the school's default Parent role, and
 * what families see is changed by editing that one role.
 */
export default async function RoleAssignmentPage() {
  const session = await requirePage('roles');
  const data = await loadRoleAssignment(session.schoolId, session.userId);

  return (
    <>
      <PageHeader
        title="Role assignment"
        description="Give each staff member the roles that decide what they can open. Tick one role or several, or create custom access for one person. Parents always get the default Parent role."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Role assignment' }]}
        actions={
          <Button asChild variant="outline" className="gap-2">
            <Link href="/settings/roles">
              <ShieldCheck className="size-4" aria-hidden />
              Roles &amp; permissions
            </Link>
          </Button>
        }
      />

      <RoleAssignment
        {...data}
        canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'roles')}
      />
    </>
  );
}
