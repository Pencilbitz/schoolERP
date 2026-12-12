import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { LoansList } from './loans-list';

export const metadata: Metadata = { title: 'Circulation' };

export default async function CirculationPage() {
  const session = await requirePage('library');
  const supabase = await createClient();

  const { data: loans } = await supabase
    .from('vw_library_loans')
    // Only what the list draws — see `CirculationLoan` in loans-list.tsx.
    .select(
      'id, status, book_title, accession_number, barcode, member_name, member_identifier, due_date, is_overdue, overdue_days, renewal_count',
    )
    .eq('school_id', session.schoolId)
    .order('issued_at', { ascending: false });

  return (
    <>
      <PageHeader
        title="Circulation"
        description="Every loan, showing who holds which book and what is overdue."
        breadcrumbs={[{ label: 'Library', href: '/library/books' }, { label: 'Circulation' }]}
      />

      <LoansList loans={loans ?? []} />
    </>
  );
}
