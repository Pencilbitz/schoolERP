import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { StatCard } from '@/components/shared/stat-card';
import { Banknote, TriangleAlert, Users } from '@/components/icons';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { PayrollCyclesPanel } from '@/features/payroll/payroll-cycles-panel';
import { getPayrollOverview } from '@/features/payroll/queries';

export const metadata: Metadata = { title: 'Payroll Office' };

export default async function PayrollPage() {
  await requirePage('payroll');
  const supabase = await createClient();
  const overview = await getPayrollOverview(supabase);

  return (
    <>
      <PageHeader
        title="Payroll Office"
        description="Monthly runs, salary structures and payslips. Attendance and approved unpaid leave feed the day count automatically."
        breadcrumbs={[{ label: 'Payroll' }]}
      />

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-fill-3">
        <StatCard index={0} label="Payroll runs" value={overview.cycles.length} icon={Banknote} tone="primary" />
        <StatCard index={1} label="Active staff" value={overview.staffCount} icon={Users} tone="info" />
        <StatCard
          index={2}
          label="No salary on record"
          value={overview.withoutSalary}
          icon={TriangleAlert}
          tone={overview.withoutSalary > 0 ? 'destructive' : 'success'}
          hint={overview.withoutSalary > 0 ? 'These are skipped by a run' : 'Everybody is covered'}
        />
      </section>

      <PayrollCyclesPanel cycles={overview.cycles} withoutSalary={overview.withoutSalary} />
    </>
  );
}
