import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { fullName } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import { DriversManager, type DriverListRow } from './drivers-manager';
import { TransportManagerCard } from './transport-manager-card';

export const metadata: Metadata = { title: 'Drivers' };

export default async function TransportDriversPage() {
  const session = await requirePage('transport');
  const supabase = await createClient();

  const [{ data: drivers }, { data: staff }, { data: settings }] = await Promise.all([
    supabase.from('transport_drivers').select('*').order('created_at'),
    supabase
      .from('staff')
      .select('id, first_name, last_name, employee_no, phone')
      .eq('status', 'active')
      .order('first_name'),
    // 0663. Absent until the migration runs; the card then shows "Not set".
    supabase.from('transport_settings').select('manager_staff_id').maybeSingle(),
  ]);

  const staffById = new Map(
    (staff ?? []).map((row) => [
      row.id,
      {
        name: fullName(row.first_name, row.last_name),
        phone: row.phone,
        employeeNo: row.employee_no,
      },
    ]),
  );

  const rows: DriverListRow[] = (drivers ?? []).map((driver) => {
    const person = staffById.get(driver.staff_id);
    return {
      ...driver,
      // A driver whose staff record is gone still shows — the licence and the
      // history are real, and hiding the row would hide a problem.
      staffName: person?.name ?? 'Staff record removed',
      staffPhone: person?.phone ?? null,
      employeeNo: person?.employeeNo ?? null,
    };
  });

  return (
    <>
      <PageHeader
        title="Drivers and attendants"
        description="Staff who drive, and the second adult who rides with them."
        breadcrumbs={[{ label: 'Transport Yard', href: '/transport' }, { label: 'Drivers' }]}
      />

      <TransportManagerCard
        current={settings?.manager_staff_id ?? null}
        staff={(staff ?? []).map((row) => ({
          value: row.id,
          label: [fullName(row.first_name, row.last_name), row.employee_no].filter(Boolean).join(' · '),
          phone: row.phone,
        }))}
        canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'transport')}
      />

      <DriversManager
        drivers={rows}
        staffOptions={(staff ?? []).map((row) => ({
          value: row.id,
          label: [fullName(row.first_name, row.last_name), row.employee_no]
            .filter(Boolean)
            .join(' · '),
        }))}
        canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'transport')}
      />
    </>
  );
}
