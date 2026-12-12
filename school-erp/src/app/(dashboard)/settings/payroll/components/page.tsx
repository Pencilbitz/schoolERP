import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { PayrollSettingsPanel } from '@/features/payroll/payroll-settings-panel';
import { getComponents, getPayrollSettings, getSlabs } from '@/features/payroll/queries';

export const metadata: Metadata = { title: 'Salary components' };

export default async function PayrollSettingsPage() {
  const session = await requirePage('payroll');
  const supabase = await createClient();

  const [components, slabs, settings] = await Promise.all([
    getComponents(supabase),
    getSlabs(supabase),
    getPayrollSettings(supabase, session.schoolId),
  ]);

  return (
    <>
      <PageHeader
        title="Salary components"
        description="What a payslip is made of, and how a month's days are counted."
        breadcrumbs={[
          { label: 'Payroll', href: '/payroll' },
          { label: 'Salary components' },
        ]}
      />
      <PayrollSettingsPanel components={components} slabs={slabs} settings={settings} />
    </>
  );
}
