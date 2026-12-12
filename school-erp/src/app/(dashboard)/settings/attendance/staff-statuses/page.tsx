import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';
import { StatusTypesManager } from '@/features/attendance/status-types-manager';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type { StaffAttendanceStatusTypeRow } from '@/types/database';

export const metadata: Metadata = { title: 'Staff attendance statuses' };

/**
 * The statuses the staff register offers beyond the built-in ones — 0627.
 *
 * Gated on `staff`, like the staff register: when a teacher was away is a
 * staff record, and the list of reasons belongs with it.
 */
export default async function StaffAttendanceStatusesPage() {
  const session = await requirePage('staff');
  const supabase = await createClient();

  const { data } = await supabase
    .from('staff_attendance_status_types')
    .select('*')
    .eq('school_id', session.schoolId)
    .order('is_active', { ascending: false })
    .order('sort_order')
    .order('name');

  const rows = (data ?? []) as StaffAttendanceStatusTypeRow[];
  const active = rows.filter((row) => row.is_active).length;

  return (
    <>
      <PageHeader
        title="Staff attendance statuses"
        description="Add your school's own statuses — On Duty, Permission, Training — to the staff register. Each one counts as Present, Absent or Leave, so reports and payroll treat it correctly."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Attendance', href: '/settings/attendance' },
          { label: 'Staff statuses' },
        ]}
        badge={
          rows.length > 0 ? (
            <Badge variant="secondary">
              {active} offered{rows.length > active ? ` · ${rows.length - active} archived` : ''}
            </Badge>
          ) : undefined
        }
      />

      <StatusTypesManager
        audience="staff"
        types={rows}
        canEdit={await canEditNow(session, 'staff')}
      />
    </>
  );
}
