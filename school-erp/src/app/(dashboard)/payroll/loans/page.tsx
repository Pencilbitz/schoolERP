import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canApprove } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { LoansPanel, type LoanRow } from '@/features/payroll/loans-panel';
import { fullName } from '@/lib/format';
import type { StaffLoanOutstandingView } from '@/types/database';

export const metadata: Metadata = { title: 'Loans & advances' };

export default async function LoansPage() {
  const session = await requirePage('payroll');
  const supabase = await createClient();

  const [{ data: outstanding }, { data: staffRows }] = await Promise.all([
    supabase.from('vw_staff_loan_outstanding').select('*').order('status'),
    supabase
      .from('staff')
      .select('id, first_name, last_name, employee_no')
      .eq('status', 'active')
      .order('first_name'),
  ]);

  const byId = new Map((staffRows ?? []).map((row) => [row.id, row]));

  const loans: LoanRow[] = ((outstanding ?? []) as StaffLoanOutstandingView[]).map((row) => {
    const person = byId.get(row.staff_id);
    return {
      loanId: row.loan_id,
      staffId: row.staff_id,
      staffName: person ? fullName(person.first_name, person.last_name) : 'Unknown staff',
      employeeNo: person?.employee_no ?? null,
      kind: row.kind,
      principal: Number(row.principal),
      instalment: Number(row.instalment),
      recovered: Number(row.recovered),
      waived: Number(row.waived),
      outstanding: Number(row.outstanding),
      nextDue: row.next_due,
      status: row.status,
    };
  });

  return (
    <>
      <PageHeader
        title="Loans & advances"
        description="Money lent to staff, and the instalments the payslip takes back."
        breadcrumbs={[{ label: 'Payroll Office', href: '/payroll' }, { label: 'Loans & advances' }]}
      />
      <LoansPanel
        loans={loans}
        staff={(staffRows ?? []).map((row) => ({
          id: row.id,
          name: fullName(row.first_name, row.last_name),
          employeeNo: row.employee_no,
        }))}
        canApprove={canApprove({ role: session.role, permissions: session.permissions }, 'payroll')}
      />
    </>
  );
}
