import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { SalaryStructuresPanel } from '@/features/payroll/salary-structures-panel';
import { getComponents, getOpenStructures } from '@/features/payroll/queries';

export const metadata: Metadata = { title: 'Salaries' };

export default async function SalaryStructuresPage() {
  await requirePage('payroll');
  const supabase = await createClient();

  const [rows, components] = await Promise.all([
    getOpenStructures(supabase),
    getComponents(supabase),
  ]);

  return (
    <>
      <PageHeader
        title="Salaries"
        description="What each employee is paid, and which components make it up."
        breadcrumbs={[{ label: 'Payroll Office', href: '/payroll' }, { label: 'Salaries' }]}
      />
      <SalaryStructuresPanel rows={rows} components={components} />
    </>
  );
}
