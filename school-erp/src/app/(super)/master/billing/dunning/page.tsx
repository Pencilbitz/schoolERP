import type { Metadata } from 'next';

import { ArrowLeft, Ban, IndianRupee, TriangleAlert } from '@/components/icons';
import { ConsolePageHeader } from '@/components/console/console-page';
import { StatStrip, type StatItem } from '@/components/console/stat-strip';
import { can } from '@/features/platform/permissions';
import { listDunning, summariseDunning } from '@/features/platform/billing/queries';
import { requireModule } from '@/lib/platform/auth';
import { formatNumber } from '@/lib/format';

import { DunningBoard } from './dunning-board';

export const metadata: Metadata = { title: 'Chasing payment · Console' };
export const dynamic = 'force-dynamic';

function compactMoney(amount: number): string {
  if (amount >= 10_000_000) return `₹${(amount / 10_000_000).toFixed(2)} Cr`;
  if (amount >= 100_000) return `₹${(amount / 100_000).toFixed(2)} L`;
  if (amount >= 1_000) return `₹${(amount / 1_000).toFixed(1)}k`;
  return `₹${Math.round(amount)}`;
}

export default async function DunningPage() {
  const operator = await requireModule('billing', 'view');

  const cards = await listDunning();
  const summary = summariseDunning(cards);

  const stats: StatItem[] = [
    {
      key: 'overdue',
      label: 'Overdue invoices',
      value: formatNumber(summary.overdue),
      hint: 'A balance is owing past its due date',
      icon: TriangleAlert,
      tone: summary.overdue > 0 ? 'warning' : 'success',
    },
    {
      key: 'amount',
      label: 'Amount overdue',
      value: compactMoney(summary.amount),
      hint: 'Added up across every stage',
      icon: IndianRupee,
      tone: summary.amount > 0 ? 'warning' : 'neutral',
    },
    {
      key: 'not_chased',
      label: 'Not chased',
      value: formatNumber(summary.notChased),
      hint: 'Overdue with no reminder sent',
      icon: TriangleAlert,
      tone: summary.notChased > 0 ? 'destructive' : 'success',
    },
    {
      key: 'suspended',
      label: 'Suspended',
      value: formatNumber(summary.suspended),
      hint: 'Locked out for non-payment',
      icon: Ban,
      tone: summary.suspended > 0 ? 'destructive' : 'neutral',
    },
  ];

  return (
    <div className="space-y-6">
      <a
        href="/master/billing"
        className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" aria-hidden />
        Billing
      </a>

      <ConsolePageHeader
        module="billing"
        icon={TriangleAlert}
        title="Chasing payment"
        description="Unpaid invoices, grouped by how far the chase has gone. Suspending a school locks it out. Writing one off closes it for good."
      />

      <StatStrip items={stats} module="billing" />

      <DunningBoard cards={cards} canEdit={can({ role: operator.role }, 'billing', 'edit')} />
    </div>
  );
}
