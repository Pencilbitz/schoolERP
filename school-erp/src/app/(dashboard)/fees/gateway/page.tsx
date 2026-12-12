import type { Metadata } from 'next';

import { LedgerFigures, LedgerScreen, LedgerStack, LedgerStatement } from '@/features/fees/ui';
import { loadGatewayBoard } from '@/features/fees/gateway-data';
import { GatewayNav, TransactionsTable } from '@/features/fees/gateway-views';
import { requirePage } from '@/lib/auth/session';
import { formatCurrency } from '@/lib/format';

export const metadata: Metadata = { title: 'Payment gateway' };

/**
 * Does the money in the bank match the money the software says was collected?
 *
 * ── Why this module exists ─────────────────────────────────────────────────
 * `fee_payment_orders` has always recorded that a family paid. Nothing recorded
 * what the school RECEIVED, and those are never the same number — the gateway
 * keeps a commission, GST on that commission, and nets off any chargeback, all
 * arriving as one line on the statement. So the reconciliation was done on paper
 * from a report downloaded out of the gateway's dashboard, which is the single
 * most common reason a school stops trusting a fee system.
 *
 * ── Why the headline is one figure and not four tiles ──────────────────────
 * Because there is one question. `LedgerStatement` sets it the way a statement
 * of account sets it: the amount families paid, large enough to read across a
 * desk, with its qualifications ruled beside it — where that money got to, what
 * was taken off it, and what is unaccounted for. Four equal tiles would make
 * "collected" and "failed attempts" look like peers, and they are not.
 */
export default async function GatewayOverviewPage() {
  await requirePage('fees');
  const board = await loadGatewayBoard();
  const { totals } = board;

  /*
   * Collected minus arrived is not a fault on its own — a payment taken on
   * Friday settles on Monday — so it is stated as a figure, never as a warning.
   * What makes it a fault is age, which the settlements page shows per payout.
   */
  const inFlight = Math.round((totals.collected - totals.arrived) * 100) / 100;

  return (
    <LedgerScreen
      title="Payment gateway"
      description="See what families paid online, what the provider sent to the bank and what remains unmatched."
      crumbs={[{ label: 'Fee Counter', href: '/fees' }, { label: 'Payment gateway' }]}
    >
      <LedgerStack>
        <GatewayNav active="/fees/gateway" unreceipted={totals.unreceiptedCount} />

        <LedgerStatement
          label="Collected online"
          value={formatCurrency(totals.collected)}
          tone={totals.unreceiptedCount > 0 ? 'warning' : 'default'}
          caption={
            totals.collectedCount === 0
              ? 'No online payment has been taken yet.'
              : `${totals.collectedCount} payment${totals.collectedCount === 1 ? '' : 's'} families have made through a gateway. Of that, ${formatCurrency(inFlight)} has not reached the bank — ${formatCurrency(totals.awaiting)} still to be paid out and ${formatCurrency(totals.deducted)} kept by the gateway.`
          }
          facts={[
            { label: 'Arrived in the bank', value: formatCurrency(totals.arrived) },
            { label: 'Kept by the gateway', value: formatCurrency(totals.deducted) },
            { label: 'Awaiting payout', value: formatCurrency(totals.awaiting) },
            { label: 'Not receipted', value: formatCurrency(totals.unreceipted) },
          ]}
        />

        <LedgerFigures
          items={[
            {
              label: 'Paid, not receipted',
              value: String(totals.unreceiptedCount),
              /*
               * The only figure here that is a problem at any size — money the
               * school holds that its own ledger does not show. Toned from the
               * first rupee rather than from a threshold.
               */
              hint:
                totals.unreceiptedCount === 0
                  ? 'Every online payment has a receipt against it.'
                  : `${formatCurrency(totals.unreceipted)} the ledger does not show.`,
              tone: totals.unreceiptedCount > 0 ? 'danger' : 'success',
              href: '/fees/gateway/unreceipted',
            },
            {
              label: 'Awaiting payout',
              value: String(totals.awaitingCount),
              hint: 'Paid, but not yet in a payout, which is normal for a day or two.',
              href: '/fees/gateway/transactions',
            },
            {
              label: 'Payouts recorded',
              value: String(board.settlements.length),
              hint:
                board.settlements.length === 0
                  ? 'There is nothing to check against a bank statement yet.'
                  : 'Each matched against the payments assigned to it.',
              href: '/fees/gateway/settlements',
            },
            {
              label: 'Did not go through',
              value: String(totals.failedCount + totals.pendingCount),
              hint: `${totals.failedCount} failed, ${totals.pendingCount} abandoned. Not money, and not a fault.`,
              href: '/fees/gateway/transactions',
            },
          ]}
        />

        <TransactionsTable
          rows={board.transactions.slice(0, 8)}
          neverUsed={board.neverUsed}
          caption="Latest online transactions"
        />
      </LedgerStack>
    </LedgerScreen>
  );
}
