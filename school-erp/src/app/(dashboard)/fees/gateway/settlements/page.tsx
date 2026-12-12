import type { Metadata } from 'next';

import { LedgerFigures, LedgerScreen, LedgerStack, LedgerStatement } from '@/features/fees/ui';
import { loadGatewayBoard } from '@/features/fees/gateway-data';
import { GatewayNav, PeriodFilter, SettlementsTable } from '@/features/fees/gateway-views';
import { FetchPayoutsButton } from '@/features/fees/settlement-fetch-button';
import { requirePage } from '@/lib/auth/session';
import { formatCurrency } from '@/lib/format';

export const metadata: Metadata = { title: 'Settlements' };

/**
 * What the gateway actually paid into the bank.
 *
 * The figure that matters here is not the total — it is the PER-PAYOUT variance
 * between what the gateway says a payout contained and what our own paid orders
 * assigned to it add up to. A total can agree while every individual payout is
 * wrong, which is precisely the state a hand-reconciled spreadsheet ends up in.
 */
export default async function GatewaySettlementsPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  await requirePage('fees');
  const { from, to } = await searchParams;
  const board = await loadGatewayBoard({ from: from ?? null, to: to ?? null });

  const unexplained = board.settlements.filter(
    (row) => Math.abs(row.matchedAmount - row.gross_amount) > 0.009,
  );

  return (
    <LedgerScreen
      title="Settlements"
      description="See each amount the payment provider sent to the school’s bank and check whether its payments add up."
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Payment gateway', href: '/fees/gateway' },
        { label: 'Settlements' },
      ]}
    >
      <LedgerStack>
        <GatewayNav
          active="/fees/gateway/settlements"
          unreceipted={board.totals.unreceiptedCount}
        />
        <div className="flex flex-wrap items-end justify-between gap-3">
          <PeriodFilter action="/fees/gateway/settlements" from={from} to={to} />
          {/* The payouts themselves, from the provider that made them — before
              0316 this table could only be filled in by hand, and nothing in
              the product filled it in at all. */}
          <FetchPayoutsButton from={from} to={to} />
        </div>

        <LedgerStatement
          label="Arrived in the bank"
          value={formatCurrency(board.totals.arrived)}
          tone={unexplained.length > 0 ? 'warning' : 'success'}
          caption={
            board.settlements.length === 0
              ? 'There are no payouts to check against a bank statement yet.'
              : unexplained.length === 0
                ? 'Every payout matches its payments. Use each transfer reference (UTR) to check it against the bank statement.'
                : `${unexplained.length} payout${unexplained.length === 1 ? ' does' : 's do'} not match the payments assigned to ${unexplained.length === 1 ? 'it' : 'them'} — either a payment nobody assigned, or one the gateway settled that this system never raised.`
          }
          facts={[
            { label: 'Payouts', value: String(board.settlements.length) },
            { label: 'Kept by the gateway', value: formatCurrency(board.totals.deducted) },
          ]}
        />

        <LedgerFigures
          items={[
            {
              label: 'Payouts that tie',
              value: String(board.settlements.length - unexplained.length),
              hint: 'Our records agree with the gateway to the paisa.',
              tone: 'success',
            },
            {
              label: 'Payouts that do not',
              value: String(unexplained.length),
              hint:
                unexplained.length === 0
                  ? 'Nothing unexplained.'
                  : 'Worth an hour before the month is closed.',
              tone: unexplained.length > 0 ? 'warning' : 'default',
            },
            {
              label: 'Collected online',
              value: formatCurrency(board.totals.collected),
              hint: 'What families paid, before anything was taken off.',
            },
            {
              label: 'Awaiting payout',
              value: formatCurrency(board.totals.awaiting),
              hint: `${board.totals.awaitingCount} payment${board.totals.awaitingCount === 1 ? '' : 's'} still with the gateway.`,
            },
          ]}
        />

        <SettlementsTable
          rows={board.settlements}
          payments={board.transactions}
          neverUsed={board.neverUsed}
        />
      </LedgerStack>
    </LedgerScreen>
  );
}
