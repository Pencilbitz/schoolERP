import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { OverdueList } from './overdue-list';

export const metadata: Metadata = { title: 'Overdue Management' };

/**
 * Currently open loans past their due date, read-only.
 *
 * `fine_amount` here is an ESTIMATE — the loan hasn't been returned, so it is
 * still growing. Nothing on this screen collects or waives it: a fine only
 * becomes real (`fine_outstanding`) once the book comes back, on
 * `/library/fines` (see `vw_library_loans`, 0210).
 */
export default async function OverdueManagementPage() {
  const session = await requirePage('library');
  const supabase = await createClient();

  const { data: loans } = await supabase
    .from('vw_library_loans')
    .select('*')
    .eq('school_id', session.schoolId)
    .eq('status', 'issued')
    .eq('is_overdue', true)
    .order('overdue_days', { ascending: false });

  return (
    <>
      <PageHeader
        title="Overdue Management"
        description="Books still checked out, past their due date."
        breadcrumbs={[{ label: 'Library', href: '/library/books' }, { label: 'Overdue Management' }]}
      />

      <OverdueList loans={loans ?? []} canEdit={await canEditNow(session, 'library')} />
    </>
  );
}
