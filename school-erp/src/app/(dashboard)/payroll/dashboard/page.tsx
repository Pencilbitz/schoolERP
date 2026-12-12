import {
  Banknote,
  CalendarClock,
  FileText,
  HandCoins,
  Landmark,
  Scissors,
  TriangleAlert,
  Users,
} from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { ArrangeableDashboard, type ArrangeableWidget } from '@/components/dashboard/arrangeable';
import { BarList } from '@/components/dashboard/bar-list';
import { ChartWell, DashField, GlassPanel, StatRow } from '@/components/dashboard/glass';
import { DashHero } from '@/components/dashboard/hero';
import { Meter } from '@/components/dashboard/meter';
import { MetricTile } from '@/components/dashboard/metric-tile';
import { RecordList } from '@/components/dashboard/record-list';
import { ShareBar } from '@/components/dashboard/share-bar';
import { TrendArea } from '@/components/dashboard/trend-area';
import { PageHeader } from '@/components/shared/page-header';
import { TaskCards } from '@/components/shared/task-cards';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { getDashboardLayout } from '@/features/dashboard/layout';
import {
  loadPayrollDashboardAnalytics,
  TREND_MONTHS,
} from '@/features/payroll/dashboard-analytics';
import { requirePage } from '@/lib/auth/session';
import { formatCurrency, formatNumber, titleCase } from '@/lib/format';

export const metadata: Metadata = { title: 'Payroll dashboard' };

/**
 * What the school pays its people, and whether the next run will be right.
 *
 * ── A draft is not a payroll ────────────────────────────────────────────────
 * Every money figure here comes from cycles that are locked or paid. A draft
 * moves each time somebody corrects a day count, and including it would produce
 * a year-to-date that changes under the reader without anybody having been paid.
 * Drafts are counted, prominently — they are work in progress — but never
 * summed with issued money.
 *
 * ── Gross, deductions and net are three different questions ────────────────
 * Gross is what was earned, deductions are what was withheld, net is what left
 * the bank. The hero is net, because that is the cash; the cost-to-school figure
 * beside it is gross. They are never added together.
 *
 * ── The number that ruins a run ────────────────────────────────────────────
 * Active staff with no salary structure are skipped silently by a generate.
 * Nobody notices until a payslip does not arrive, so the count sits in the top
 * row rather than in a setup screen.
 */
export default async function PayrollDashboardPage() {
  await requirePage('payroll');

  const [analytics, layout] = await Promise.all([
    loadPayrollDashboardAnalytics(),
    getDashboardLayout('payroll'),
  ]);

  const { cycles, issued, netByMonth, latest, byKind, topComponents, drafts, uncovered, covered, loans, lopDays } =
    analytics;

  const yearNet = issued.reduce((sum, cycle) => sum + cycle.net, 0);
  const yearGross = issued.reduce((sum, cycle) => sum + cycle.gross, 0);
  const staffCovered = covered + uncovered;

  const nothing = (title: string, description: string, icon = Banknote) => (
    <EmptyState icon={icon} title={title} description={description} className="py-8" />
  );

  const widgets: ArrangeableWidget[] = [
    /* ---- The figures ---------------------------------------------------- */

    {
      id: 'last-net',
      title: 'Last run, net paid',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={0}
          label="Last run, net paid"
          value={latest ? formatCurrency(latest.net) : '—'}
          icon={Banknote}
          tone="success"
          href={latest ? `/payroll/${latest.id}` : '/payroll'}
          trend={netByMonth.map((month) => month.value)}
          hint={
            latest
              ? `${latest.label} · ${formatNumber(latest.staff)} staff · ${titleCase(latest.status)}`
              : 'No run has been locked yet'
          }
        />
      ),
    },
    {
      id: 'last-gross',
      title: 'Last run, cost to school',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={1}
          label="Last run, cost to school"
          value={latest ? formatCurrency(latest.gross) : '—'}
          icon={Landmark}
          tone="primary"
          href={latest ? `/payroll/${latest.id}` : '/payroll'}
          hint={
            latest
              ? `${formatCurrency(latest.deductions)} withheld before it was paid`
              : 'Gross is what was earned, before deductions'
          }
        />
      ),
    },
    {
      id: 'uncovered',
      title: 'No salary on record',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={2}
          label="No salary on record"
          value={formatNumber(uncovered)}
          icon={TriangleAlert}
          tone={uncovered > 0 ? 'destructive' : 'success'}
          href="/payroll/structures"
          hint={
            uncovered > 0
              ? 'A generate skips these silently — no payslip arrives'
              : 'Every active member of staff has a structure'
          }
        />
      ),
    },
    {
      id: 'drafts',
      title: 'Runs still in draft',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={3}
          label="Runs still in draft"
          value={formatNumber(drafts)}
          icon={FileText}
          tone={drafts > 0 ? 'warning' : 'neutral'}
          href="/payroll"
          hint={
            drafts > 0
              ? 'Calculated and not committed — nobody has been paid'
              : 'Nothing is half finished'
          }
        />
      ),
    },
    {
      id: 'ytd',
      title: 'Paid across the year',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={4}
          label="Paid across the year"
          value={formatCurrency(yearNet)}
          icon={Banknote}
          tone="info"
          href="/payroll"
          hint={`Net, across ${formatNumber(issued.length)} issued runs`}
        />
      ),
    },
    {
      id: 'deductions',
      title: 'Withheld across the year',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={5}
          label="Withheld across the year"
          value={formatCurrency(Math.max(0, yearGross - yearNet))}
          icon={Scissors}
          tone="warning"
          hint="Compulsory and voluntary deductions together"
        />
      ),
    },
    {
      id: 'loans',
      title: 'Loans being recovered',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={6}
          label="Loans being recovered"
          value={formatNumber(loans.open)}
          icon={HandCoins}
          tone={loans.open > 0 ? 'info' : 'neutral'}
          href="/payroll/loans"
          hint={
            loans.open > 0
              ? `${formatCurrency(loans.outstanding)} still to come back`
              : 'Nothing is being recovered from a salary'
          }
        />
      ),
    },
    {
      id: 'lop',
      title: 'Days lost to unpaid leave',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={7}
          label="Days lost to unpaid leave"
          value={formatNumber(lopDays)}
          icon={CalendarClock}
          tone={lopDays > 0 ? 'warning' : 'success'}
          href="/staff/leave"
          hint={
            latest
              ? `Deducted in ${latest.label}, after waivers`
              : 'Counted once a run has been generated'
          }
        />
      ),
    },

    /* ---- The panels ----------------------------------------------------- */

    {
      id: 'trend',
      title: 'Net paid, month by month',
      span: 8,
      node: (
        <GlassPanel
          className="h-full"
          title="Net paid, month by month"
          description={`Issued runs only, across the last ${TREND_MONTHS} months. A draft is a calculation, not a payroll, so none is plotted here.`}
          tone="success"
          more={{ href: '/payroll', label: 'All payroll runs' }}
        >
          {netByMonth.length > 1 ? (
            <ChartWell>
              <TrendArea data={netByMonth} format="currency" measure="Net paid" />
            </ChartWell>
          ) : (
            nothing(
              'Not enough issued runs yet',
              'The line appears once a second month has been locked.',
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'coverage',
      title: 'Will the next run be right',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Will the next run be right"
          description="What a generate would do today, and who it would miss."
          tone={uncovered > 0 ? 'destructive' : 'success'}
          more={{ href: '/payroll/structures', label: 'Salary structures' }}
        >
          <div className="space-y-4">
            {staffCovered > 0 && (
              <Meter
                label="Staff with a salary structure"
                ratio={(staffCovered - uncovered) / staffCovered}
                caption={`${formatNumber(staffCovered - uncovered)} of ${formatNumber(staffCovered)} active staff`}
              />
            )}
            <div className="space-y-0.5 border-t border-border/50 pt-3">
              <StatRow
                label="Paid in the last run"
                value={formatNumber(covered)}
                hint={latest?.label}
                href={latest ? `/payroll/${latest.id}` : undefined}
              />
              <StatRow
                label="No structure on record"
                value={formatNumber(uncovered)}
                hint="Skipped by a generate, without warning"
                href="/payroll/structures"
              />
              <StatRow
                label="Runs in draft"
                value={formatNumber(drafts)}
                hint="Not committed to anybody"
                href="/payroll"
              />
              <StatRow
                label="Settlements outstanding"
                value="Open"
                hint="Final dues for staff who have left"
                href="/payroll/settlements"
              />
            </div>
          </div>
        </GlassPanel>
      ),
    },
    {
      id: 'runs',
      title: 'The last runs',
      span: 8,
      node: (
        <GlassPanel
          className="h-full"
          title="The last runs"
          description="Newest first, drafts included and marked as such."
          tone="primary"
          more={{ href: '/payroll', label: 'All payroll runs' }}
        >
          {cycles.length > 0 ? (
            <RecordList
              items={cycles.slice(0, 8).map((cycle) => ({
                id: cycle.id,
                title: cycle.label,
                meta:
                  cycle.staff === 0
                    ? 'Nothing generated against it yet'
                    : `${formatNumber(cycle.staff)} staff · gross ${formatCurrency(cycle.gross)} · deductions ${formatCurrency(cycle.deductions)}`,
                href: `/payroll/${cycle.id}`,
                trailing: (
                  <>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {formatCurrency(cycle.net)}
                    </span>
                    <Badge
                      variant={
                        cycle.status === 'paid'
                          ? 'default'
                          : cycle.status === 'locked'
                            ? 'secondary'
                            : 'outline'
                      }
                    >
                      {titleCase(cycle.status)}
                    </Badge>
                  </>
                ),
              }))}
            />
          ) : (
            nothing(
              'No payroll run yet',
              'Create a run for a month and it appears here once generated.',
              CalendarClock,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'split',
      title: 'Where the money goes',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Where the money goes"
          description={
            latest
              ? `Every line of the ${latest.label} run, by kind.`
              : 'Every line of the latest issued run, by kind.'
          }
          tone="warning"
          more={{ href: '/settings/payroll/components', label: 'Salary components' }}
        >
          {Object.keys(byKind).length > 0 ? (
            <ShareBar
              data={Object.entries(byKind).map(([kind, amount]) => ({
                name: titleCase(kind),
                value: amount,
              }))}
              format="currency"
              measure="in the last run"
            />
          ) : (
            nothing(
              'Nothing to break down',
              'The split appears once a run has been generated and locked.',
              Scissors,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'components',
      title: 'Biggest earnings components',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Biggest earnings components"
          description={
            latest ? `Across the ${latest.label} run.` : 'Across the latest issued run.'
          }
          tone="info"
          more={{ href: '/settings/payroll/components', label: 'Salary components' }}
        >
          {topComponents.length > 0 ? (
            <BarList
              data={topComponents.map((row) => ({ label: row.name, value: row.value }))}
              format={formatCurrency}
              measure="Earnings by component"
            />
          ) : (
            nothing(
              'No components to rank',
              'A locked run carries its own snapshot of every component.',
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'by-run',
      title: 'Cost by run',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Cost by run"
          description="See the total cost of each salary run. Use this amount to plan the budget."
          tone="primary"
          more={{ href: '/payroll', label: 'All payroll runs' }}
        >
          {issued.length > 0 ? (
            <BarList
              data={issued
                .slice(0, 12)
                .map((cycle) => ({
                  label: cycle.label,
                  value: cycle.gross,
                  hint: `${formatNumber(cycle.staff)} staff · net ${formatCurrency(cycle.net)}`,
                }))}
              format={formatCurrency}
              measure="Gross cost by run"
            />
          ) : (
            nothing('No issued run yet', 'A run counts here once it has been locked.', Users)
          )}
        </GlassPanel>
      ),
    },
  ];

  return (
    <DashField>
      <PageHeader
        title="Payroll dashboard"
        description="See what staff were paid and what was taken out of their pay. Check the next salary run."
        breadcrumbs={[{ label: 'Payroll Office', href: '/payroll' }, { label: 'Dashboard' }]}
      />
      <TaskCards
        label="Payroll tasks"
        tasks={[
          { href: "/payroll", title: "Monthly payroll", description: "Check or prepare a month's salaries.", icon: Banknote, primary: true },
          { href: "/payroll/structures", title: "Salary setup", description: "See how staff pay is worked out.", icon: FileText },
        ]}
      />

      <DashHero
        label={latest ? `Net paid · ${latest.label}` : 'Net paid'}
        value={latest ? formatCurrency(latest.net) : '—'}
        icon={Banknote}
        tone="success"
        caption={
          latest
            ? `Across ${formatNumber(latest.staff)} staff. The run cost the school ${formatCurrency(latest.gross)} in gross pay, of which ${formatCurrency(latest.deductions)} was withheld. This run is ${titleCase(latest.status).toLowerCase()}.`
            : 'No month has been locked yet. Make the salary list for a month. Check the day counts and then lock it. Draft amounts are left out of the totals here.'
        }
        facts={[
          { label: 'Paid this year', value: formatCurrency(yearNet) },
          { label: 'Issued runs', value: formatNumber(issued.length) },
          { label: 'In draft', value: formatNumber(drafts) },
          { label: 'No salary set', value: formatNumber(uncovered) },
        ]}
      />

      {uncovered > 0 && (
        <GlassPanel tone="destructive">
          <div className="flex flex-col gap-3 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-medium">
                {formatNumber(uncovered)} active staff have no salary structure
              </p>
              <p className="text-sm text-muted-foreground">
                The next salary run skips these staff. Set up their salaries so they get payslips.
              </p>
            </div>
            <Button asChild variant="outline">
              <Link href="/payroll/structures">Set their salary</Link>
            </Button>
          </div>
        </GlassPanel>
      )}

      <ArrangeableDashboard storageKey="payroll" widgets={widgets} saved={layout} />
    </DashField>
  );
}
