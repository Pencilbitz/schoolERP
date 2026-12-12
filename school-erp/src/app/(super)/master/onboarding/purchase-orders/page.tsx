import type { Metadata } from 'next';
import Link from 'next/link';

import { ArrowLeft, CircleCheck, IndianRupee, ReceiptText, TriangleAlert } from '@/components/icons';
import { ConsolePageHeader } from '@/components/console/console-page';
import { StatStrip, type StatItem } from '@/components/console/stat-strip';
import { Button } from '@/components/ui/button';
import { can } from '@/features/platform/permissions';
import { listApplications, listPurchaseOrders } from '@/features/platform/onboarding/queries';
import { annualValue } from '@/features/platform/onboarding/types';
import { requireModule } from '@/lib/platform/auth';
import { formatNumber } from '@/lib/format';

import { PurchaseOrdersTable } from './purchase-orders-table';

export const metadata: Metadata = { title: 'Purchase orders · Console' };
export const dynamic = 'force-dynamic';

function compactMoney(amount: number): string {
  if (amount >= 10_000_000) return `₹${(amount / 10_000_000).toFixed(2)} Cr`;
  if (amount >= 100_000) return `₹${(amount / 100_000).toFixed(2)} L`;
  if (amount >= 1_000) return `₹${(amount / 1_000).toFixed(1)}k`;
  return `₹${Math.round(amount)}`;
}

/**
 * Every purchase order the platform has raised.
 *
 * The order is where the money is decided: a rate per student, a floor, a
 * cadence, and the date invoicing starts. Everything the billing module later
 * produces traces back to one of these rows, which is why this list exists
 * separately from the applications it hangs off — the question "what are we
 * contracted for" is asked far more often than "who applied".
 */
export default async function PurchaseOrdersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const operator = await requireModule('subscriptions', 'view');
  const params = await searchParams;
  const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

  const [rows, applications] = await Promise.all([listPurchaseOrders(), listApplications()]);

  /*
    Applications an order may actually be raised against.

    An order is never free-standing — it hangs off ONE approved application,
    and the insert trigger refuses otherwise. `nextStep` already says which
    records are waiting for one, computed server-side in `resolveStep`, so this
    list cannot disagree with what the Applications screen shows.
  */
  const awaitingOrder = applications
    .filter((application) => application.nextStep === 'raise_purchase_order')
    .map((application) => ({
      id: application.id,
      reference: application.reference,
      schoolName: application.schoolName,
      proposedCode: application.proposedCode,
      city: application.city,
      expectedStudents: application.expectedStudents,
      hasRejectedOrder: application.purchaseOrderStatus === 'rejected',
    }));

  const approved = rows.filter((row) => row.status === 'approved');
  const awaiting = rows.filter((row) => row.status === 'submitted');
  const contracted = approved.reduce((sum, row) => sum + annualValue(row, row.estimatedStudents), 0);
  const invoiced = rows.reduce((sum, row) => sum + row.invoicedTotal, 0);

  const status = one(params.status);
  const filtered = status && status !== 'all' ? rows.filter((row) => row.status === status) : rows;

  const stats: StatItem[] = [
    {
      key: 'approved',
      label: 'Approved orders',
      value: formatNumber(approved.length),
      hint: `${formatNumber(rows.length)} in all`,
      icon: CircleCheck,
      tone: 'success',
      href: '/master/onboarding/purchase-orders?status=approved',
    },
    {
      key: 'awaiting',
      label: 'Awaiting approval',
      value: formatNumber(awaiting.length),
      hint: 'Signed and submitted',
      icon: TriangleAlert,
      tone: awaiting.length > 0 ? 'warning' : 'neutral',
      href: '/master/onboarding/purchase-orders?status=submitted',
    },
    {
      key: 'contracted',
      label: 'Contracted a year',
      value: compactMoney(contracted),
      hint: 'At the student count each order was sized against',
      icon: IndianRupee,
      tone: 'primary',
    },
    {
      key: 'invoiced',
      label: 'Invoiced to date',
      value: compactMoney(invoiced),
      hint: 'Across every order',
      icon: ReceiptText,
      tone: 'info',
      href: '/master/billing',
    },
  ];

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="subscriptions"
        icon={ReceiptText}
        title="Purchase orders"
        description="Set the terms the school signed. Enter the fee per student, the smallest number you will bill for, how often bills go out and their start date. Approval locks the terms."
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/master/onboarding">
              <ArrowLeft className="size-4" aria-hidden />
              Onboarding
            </Link>
          </Button>
        }
      />

      <StatStrip items={stats} module="subscriptions" />

      <PurchaseOrdersTable
        rows={filtered}
        totalCount={rows.length}
        awaitingOrder={awaitingOrder}
        canCreate={can({ role: operator.role }, 'subscriptions', 'create')}
      />
    </div>
  );
}
