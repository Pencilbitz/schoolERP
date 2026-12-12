import type { Metadata } from 'next';

import { BarList } from '@/components/dashboard/bar-list';
import { DashField, GlassPanel } from '@/components/dashboard/glass';
import { TrendArea } from '@/components/dashboard/trend-area';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { requirePage } from '@/lib/auth/session';
import { formatNumber } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Library analytics' };

/**
 * Library analytics (brief §32 "Analytics") — the deeper cuts the dashboard's
 * KPI strip doesn't carry: which classes and categories actually read, and the
 * month-by-month circulation shape. Everything is derived from
 * `vw_library_transactions` over the last 90 days; the per-report views live
 * under Reports.
 */
export default async function LibraryAnalyticsPage() {
  const session = await requirePage('library');
  const supabase = await createClient();

  const since = new Date();
  since.setUTCDate(since.getUTCDate() - 90);
  const sinceIso = since.toISOString();

  const [{ data: txns }, { data: members }, { data: books }] = await Promise.all([
    supabase
      .from('vw_library_transactions')
      .select('transaction_type, occurred_at, member_id, book_id')
      .eq('school_id', session.schoolId)
      .gte('occurred_at', sinceIso),
    supabase
      .from('vw_library_members')
      .select('id, class_name, member_type')
      .eq('school_id', session.schoolId),
    supabase
      .from('vw_library_book_catalogue')
      .select('id, category_name')
      .eq('school_id', session.schoolId),
  ]);

  const memberClass = new Map(
    (members ?? []).map((m) => [m.id, m.member_type === 'student' ? m.class_name ?? 'No class' : 'Staff']),
  );
  const bookCategory = new Map((books ?? []).map((b) => [b.id, b.category_name ?? 'Uncategorised']));

  const issues = (txns ?? []).filter((t) => t.transaction_type === 'issue');

  const byClass = tally(issues, (t) => (t.member_id ? memberClass.get(t.member_id) : undefined));
  const byCategory = tally(issues, (t) => (t.book_id ? bookCategory.get(t.book_id) : undefined));

  const byMonth = new Map<string, { issue: number; return: number }>();
  for (const t of txns ?? []) {
    if (t.transaction_type !== 'issue' && t.transaction_type !== 'return') continue;
    const month = t.occurred_at.slice(0, 7);
    const entry = byMonth.get(month) ?? { issue: 0, return: 0 };
    entry[t.transaction_type as 'issue' | 'return'] += 1;
    byMonth.set(month, entry);
  }
  const monthPoints = [...byMonth.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, v]) => ({ label: month, value: v.issue + v.return }));

  const hasData = issues.length > 0;

  return (
    <DashField>
      <PageHeader
        title="Library analytics"
        description="See what each class borrowed in the last 90 days. Check the number of books lent out each month."
        breadcrumbs={[{ label: 'Library', href: '/library/dashboard' }, { label: 'Analytics' }]}
      />

      {!hasData ? (
        <EmptyState
          title="Not enough activity yet"
          description="Issue some books to see class-wise and category-wise reading patterns here."
        />
      ) : (
        <>
          <GlassPanel
            title="Circulation by month"
            description="Books issued plus returned, per calendar month."
            tone="primary"
            more={{ href: '/library/reports/monthly-usage', label: 'Monthly usage report' }}
          >
            <TrendArea data={monthPoints} format="number" measure="Books moved" />
          </GlassPanel>

          <section className="grid gap-4 xl:grid-cols-2">
            <GlassPanel
              title="Class-wise usage"
              description="Books issued for each class over the last 90 days."
              tone="success"
              more={{ href: '/library/reports/class-wise-usage', label: 'Full report' }}
            >
              <BarList data={byClass} format={formatNumber} measure="Books issued" />
            </GlassPanel>

            <GlassPanel
              title="Category-wise usage"
              description="Books issued for each category over the last 90 days."
              tone="info"
              more={{ href: '/library/reports/books-by-category', label: 'Catalogue by category' }}
            >
              <BarList data={byCategory} format={formatNumber} measure="Books issued" />
            </GlassPanel>
          </section>
        </>
      )}
    </DashField>
  );
}

function tally<T>(rows: T[], key: (row: T) => string | undefined) {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const k = key(row);
    if (!k) continue;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 12);
}
