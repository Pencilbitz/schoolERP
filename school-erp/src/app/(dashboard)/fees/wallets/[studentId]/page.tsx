import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { loadApprovalBands, loadBandCandidates } from '@/features/fees/approval-bands';
import { loadFeePolicy } from '@/features/fees/collection-rules-data';
import { loadWalletPassbook } from '@/features/fees/wallet-data';
import { WalletPassbook } from '@/features/fees/wallet-passbook';
import { LedgerScreen } from '@/features/fees/ui';
import { canApprove, canPrint } from '@/lib/auth/permissions';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Fee wallet' };

/**
 * One family's wallet, and every movement on it.
 *
 * ── Why everything is loaded here rather than when a dialog opens ──────────
 * The counter's rule, for the counter's reason: the person on this screen has
 * somebody in front of them. The bank list, the school's payment modes and the
 * refund bands are all needed the moment a dialog opens, and fetching them then
 * puts a round trip between a click and the next thing that can be clicked.
 */
export default async function FeeWalletPage({
  params,
}: {
  params: Promise<{ studentId: string }>;
}) {
  const session = await requirePage('fees');
  const { studentId } = await params;

  const data = await loadWalletPassbook(studentId);

  /*
   * No wallet is not an empty wallet, and this is a 404 rather than a page
   * offering to open one. A wallet opens when money is first left with the
   * school, at the counter, with a parent present — see the register.
   */
  if (!data) notFound();

  const supabase = await createClient();
  const canEdit = await canEditNow(session, 'fees');

  const [policy, bandSet, approvers, { data: banks }] = await Promise.all([
    loadFeePolicy(session.schoolId),
    loadApprovalBands(session.schoolId),
    loadBandCandidates(session.schoolId),
    supabase
      .from('bank_accounts')
      .select('id, name')
      .eq('is_active', true)
      .is('archived_at', null)
      .order('is_default', { ascending: false })
      .order('name'),
  ]);

  const approverNames: Record<string, string> = Object.fromEntries(
    approvers.map((person) => [person.id, person.name]),
  );

  return (
    <LedgerScreen
      nav="work"
      eyebrow="Fees"
      title={`${data.studentName} — fee wallet`}
      description={
        data.status === 'active'
          ? 'This is money the school holds for the family. It stays in the wallet when the school year changes.'
          : 'This student has left. Return any money still in the wallet. If you close it without a refund, enter the reason.'
      }
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Wallets', href: '/fees/wallets' },
        { label: data.studentName },
      ]}
    >
      <WalletPassbook
        data={data}
        modes={policy.collection.modes}
        banks={banks ?? []}
        requireBank={policy.collection.require_bank}
        needsApproval={policy.approvals.refund_approval}
        bands={bandSet.fee_refund}
        approverNames={approverNames}
        canEdit={canEdit}
        canApprove={canApprove(
          { role: session.role, permissions: session.permissions },
          'fees',
        )}
        canPrint={canPrint({ role: session.role, permissions: session.permissions }, 'fees')}
        walletCap={policy.wallet.max_balance}
        walletEnabled={policy.wallet.enabled}
      />
    </LedgerScreen>
  );
}
