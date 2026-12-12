import { BadgeCheck, KeyRound, TriangleAlert, UserRoundX } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { PageHeader } from '@/components/shared/page-header';
import { StatCard } from '@/components/shared/stat-card';
import { Button } from '@/components/ui/button';
import { canView, canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { signOn } from '@/lib/storage/signed';
import { createClient } from '@/lib/supabase/server';
import { STAFF_LIST_COLUMNS } from '@/features/staff/schema';
import { StaffTable, type StaffListItem } from './staff-table';

export const metadata: Metadata = { title: 'Staff Room' };

export default async function StaffPage() {
  const session = await requirePage('staff');
  const supabase = await createClient();

  const [{ data: staff }, { data: departments }, { data: designations }] = await Promise.all([
    supabase.from('staff').select(STAFF_LIST_COLUMNS).order('created_at', { ascending: false }),
    supabase.from('departments').select('id, name').order('name'),
    supabase.from('designations').select('id, name').order('name'),
  ]);

  // A path since 0394, signed for the whole list in one call.
  const signed = (await signOn('staff-docs', staff ?? [], 'photo_url')) as StaffListItem[];

  /*
   * `staff.department` and `staff.designation` are denormalised labels, filled
   * in from the ids on every write so the directory renders without joins
   * (`resolveLabels`, features/staff/actions.ts). Two things go past that:
   *
   *  - a row written by anything other than the staff form — a seed, a bulk
   *    import, a migration — carries the id and no label, and the roster then
   *    painted the department chip in the department's own colour while the
   *    words inside it read "No department". Fourteen of thirty-eight staff
   *    records in this database are in exactly that state.
   *  - RENAMING a department updates `departments.name` and nothing else
   *    (`updateDepartment` is generic CRUD, and 0121's trigger syncs only the
   *    chat group), so every cached label kept the old name indefinitely.
   *
   * The id is the truth in both cases, so the label is resolved from it here
   * and the stored text is kept only as the fallback for a row whose
   * department was deleted. The two lookups ride in the Promise.all above
   * rather than adding a wave — see 0376 on round trips.
   */
  const departmentNames = new Map((departments ?? []).map((row) => [row.id, row.name]));
  const designationNames = new Map((designations ?? []).map((row) => [row.id, row.name]));

  const rows: StaffListItem[] = signed.map((row) => ({
    ...row,
    department: (row.department_id && departmentNames.get(row.department_id)) || row.department,
    designation: (row.designation_id && designationNames.get(row.designation_id)) || row.designation,
  }));
  const ctx = { role: session.role, permissions: session.permissions };

  /*
   * The tiles count the ACTIVE establishment, not every row.
   *
   * "Staff records" used to be the whole table, relieved and archived people
   * included, sitting next to "With a login" which counts only the ones who can
   * still sign in. Two numbers over two different populations, one above the
   * other, invite exactly the subtraction that gives the wrong answer. Inactive
   * records get their own tile instead.
   */
  const active = rows.filter((row) => row.status !== 'inactive');
  const inactive = rows.length - active.length;
  const withLogin = active.filter((row) => row.login_enabled).length;

  /*
   * A record missing any of these is a record something downstream cannot use:
   * no department skips a level of the leave chain, no designation prints a
   * blank line on a letter, and no employee number is nothing to quote on a
   * payslip. None of them is visible on a list screen, because a list shows the
   * rows you asked for rather than the ones nobody has finished.
   */
  const gaps = active.filter(
    (row) => !row.department_id || !row.designation_id || !row.employee_no,
  ).length;

  return (
    <>
      <PageHeader
        title="Staff Room"
        description="Teaching and non-teaching staff, their departments and their login status."
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/staff/dashboard">Dashboard</Link>
            </Button>
            {canEdit(ctx, 'staff') && (
              <Button asChild>
                <Link href="/staff/new">Add staff</Link>
              </Button>
            )}
          </>
        }
      />

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-fill-4">
        <StatCard
          index={0}
          label="On the establishment"
          value={active.length}
          hint="Active records, teaching and non-teaching together"
          icon={BadgeCheck}
          tone="primary"
        />
        <StatCard
          index={1}
          label="With a login"
          value={withLogin}
          hint={
            active.length === withLogin
              ? 'Everybody can sign in'
              : `${active.length - withLogin} cannot sign in to the ERP`
          }
          icon={KeyRound}
          tone={active.length === withLogin ? 'success' : 'warning'}
        />
        <StatCard
          index={2}
          label="Records with gaps"
          value={gaps}
          hint={
            gaps > 0
              ? 'Department, designation or employee number'
              : 'Every active record is complete'
          }
          icon={TriangleAlert}
          tone={gaps > 0 ? 'warning' : 'success'}
        />
        <StatCard
          index={3}
          label="Inactive"
          value={inactive}
          hint="Relieved or archived — kept, not counted above"
          icon={UserRoundX}
          tone="neutral"
        />
      </section>

      <StaffTable
        staff={rows}
        departments={departments ?? []}
        canEdit={canEdit(ctx, 'staff')}
        canManageAccounts={canView(ctx, 'accounts')}
      />
    </>
  );
}
