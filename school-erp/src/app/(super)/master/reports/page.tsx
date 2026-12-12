import {
  Building2,
  CircleCheck,
  Receipt,
  TrendingUp,
  TriangleAlert,
  Wallet,
} from '@/components/icons';
import { ConsolePageHeader, ConsoleSection, NotBuiltYet } from '@/components/console/console-page';
import { StatStrip, type StatItem } from '@/components/console/stat-strip';
import { CONSOLE_HUES } from '@/features/platform/console-hues';
import { PLANNED_MODULES } from '@/features/platform/planned-modules';
import { getPlatformReports } from '@/features/platform/reports/queries';
import { requireModule } from '@/lib/platform/auth';
import { formatNumber, formatRupees } from '@/lib/format';

import {
  AgeingTable,
  GrowthTable,
  RevenueTable,
  ServicesTable,
  UsageTable,
} from './report-tables';

export const metadata = { title: 'Reports' };
export const dynamic = 'force-dynamic';

/**
 * The platform's own numbers, over the last twelve months.
 *
 * ── What this is, and what the spec still describes ───────────────────────
 * The reports spec is a report BUILDER — choose the data, the columns, the
 * filters, schedule the delivery, email the board pack. That is a module in its
 * own right and it is still deferred; it is listed beneath.
 *
 * What was missing in the meantime was simpler and more use: the five questions
 * an operator asks at month end, answered from tables that already held the
 * answers. Every figure names its source, because a revenue number whose
 * provenance is unclear is one nobody will sign off.
 *
 * ── Month-on-month is the LAST FULL month ─────────────────────────────────
 * Not the current one. A comparison drawn on the 3rd would report revenue as
 * having collapsed 90%, every month, for the first week of it — and somebody
 * would eventually act on that.
 */
export default async function ReportsPage() {
  await requireModule('reports', 'view');
  const reports = await getPlatformReports(12);

  const { totals } = reports;
  const delta =
    totals.priorMonth > 0
      ? Math.round(((totals.lastMonth - totals.priorMonth) / totals.priorMonth) * 100)
      : null;

  const collectionRate =
    totals.billed > 0 ? Math.round((totals.collected / totals.billed) * 100) : null;

  const stats: StatItem[] = [
    {
      key: 'billed',
      label: 'Billed, all time',
      value: formatRupees(totals.billed),
      hint: `of which ${formatRupees(totals.tax)} is tax`,
      icon: Receipt,
      tone: 'primary',
      href: '/master/billing',
    },
    {
      key: 'collected',
      label: 'Collected',
      value: formatRupees(totals.collected),
      hint: collectionRate === null ? 'Nothing billed yet' : `${collectionRate}% of what was billed`,
      icon: Wallet,
      tone: 'success',
    },
    {
      key: 'month',
      label: 'Last full month',
      value: formatRupees(totals.lastMonth),
      hint:
        delta === null
          ? 'No month before it to compare'
          : `${delta >= 0 ? '+' : ''}${delta}% on the month before`,
      icon: TrendingUp,
      tone: delta !== null && delta < 0 ? 'warning' : 'info',
    },
    {
      key: 'outstanding',
      label: 'Outstanding',
      value: formatRupees(totals.outstanding),
      hint: totals.outstanding > 0 ? 'Across every open invoice' : 'Nothing owed',
      icon: totals.outstanding > 0 ? TriangleAlert : CircleCheck,
      tone: totals.outstanding > 0 ? 'warning' : 'success',
    },
    {
      key: 'schools',
      label: 'Live schools',
      value: formatNumber(totals.schools),
      hint: 'Active schools',
      icon: Building2,
      tone: 'neutral',
      href: '/master/tenants',
    },
  ];

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="reports"
        title="Reports"
        description="Revenue, growth, usage and arrears over the last twelve months. Every panel exports."
      />

      <StatStrip items={stats} />

      <ConsoleSection
        module="reports"
        title="Money"
        description="From billing_invoices — issued only, void and awaiting-approval excluded."
      >
        <div className="space-y-5">
          <RevenueTable rows={reports.revenue} />
          <AgeingTable rows={reports.ageing} />
          <ServicesTable rows={reports.services} />
        </div>
      </ConsoleSection>

      <ConsoleSection
        module="reports"
        title="Schools and usage"
        description="From schools and tenant_usage. Usage is rolled up from the delivery log every night."
      >
        <div className="space-y-5">
          <GrowthTable rows={reports.growth} />
          <UsageTable rows={reports.usage} />
        </div>
      </ConsoleSection>

      <NotBuiltYet
        summary="Not in reports yet"
        items={PLANNED_MODULES.reports!.capabilities}
        spec={PLANNED_MODULES.reports!.spec}
        hue={CONSOLE_HUES.reports}
      />
    </div>
  );
}
