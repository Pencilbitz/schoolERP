import type { Metadata } from 'next';

import { LedgerFigures, LedgerScreen, LedgerStack } from '@/features/fees/ui';
import { loadGatewayBoard } from '@/features/fees/gateway-data';
import { GatewayNav, PeriodFilter, TransactionsTable } from '@/features/fees/gateway-views';
import { requirePage } from '@/lib/auth/session';
import { formatCurrency } from '@/lib/format';

export const metadata: Metadata = { title: 'Online transactions' };

/**
 * Every order raised with a gateway, whatever became of it.
 *
 * Failed and abandoned rows sit alongside paid ones deliberately. A list of
 * successes cannot answer "the parent says they paid and it is not here", which
 * is the question this screen is actually opened for — and the answer is usually
 * a failed row carrying the gateway's own reason for declining it.
 */
export default async function GatewayTransactionsPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  await requirePage('fees');
  const { from, to } = await searchParams;
  const board = await loadGatewayBoard({ from: from ?? null, to: to ?? null });
  const { totals } = board;

  return (
    <LedgerScreen
      title="Online transactions"
      description="Every payment attempt made through a gateway, including paid, failed and abandoned attempts."
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Payment gateway', href: '/fees/gateway' },
        { label: 'Online transactions' },
      ]}
    >
      <LedgerStack>
        <GatewayNav active="/fees/gateway/transactions" unreceipted={totals.unreceiptedCount} />
        <PeriodFilter action="/fees/gateway/transactions" from={from} to={to} />

        <LedgerFigures
          items={[
            {
              label: 'Paid',
              value: formatCurrency(totals.collected),
              hint: `${totals.collectedCount} payment${totals.collectedCount === 1 ? '' : 's'} that went through.`,
            },
            {
              label: 'Awaiting payout',
              value: formatCurrency(totals.awaiting),
              hint: `${totals.awaitingCount} not yet in any payout.`,
            },
            {
              label: 'Failed',
              value: String(totals.failedCount),
              hint: 'Declined or timed out. The reason is on the row.',
            },
            {
              label: 'Abandoned',
              value: String(totals.pendingCount),
              hint: 'A checkout opened and never finished. Not money.',
            },
          ]}
        />

        <TransactionsTable rows={board.transactions} neverUsed={board.neverUsed} />
      </LedgerStack>
    </LedgerScreen>
  );
}
