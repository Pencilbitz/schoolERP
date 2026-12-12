import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canApprove } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import {
  SettlementsPanel,
  type PendingExit,
  type SettlementRow,
} from '@/features/payroll/settlements-panel';
import { fullName } from '@/lib/format';
import type { StaffSettlementLineRow, StaffSettlementRow } from '@/types/database';

export const metadata: Metadata = { title: 'Full & final settlements' };

export default async function SettlementsPage() {
  const session = await requirePage('payroll');
  const supabase = await createClient();

  const [{ data: settlementRows }, { data: exitRows }] = await Promise.all([
    supabase.from('staff_settlements').select('*').order('created_at', { ascending: false }),
    // Approved or relieved: an exit still under discussion has no figure to
    // put in front of anybody.
    supabase
      .from('staff_exits')
      .select('id, staff_id, last_working_day, status')
      .in('status', ['approved', 'relieved']),
  ]);

  const settlements = (settlementRows ?? []) as StaffSettlementRow[];
  const exits = exitRows ?? [];

  const staffIds = [
    ...new Set([...settlements.map((s) => s.staff_id), ...exits.map((e) => e.staff_id)]),
  ];

  const [{ data: lineRows }, { data: staffRows }] = await Promise.all([
    settlements.length
      ? supabase
          .from('staff_settlement_lines')
          .select('*')
          .in('settlement_id', settlements.map((s) => s.id))
          .order('sort_order')
      : Promise.resolve({ data: [] }),
    staffIds.length
      ? supabase
          .from('staff')
          .select('id, first_name, last_name, employee_no')
          .in('id', staffIds)
      : Promise.resolve({ data: [] }),
  ]);

  const byId = new Map((staffRows ?? []).map((row) => [row.id, row]));
  const lines = (lineRows ?? []) as StaffSettlementLineRow[];
  const settledExits = new Set(settlements.map((s) => s.exit_id).filter(Boolean));

  const rows: SettlementRow[] = settlements.map((row) => {
    const person = byId.get(row.staff_id);
    return {
      ...row,
      staffName: person ? fullName(person.first_name, person.last_name) : 'Unknown staff',
      employeeNo: person?.employee_no ?? null,
      lines: lines.filter((line) => line.settlement_id === row.id),
    };
  });

  const pendingExits: PendingExit[] = exits
    .filter((exit) => !settledExits.has(exit.id))
    .map((exit) => {
      const person = byId.get(exit.staff_id);
      return {
        exitId: exit.id,
        staffId: exit.staff_id,
        staffName: person ? fullName(person.first_name, person.last_name) : 'Unknown staff',
        employeeNo: person?.employee_no ?? null,
        lastWorkingDay: exit.last_working_day,
        status: exit.status,
      };
    });

  return (
    <>
      <PageHeader
        title="Full & final settlements"
        description="See what the school must pay when a staff member leaves. This includes unpaid salary, paid-out leave and gratuity. Take off any amount the staff member still owes."
        breadcrumbs={[{ label: 'Payroll Office', href: '/payroll' }, { label: 'Settlements' }]}
      />
      <SettlementsPanel
        settlements={rows}
        pendingExits={pendingExits}
        canApprove={canApprove({ role: session.role, permissions: session.permissions }, 'payroll')}
      />
    </>
  );
}
