import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';
import { StatusTypesManager } from '@/features/attendance/status-types-manager';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type { StudentAttendanceStatusTypeRow } from '@/types/database';

export const metadata: Metadata = { title: 'Student attendance statuses' };

/**
 * The statuses a class register offers beyond the built-in four — 0627.
 *
 * Gated on `attendance`, the grant the register itself answers to and the one
 * this list's row security names.
 */
export default async function StudentAttendanceStatusesPage() {
  const session = await requirePage('attendance');
  const supabase = await createClient();

  const { data } = await supabase
    .from('student_attendance_status_types')
    .select('*')
    .eq('school_id', session.schoolId)
    .order('is_active', { ascending: false })
    .order('sort_order')
    .order('name');

  const rows = (data ?? []) as StudentAttendanceStatusTypeRow[];
  const active = rows.filter((row) => row.is_active).length;

  return (
    <>
      <PageHeader
        title="Student attendance statuses"
        description="Add your school's own statuses — On Duty, Medical, Sports — to the children's register. Each one counts as Present, Absent, Late or Leave in every report, so percentages and parent alerts stay correct."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Attendance', href: '/settings/attendance' },
          { label: 'Student statuses' },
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
        audience="student"
        types={rows}
        canEdit={await canEditNow(session, 'attendance')}
      />
    </>
  );
}
