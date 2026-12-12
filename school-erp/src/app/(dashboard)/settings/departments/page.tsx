import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { fullName } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import { DepartmentsManager } from './departments-manager';

export const metadata: Metadata = { title: 'Departments & designations' };

export default async function DepartmentsPage() {
  const session = await requirePage('departments');
  const supabase = await createClient();

  const [{ data: departments }, { data: designations }, { data: staff }] = await Promise.all([
    supabase.from('departments').select('*').order('name'),
    supabase.from('designations').select('*').order('name'),
    supabase
      .from('staff')
      .select('id, first_name, last_name, department_id, designation_id')
      .eq('status', 'active')
      .order('first_name'),
  ]);

  const staffByDepartment = new Map<string, number>();
  const staffByDesignation = new Map<string, number>();
  let unassigned = 0;
  for (const row of staff ?? []) {
    if (row.department_id) {
      staffByDepartment.set(row.department_id, (staffByDepartment.get(row.department_id) ?? 0) + 1);
    } else {
      unassigned += 1;
    }
    if (row.designation_id) {
      staffByDesignation.set(
        row.designation_id,
        (staffByDesignation.get(row.designation_id) ?? 0) + 1,
      );
    }
  }

  // Who the picker may name as a head: anybody currently on the staff, shown
  // with their job title because a school has two people called Priya and one
  // of them is the Transport Supervisor.
  const designationName = new Map((designations ?? []).map((row) => [row.id, row.name]));
  const staffOptions = (staff ?? []).map((row) => {
    const name = fullName(row.first_name, row.last_name);
    const title = row.designation_id ? designationName.get(row.designation_id) : null;
    return { value: row.id, label: title ? `${name} · ${title}` : name };
  });

  // A head who has since left is still recorded against the department, and
  // must keep reading as a name rather than as a blank trigger — so the ones
  // the active list above does not cover are fetched and appended, marked.
  const active = new Set(staffOptions.map((option) => option.value));
  const missingHeadIds = [
    ...new Set(
      (departments ?? []).flatMap((row) =>
        row.head_staff_id && !active.has(row.head_staff_id) ? [row.head_staff_id] : [],
      ),
    ),
  ];
  const { data: formerHeads } = missingHeadIds.length
    ? await supabase.from('staff').select('id, first_name, last_name').in('id', missingHeadIds)
    : { data: [] };

  for (const row of formerHeads ?? []) {
    staffOptions.push({
      value: row.id,
      label: `${fullName(row.first_name, row.last_name)} · no longer on the staff`,
    });
  }

  const headNames = Object.fromEntries(
    staffOptions.map((option) => [option.value, option.label]),
  );

  return (
    <>
      <PageHeader
        title="Departments & designations"
        description="Departments group your staff, and designations are the job titles within each department."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Departments & designations' },
        ]}
      />

      <DepartmentsManager
        departments={departments ?? []}
        designations={designations ?? []}
        staffByDepartment={Object.fromEntries(staffByDepartment)}
        staffByDesignation={Object.fromEntries(staffByDesignation)}
        headNames={headNames}
        staffOptions={staffOptions}
        unassignedStaff={unassigned}
        totalStaff={staff?.length ?? 0}
        canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'departments')}
      />
    </>
  );
}
