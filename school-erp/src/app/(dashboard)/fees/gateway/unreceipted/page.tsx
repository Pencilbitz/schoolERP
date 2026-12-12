import type { Metadata } from 'next';

import { LedgerScreen, LedgerStack } from '@/features/fees/ui';
import { loadGatewayBoard } from '@/features/fees/gateway-data';
import { GatewayNav, UnreceiptedTable } from '@/features/fees/gateway-views';
import { requirePage } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Paid, not receipted' };

/**
 * Money the school has that its own books do not show.
 *
 * ── Why this deserves a screen of its own ──────────────────────────────────
 * A paid order with no receipt is the one failure in the whole payment path
 * that is invisible from everywhere else. The family has been charged and has a
 * bank line to prove it; the fee card still shows the amount outstanding; the
 * daybook has never heard of it. Nobody finds out until a parent produces a
 * statement at the counter, and by then there are usually several.
 *
 * The usual cause is a webhook that failed after the payment succeeded —
 * `settlePayment` claims the order with `status = 'created'` in the WHERE
 * clause, so a delivery arriving after something else touched the row writes
 * nothing and answers 200. That is correct behaviour, and it is exactly why the
 * leftovers have to be listed somewhere.
 *
 * ── Deliberately no "write the receipt" button ─────────────────────────────
 * One click that turns a gateway record into money in the ledger, with no human
 * confirming the payment is really there, is how a school ends up with two
 * receipts for one payment — a worse problem than none, and one that takes a
 * day to unpick. The screen hands over the payment reference and says where to
 * check it.
 */
export default async function GatewayUnreceiptedPage() {
  await requirePage('fees');
  const board = await loadGatewayBoard();

  const rows = board.transactions.filter(
    (row) => row.status === 'paid' && row.receiptId === null,
  );

  return (
    <LedgerScreen
      title="Paid, but not receipted"
      description="These online payments went through without a receipt. The school has the money, but the payment is missing from its fee records."
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Payment gateway', href: '/fees/gateway' },
        { label: 'Paid, not receipted' },
      ]}
    >
      <LedgerStack>
        <GatewayNav active="/fees/gateway/unreceipted" unreceipted={rows.length} />
        <UnreceiptedTable rows={rows} neverUsed={board.neverUsed} />
      </LedgerStack>
    </LedgerScreen>
  );
}
