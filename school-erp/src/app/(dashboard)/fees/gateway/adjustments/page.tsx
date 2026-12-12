import type { Metadata } from 'next';

import { LedgerFigures, LedgerScreen, LedgerStack } from '@/features/fees/ui';
import { loadGatewayBoard } from '@/features/fees/gateway-data';
import { AdjustmentsTable, GatewayNav } from '@/features/fees/gateway-views';
import { requirePage } from '@/lib/auth/session';
import { formatCurrency } from '@/lib/format';

export const metadata: Metadata = { title: 'Adjustments' };

/**
 * Why a payout differs from the payments in it.
 *
 * Split out from settlements rather than shown as one "deducted" column,
 * because the total is not the interesting part. A payout short by ₹778 because
 * of commission is routine; a payout short by ₹778 because of a chargeback is a
 * dispute somebody has to answer — and both are the same number.
 */
export default async function GatewayAdjustmentsPage() {
  await requirePage('fees');
  const board = await loadGatewayBoard();

  const chargebacks = board.adjustments.filter((row) => row.kind === 'chargeback');
  const chargedBack = chargebacks.reduce((sum, row) => sum + row.amount, 0);
  const commission = board.adjustments
    .filter((row) => row.kind === 'fee' || row.kind === 'tax')
    .reduce((sum, row) => sum + row.amount, 0);

  return (
    <LedgerScreen
      title="Adjustments"
      description="Commission, GST, chargebacks and reversals, which are the reasons a payout differs from the payments it contains."
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Payment gateway', href: '/fees/gateway' },
        { label: 'Adjustments' },
      ]}
    >
      <LedgerStack>
        <GatewayNav
          active="/fees/gateway/adjustments"
          unreceipted={board.totals.unreceiptedCount}
        />

        <LedgerFigures
          items={[
            {
              label: 'Commission and GST',
              value: formatCurrency(Math.abs(commission)),
              hint: 'The cost of collecting online. The GST can be reclaimed, but the fee cannot.',
            },
            {
              label: 'Charged back',
              value: formatCurrency(Math.abs(chargedBack)),
              hint:
                chargebacks.length === 0
                  ? 'No payment has been disputed.'
                  : `${chargebacks.length} payment${chargebacks.length === 1 ? '' : 's'} taken back by the payer.`,
              tone: chargebacks.length > 0 ? 'warning' : 'success',
            },
            {
              label: 'Net effect',
              value: formatCurrency(board.adjustments.reduce((sum, row) => sum + row.amount, 0)),
              hint: 'Negative is money taken off the payouts.',
            },
            {
              label: 'Entries',
              value: String(board.adjustments.length),
              hint: 'Every line that moved a payout away from its payments.',
            },
          ]}
        />

        <AdjustmentsTable rows={board.adjustments} neverUsed={board.neverUsed} />
      </LedgerStack>
    </LedgerScreen>
  );
}
