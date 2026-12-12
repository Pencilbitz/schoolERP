import type { Metadata } from 'next';

import { loadFeePolicy } from '@/features/fees/collection-rules-data';
import { loadWalletRegister, type WalletFilter } from '@/features/fees/wallet-data';
import { WalletRegister } from '@/features/fees/wallet-register';
import { LedgerFigures, LedgerNote, LedgerScreen } from '@/features/fees/ui';
import { canApprove } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { formatCurrency } from '@/lib/format';

export const metadata: Metadata = { title: 'Fee wallets' };

const FILTERS: WalletFilter[] = ['holding', 'all', 'leavers', 'closed'];

/**
 * Fee Wallets — money the school is holding, and who it belongs to.
 *
 * ── Why this is a register and not a report ────────────────────────────────
 * Every row on it is a decision somebody may have to make: pay it back, let it
 * carry, or close the wallet and say why. A report would be a list of balances
 * with nothing to do about them, and the balances that matter — the ones on
 * families who have left — would sit in it for years.
 *
 * ── Why the figures at the top do not follow the filter ────────────────────
 * They answer "what is this school holding", which is a question about the
 * school and not about whatever the reader has narrowed the list to. A figure
 * that moved when somebody changed a tab would be a different number every time
 * it was quoted, and this is the number a bursar quotes.
 *
 * ── Where a wallet is OPENED ───────────────────────────────────────────────
 * Not here. A deposit is taken from a named child with a parent at the window,
 * so it belongs on that child's payment screen — and this page says so rather
 * than growing a second student search that would be worse than the one under
 * Collect.
 */
export default async function FeeWalletsPage({
  searchParams,
}: {
  searchParams: Promise<{ show?: string }>;
}) {
  const session = await requirePage('fees');
  const params = await searchParams;

  const filter: WalletFilter = FILTERS.includes(params.show as WalletFilter)
    ? (params.show as WalletFilter)
    : 'holding';

  const [register, policy] = await Promise.all([
    loadWalletRegister(filter),
    loadFeePolicy(session.schoolId),
  ]);

  return (
    <LedgerScreen
      nav="work"
      eyebrow="Fees"
      title="Fee wallets"
      description="This is money the school holds for families. It includes money paid early, change left at the fee counter and small amounts left over."
      crumbs={[{ label: 'Fee Counter', href: '/fees' }, { label: 'Wallets' }]}
    >
      {/* Said at the top rather than left to be inferred from a missing
          button. A bursar opening this screen with the setting off is either
          about to ask why nobody can take a deposit, or looking at balances
          taken while it was on — and both are answered here (0281). */}
      {!policy.wallet.enabled && (
        <LedgerNote tone="warning">
          This school is not taking money on account. Balances already held can still be spent at
          the counter and still be paid back — nothing below is stranded. Switch it on under{' '}
          <a className="underline" href="/settings/fee-collection?tab=wallet">
            Settings → Fee Collection → Wallet
          </a>
          .
        </LedgerNote>
      )}

      {policy.wallet.enabled && policy.wallet.max_balance > 0 && (
        <LedgerNote>
          {`This school holds at most ${formatCurrency(policy.wallet.max_balance)} per family. A deposit that would take a balance over that is refused at the counter, with the figure quoted.`}
        </LedgerNote>
      )}

      <LedgerFigures
        items={[
          {
            label: 'Held on account',
            value: formatCurrency(register.holding),
            hint: 'Across every open wallet. A liability, not income.',
            tone: register.holding > 0 ? 'success' : 'default',
          },
          {
            label: 'Waiting to be signed',
            value: formatCurrency(register.claimed),
            hint: 'Payout vouchers raised and not yet decided',
            href: '/fees/refunds?status=pending',
            tone: register.claimed > 0 ? 'warning' : 'default',
          },
          {
            label: 'Owed to families who left',
            value: formatCurrency(register.owedToLeavers),
            hint: 'The year-end list. Pay it back, or close the wallet and say why.',
            tone: register.owedToLeavers > 0 ? 'warning' : 'default',
          },
          {
            label: 'Wallets on this tab',
            value: String(register.rows.length),
            hint: 'Before the search and class filters are applied. The toolbar shows how many are currently listed.',
          },
        ]}
      />

      <WalletRegister
        rows={register.rows}
        filter={filter}
        canClose={canApprove({ role: session.role, permissions: session.permissions }, 'fees')}
        truncated={register.truncated}
      />
    </LedgerScreen>
  );
}
