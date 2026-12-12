import type { Metadata } from 'next';

import { ArrowLeft, IndianRupee, Undo2 } from '@/components/icons';
import { ConsolePageHeader } from '@/components/console/console-page';
import { StatStrip, type StatItem } from '@/components/console/stat-strip';
import { listCreditNotes, summariseCreditNotes } from '@/features/platform/billing/queries';
import { requireModule } from '@/lib/platform/auth';
import { formatNumber } from '@/lib/format';

import { CreditNotesTable } from './credit-notes-table';

export const metadata: Metadata = { title: 'Credit notes · Console' };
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

export default async function CreditNotesPage({ searchParams }: PageProps) {
  await requireModule('billing', 'view');
  const params = await searchParams;

  const all = await listCreditNotes();
  const summary = summariseCreditNotes(all);

  const status = one(params.status);
  const reason = one(params.reason);
  const rows = all.filter(
    (row) =>
      (!status || status === 'all' || row.status === status) &&
      (!reason || reason === 'all' || row.reasonCode === reason),
  );

  const stats: StatItem[] = [
    {
      key: 'count',
      label: 'Credit notes',
      value: formatNumber(summary.issued),
      hint: 'Issued, excluding void',
      icon: Undo2,
      tone: 'primary',
    },
    {
      key: 'total',
      label: 'Total credited',
      value: compactMoney(summary.total),
      hint: 'Across every open credit note',
      icon: IndianRupee,
      tone: summary.total > 0 ? 'info' : 'neutral',
    },
    {
      key: 'month',
      label: 'This month',
      value: compactMoney(summary.thisMonth),
      hint: 'Credited in the current calendar month',
      icon: IndianRupee,
      tone: 'neutral',
    },
  ];

  const reasonOptions = countOptions(
    all.map((row) => ({ value: row.reasonCode, label: row.reasonCode.replace(/_/g, ' ') })),
  );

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
        icon={Undo2}
        title="Credit notes"
        description="How an issued invoice is corrected, because an issued invoice can never be edited. Each credit note has its own gapless number series and uses the same tax as the invoice."
      />

      <StatStrip items={stats} module="billing" />

      <CreditNotesTable rows={rows} reasonOptions={reasonOptions} />
    </div>
  );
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
