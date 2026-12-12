import type { Metadata } from 'next';
import Link from 'next/link';

import { CircleCheck, IndianRupee, ReceiptText, ShieldCheck, TriangleAlert, Undo2 } from '@/components/icons';
import { ConsolePageHeader } from '@/components/console/console-page';
import { StatStrip, type StatItem } from '@/components/console/stat-strip';
import { Button } from '@/components/ui/button';
import { can } from '@/features/platform/permissions';
import {
  countDueInvoices,
  filterInvoices,
  listInvoices,
  summariseInvoices,
} from '@/features/platform/billing/queries';
import { requireModule } from '@/lib/platform/auth';
import { formatNumber } from '@/lib/format';

import { BillingTable } from './billing-table';

export const metadata: Metadata = { title: 'Billing · Console' };
export const dynamic = 'force-dynamic';

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function compactMoney(amount: number): string {
  if (amount >= 10_000_000) return `₹${(amount / 10_000_000).toFixed(2)} Cr`;
  if (amount >= 100_000) return `₹${(amount / 100_000).toFixed(2)} L`;
  if (amount >= 1_000) return `₹${(amount / 1_000).toFixed(1)}k`;
  return `₹${Math.round(amount)}`;
}

export default async function BillingPage({ searchParams }: PageProps) {
  const operator = await requireModule('billing', 'view');
  const params = await searchParams;
  const access = { role: operator.role };

  const [rows, due] = await Promise.all([listInvoices(), countDueInvoices()]);
  const summary = summariseInvoices(rows);

  const filtered = filterInvoices(rows, {
    q: one(params.q),
    status: one(params.status),
    cycle: one(params.cycle),
    window: one(params.window),
    sort: one(params.sort),
  });

  const stats: StatItem[] = [
    {
      /*
        First, and deliberately so. Every other tile reports something that has
        already happened; this one is a queue with somebody's name on it, and
        an invoice sitting unapproved is money not yet asked for.
      */
      key: 'pending',
      label: 'Awaiting approval',
      value: formatNumber(summary.pendingCount),
      hint:
        summary.pendingCount > 0
          ? `${compactMoney(summary.pendingTotal)} not sent yet`
          : 'Nothing waiting',
      icon: ShieldCheck,
      tone: summary.pendingCount > 0 ? 'warning' : 'neutral',
      href: '/master/billing?status=pending_approval',
    },
    {
      key: 'issued',
      label: 'Sent to schools',
      value: compactMoney(summary.issued),
      hint: `${plural(summary.openCount + summary.paidCount, 'invoice')} they can see`,
      icon: ReceiptText,
      tone: 'primary',
      href: '/master/billing',
    },
    {
      key: 'collected',
      label: 'Collected',
      value: compactMoney(summary.collected),
      hint: `${formatNumber(summary.paidCount)} paid in full`,
      icon: CircleCheck,
      tone: 'success',
      progress: summary.issued > 0 ? summary.collected / summary.issued : null,
    },
    {
      key: 'outstanding',
      label: 'Still unpaid',
      value: compactMoney(summary.outstanding),
      hint: `${plural(summary.openCount, 'invoice')} still open`,
      icon: IndianRupee,
      tone: summary.outstanding > 0 ? 'info' : 'neutral',
      href: '/master/billing?window=unpaid',
    },
    {
      key: 'overdue',
      label: 'Overdue',
      value: compactMoney(summary.overdue),
      hint: `${formatNumber(summary.overdueCount)} past the due date`,
      icon: TriangleAlert,
      tone: summary.overdue > 0 ? 'warning' : 'neutral',
      invertDelta: true,
      href: '/master/billing?window=overdue',
    },
  ];

  const statusOptions = countOptions(
    rows.map((row) => ({ value: row.status, label: row.status.replace(/_/g, ' ') })),
  );

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="billing"
        title="Billing"
        description="Each invoice is the students actually enrolled on the day, times the rate agreed in the purchase order. Approve it, and the school can see it."
        actions={
          <>
            <Button asChild variant="outline" size="sm">
              <Link href="/master/billing/dunning">
                <TriangleAlert className="size-4" aria-hidden />
                Chasing payment
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/master/billing/credit-notes">
                <Undo2 className="size-4" aria-hidden />
                Credit notes
              </Link>
            </Button>
          </>
        }
      />

      <StatStrip items={stats} module="billing" />

      <BillingTable
        rows={filtered}
        totalCount={rows.length}
        dueCount={due}
        statusOptions={statusOptions}
        canCreate={can(access, 'billing', 'create')}
      />
    </div>
  );
}

/** "1 invoice", not "1 invoices" — the tiles read as sentences. */
function plural(count: number, noun: string): string {
  return `${formatNumber(count)} ${noun}${count === 1 ? '' : 's'}`;
}

function countOptions(
  values: { value: string; label: string }[],
): { value: string; label: string; count: number }[] {
  const map = new Map<string, { value: string; label: string; count: number }>();
  for (const item of values) {
    const existing = map.get(item.value);
    if (existing) existing.count += 1;
    else map.set(item.value, { ...item, count: 1 });
  }
  return [...map.values()].sort((a, b) => b.count - a.count);
}
