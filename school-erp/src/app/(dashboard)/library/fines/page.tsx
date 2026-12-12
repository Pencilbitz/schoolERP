import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canApprove } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { FineCollectionWorkspace, type PendingWaiverRow } from './fine-collection-workspace';

export const metadata: Metadata = { title: 'Fine Collection' };

/**
 * Collect a fine, or write one off — acts on any loan whose `fine_outstanding`
 * is real: a RETURNED loan's overdue fine (0210), or a LOST loan's
 * replacement charge (0214, additive with any damaged charge on a returned
 * loan too — see vw_library_loans). An open loan's fine is not collectible;
 * it only shows up as an estimate on `/library/overdue`.
 */
export default async function FineCollectionPage() {
  const session = await requirePage('library');
  const supabase = await createClient();

  const [{ data: fineableLoans }, { data: pendingWaivers }] = await Promise.all([
    supabase
      .from('vw_library_loans')
      .select('*')
      .eq('school_id', session.schoolId)
      .in('status', ['returned', 'lost'])
      .gt('fine_outstanding', 0)
      .order('returned_at', { ascending: false, nullsFirst: false }),
    supabase
      .from('library_fine_waivers')
      .select('id, loan_id, member_id, amount, reason, requested_at')
      .eq('school_id', session.schoolId)
      .eq('status', 'pending')
      .order('requested_at', { ascending: true }),
  ]);

  const loanById = new Map((fineableLoans ?? []).map((loan) => [loan.id, loan]));

  // A pending waiver's loan may have already been fully paid or waived by
  // someone else since it was requested — still shown, with a fresh
  // `fine_outstanding` for the decision screen to check against.
  const waiverLoanIds = (pendingWaivers ?? [])
    .map((w) => w.loan_id)
    .filter((id) => !loanById.has(id));
  const { data: extraLoans } =
    waiverLoanIds.length > 0
      ? await supabase.from('vw_library_loans').select('*').in('id', waiverLoanIds)
      : { data: [] };
  for (const loan of extraLoans ?? []) loanById.set(loan.id, loan);

  const waivers: PendingWaiverRow[] = (pendingWaivers ?? []).map((w) => {
    const loan = loanById.get(w.loan_id);
    return {
      id: w.id,
      loan_id: w.loan_id,
      member_id: w.member_id,
      amount: w.amount,
      reason: w.reason,
      requested_at: w.requested_at,
      book_title: loan?.book_title ?? 'Unknown book',
      member_name: loan?.member_name ?? 'Unknown member',
      fine_outstanding: loan?.fine_outstanding ?? 0,
    };
  });

  const mayApprove = canApprove({ role: session.role, permissions: session.permissions }, 'library');

  return (
    <>
      <PageHeader
        title="Fine Collection"
        description="Collect an overdue fine or a lost/damaged charge, or write one off."
        breadcrumbs={[{ label: 'Library', href: '/library/books' }, { label: 'Fine Collection' }]}
      />

      <FineCollectionWorkspace fineableLoans={fineableLoans ?? []} waivers={waivers} mayApprove={mayApprove} />
    </>
  );
}
