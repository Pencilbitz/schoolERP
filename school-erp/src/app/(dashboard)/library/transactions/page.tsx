import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { dayRange, schoolToday } from '@/lib/school-time';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { TransactionsList } from './transactions-list';

export const metadata: Metadata = { title: 'Transactions' };

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * The append-only ledger `library_transactions` has held since L4 (`0209`),
 * with no screen reading it until now. Defaults to the last 30 days, like
 * fees' Day Book defaults to today — a GET form, so a range is a link.
 */
export default async function LibraryTransactionsPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const session = await requirePage('library');
  const supabase = await createClient();

  const params = await searchParams;
  const to = params.to || schoolToday();
  const from = params.from || addDays(to, -29);
  const range = dayRange(from, to);

  const { data: transactions } = await supabase
    .from('vw_library_transactions')
    .select('*')
    .eq('school_id', session.schoolId)
    .gte('occurred_at', range.startsAt)
    .lt('occurred_at', range.endsBefore)
    .order('occurred_at', { ascending: false });

  return (
    <>
      <PageHeader
        title="Transactions"
        description="Every circulation and fine event, in order."
        breadcrumbs={[{ label: 'Library', href: '/library/dashboard' }, { label: 'Transactions' }]}
      />

      {/* A plain GET form: the range belongs in the URL so it can be bookmarked or sent on, same as fees' Day Book. */}
      <form className="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-surface/60 p-3">
        <label className="text-sm">
          <span className="mb-1 block text-xs text-muted-foreground">From</span>
          <input
            type="date"
            name="from"
            defaultValue={range.from}
            className="rounded-md border border-input bg-background px-3 py-1.5 text-sm"
          />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-xs text-muted-foreground">To</span>
          <input
            type="date"
            name="to"
            defaultValue={range.to}
            className="rounded-md border border-input bg-background px-3 py-1.5 text-sm"
          />
        </label>
        <button type="submit" className="rounded-md bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground">
          Show
        </button>
      </form>

      <TransactionsList transactions={transactions ?? []} />
    </>
  );
}
