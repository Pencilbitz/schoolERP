import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { canApprove } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { PayrollRunPanel } from '@/features/payroll/payroll-run-panel';
import { getCycleItems } from '@/features/payroll/queries';
import { monthLabel } from '@/features/payroll/schema';
import type { PayrollCycleRow } from '@/types/database';

export const metadata: Metadata = { title: 'Payroll run' };

export default async function PayrollCyclePage({
  params,
}: {
  params: Promise<{ cycleId: string }>;
}) {
  const { cycleId } = await params;
  const session = await requirePage('payroll');
  const supabase = await createClient();

  const { data: cycle } = await supabase
    .from('payroll_cycles')
    .select('*')
    .eq('id', cycleId)
    .maybeSingle();

  if (!cycle) notFound();

  const items = await getCycleItems(supabase, cycleId);

  return (
    <>
      <PageHeader
        title={monthLabel((cycle as PayrollCycleRow).month)}
        description="What each employee is paid this month, and why."
        breadcrumbs={[
          { label: 'Payroll Office', href: '/payroll' },
          { label: monthLabel((cycle as PayrollCycleRow).month) },
        ]}
      />
      <PayrollRunPanel
        cycle={cycle as PayrollCycleRow}
        items={items}
        canApprove={canApprove({ role: session.role, permissions: session.permissions }, 'payroll')}
      />
    </>
  );
}
