import type { Metadata } from 'next';

import { LedgerFigures, LedgerScreen, LedgerStack, LedgerStatement } from '@/features/fees/ui';
import { loadGatewayBoard } from '@/features/fees/gateway-data';
import {
  ByDestinationTable,
  ByMonthTable,
  GatewayEmpty,
  GatewayNav,
  PeriodFilter,
} from '@/features/fees/gateway-views';
import { requirePage } from '@/lib/auth/session';
import { formatCurrency } from '@/lib/format';

export const metadata: Metadata = { title: 'Gateway reports' };

/**
 * The three cuts of online money a school is actually asked for.
 *
 * ── Why these three and not a report builder ───────────────────────────────
 * Every question the office puts to this data is one of:
 *
 *   "how much came in last month"        → by month
 *   "how much went to the bus account"   → by destination
 *   "what is the gateway costing us"     → cost of collection
 *
 * A generic builder answers all three badly and takes a week. These are
 * aggregations of one already-loaded board, so they cannot disagree with the
 * screens they summarise — which is the failure that makes a report useless: a
 * monthly total that does not match the transaction list under it.
 *
 * ── Why the month key is built from local parts ────────────────────────────
 * `toISOString()` on a local midnight in IST yields the previous day, so a
 * payment taken at 00:30 on 1 October would be reported in September. The key is
 * assembled from `getFullYear`/`getMonth`, which are local by definition.
 */
export default async function GatewayReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  await requirePage('fees');
  const { from, to } = await searchParams;
  const board = await loadGatewayBoard({ from: from ?? null, to: to ?? null });

  const paid = board.transactions.filter((row) => row.status === 'paid');

  const MONTHS = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];

  const monthMap = new Map<string, { key: string; label: string; amount: number; count: number }>();
  for (const row of paid) {
    const date = new Date(row.createdAt);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    const seen = monthMap.get(key) ?? {
      key,
      label: `${MONTHS[date.getMonth()]} ${date.getFullYear()}`,
      amount: 0,
      count: 0,
    };
    monthMap.set(key, { ...seen, amount: seen.amount + row.amount, count: seen.count + 1 });
  }
  const months = [...monthMap.values()].sort((a, b) => b.key.localeCompare(a.key));

  const destinationMap = new Map<string, { name: string; amount: number; count: number; unreceipted: number }>();
  for (const row of paid) {
    // The BANK is the label, not the linked account: it is the school's own
    // vocabulary, and a school running no linked accounts still banks somewhere.
    const name = row.bankName ?? 'The school default';
    const seen = destinationMap.get(name) ?? { name, amount: 0, count: 0, unreceipted: 0 };
    destinationMap.set(name, {
      name,
      amount: seen.amount + row.amount,
      count: seen.count + 1,
      unreceipted: seen.unreceipted + (row.receiptId === null ? 1 : 0),
    });
  }
  const destinations = [...destinationMap.values()].sort((a, b) => b.amount - a.amount);

  /*
   * Guarded against a zero denominator rather than rendered as NaN. A school
   * that has recorded payouts but no payments would otherwise read "NaN%" where
   * it expects a number, which looks like a broken page rather than no data.
   */
  const costRate =
    board.totals.collected > 0 ? (board.totals.deducted / board.totals.collected) * 100 : null;

  return (
    <LedgerScreen
      title="Gateway reports"
      description="Online collection by month and by destination account, and what the gateway costs to run."
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Payment gateway', href: '/fees/gateway' },
        { label: 'Reports' },
      ]}
    >
      <LedgerStack>
        <GatewayNav active="/fees/gateway/reports" unreceipted={board.totals.unreceiptedCount} />
        <PeriodFilter action="/fees/gateway/reports" from={from} to={to} />

        <LedgerStatement
          label="Collected online"
          value={formatCurrency(board.totals.collected)}
          caption={
            costRate === null
              ? 'No online payments in this period, so there is nothing to divide by.'
              : `${formatCurrency(board.totals.deducted)} of that was kept by the gateway — ${costRate.toFixed(2)}% of everything collected. That is the running cost of taking fees online.`
          }
          facts={[
            {
              label: 'Cost of collection',
              value: costRate === null ? '—' : `${costRate.toFixed(2)}%`,
            },
            {
              label: 'Average payment',
              value:
                paid.length > 0
                  ? formatCurrency(Math.round((board.totals.collected / paid.length) * 100) / 100)
                  : '—',
            },
          ]}
        />

        <LedgerFigures
          items={[
            {
              label: 'Payments',
              value: String(paid.length),
              hint: 'Attempts that went through.',
            },
            {
              label: 'Success rate',
              value:
                board.transactions.length > 0
                  ? `${Math.round((paid.length / board.transactions.length) * 100)}%`
                  : '—',
              hint: `${board.totals.failedCount} failed, ${board.totals.pendingCount} abandoned.`,
            },
            {
              label: 'Accounts used',
              value: String(destinations.length),
              hint: 'Bank accounts online money was mapped to land in.',
            },
            {
              label: 'Months covered',
              value: String(months.length),
              hint: 'Months in which at least one family paid online.',
            },
          ]}
        />

        {paid.length === 0 ? (
          <GatewayEmpty neverUsed={board.neverUsed} what="online payments" />
        ) : (
          <>
            <ByMonthTable rows={months} />
            <ByDestinationTable rows={destinations} />
          </>
        )}
      </LedgerStack>
    </LedgerScreen>
  );
}
