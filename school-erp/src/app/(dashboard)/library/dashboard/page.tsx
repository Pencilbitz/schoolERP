import {
  BookMarked,
  BookOpenCheck,
  Bookmark,
  CalendarClock,
  IndianRupee,
  Library,
  TriangleAlert,
  Undo2,
  Users,
} from '@/components/icons';
import type { Metadata } from 'next';

import { ArrangeableDashboard, type ArrangeableWidget } from '@/components/dashboard/arrangeable';
import { BarList } from '@/components/dashboard/bar-list';
import { ChartWell, DashField, GlassPanel, StatRow } from '@/components/dashboard/glass';
import { DashHero } from '@/components/dashboard/hero';
import { Meter } from '@/components/dashboard/meter';
import { MetricTile } from '@/components/dashboard/metric-tile';
import { STATUS } from '@/components/dashboard/palette';
import { RecordList } from '@/components/dashboard/record-list';
import { ShareBar } from '@/components/dashboard/share-bar';
import { TrendArea } from '@/components/dashboard/trend-area';
import { PageHeader } from '@/components/shared/page-header';
import { TaskCards } from '@/components/shared/task-cards';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { getDashboardLayout } from '@/features/dashboard/layout';
import {
  loadLibraryDashboardAnalytics,
  WINDOW_DAYS,
} from '@/features/library/dashboard-analytics';
import { requirePage } from '@/lib/auth/session';
import { formatCurrency, formatNumber, titleCase } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import type { LibraryDashboard } from '@/types/database';

export const metadata: Metadata = { title: 'Library dashboard' };

/**
 * The library overview.
 *
 * The lead figure is currently-overdue books, not stock on hand or money
 * collected: it is the number that says whether today needs chasing anyone,
 * which is what a librarian opens this page to check.
 *
 * Everything else qualifies it, and the qualification is the point — a count of
 * fourteen overdue books is a prompt to open another screen, so this page also
 * says how late they are, who has them, and what they will cost when they come
 * back. The ageing bands are the useful cut: a week late is a reminder, a term
 * late is a replacement invoice, and one number cannot mean both.
 */
export default async function LibraryDashboardPage() {
  await requirePage('library');
  const supabase = await createClient();

  const [{ data }, analytics, layout] = await Promise.all([
    supabase.rpc('library_dashboard'),
    loadLibraryDashboardAnalytics(),
    getDashboardLayout('library'),
  ]);

  const stats = data as LibraryDashboard | null;

  const overdue = stats?.currently_overdue ?? 0;
  const outstanding = stats?.fines_outstanding ?? 0;
  const copies = stats?.copies ?? 0;
  const available = stats?.available_copies ?? 0;
  const onLoan = analytics.copies.issued ?? Math.max(0, copies - available);

  const nothing = (title: string, description: string, icon = BookMarked) => (
    <EmptyState icon={icon} title={title} description={description} className="py-8" />
  );

  const widgets: ArrangeableWidget[] = [
    /* ---- The figures ---------------------------------------------------- */

    {
      id: 'catalogue',
      title: 'Books in the catalogue',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={0}
          label="Books in the catalogue"
          value={formatNumber(stats?.books ?? 0)}
          icon={BookMarked}
          tone="primary"
          href="/library/books"
          hint={`${formatNumber(available)} of ${formatNumber(copies)} copies on the shelf`}
        />
      ),
    },
    {
      id: 'members',
      title: 'Members',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={1}
          label="Members"
          value={formatNumber(stats?.members ?? 0)}
          icon={Users}
          tone="info"
          href="/library/members"
          hint={`${formatNumber(stats?.active_members ?? 0)} active`}
        />
      ),
    },
    {
      id: 'overdue',
      title: 'Currently overdue',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={2}
          label="Currently overdue"
          value={formatNumber(overdue)}
          icon={TriangleAlert}
          tone={overdue > 0 ? 'destructive' : 'success'}
          href="/library/overdue"
          hint={
            overdue > 0
              ? `${formatCurrency(analytics.accruing)} in fines already accrued on them`
              : 'Nothing overdue right now'
          }
        />
      ),
    },
    {
      id: 'fines',
      title: 'Fines outstanding',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={3}
          label="Fines outstanding"
          value={formatCurrency(outstanding)}
          icon={IndianRupee}
          tone={outstanding > 0 ? 'warning' : 'success'}
          href="/library/fines"
          hint={
            outstanding > 0
              ? 'Collectible now — the book has already come back'
              : 'Nothing owed on a returned book'
          }
        />
      ),
    },
    {
      id: 'issued-today',
      title: 'Issued today',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={4}
          label="Issued today"
          value={formatNumber(stats?.issued_today ?? 0)}
          icon={BookOpenCheck}
          tone="success"
          href="/library/circulation/issue"
          trend={analytics.flow.slice(-14).map((day) => day.issued)}
          hint={`Against ${formatNumber(stats?.returned_today ?? 0)} returned`}
        />
      ),
    },
    {
      id: 'returned-today',
      title: 'Returned today',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={5}
          label="Returned today"
          value={formatNumber(stats?.returned_today ?? 0)}
          icon={Undo2}
          tone="info"
          href="/library/circulation/return"
          trend={analytics.flow.slice(-14).map((day) => day.returned)}
          hint={`Last ${WINDOW_DAYS} days beneath`}
        />
      ),
    },
    {
      id: 'reservations',
      title: 'Reservations waiting',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={6}
          label="Reservations waiting"
          value={formatNumber(analytics.reservations.waiting)}
          icon={Bookmark}
          tone={analytics.reservations.ready > 0 ? 'warning' : 'neutral'}
          href="/library/reservations"
          hint={
            analytics.reservations.ready > 0
              ? `${formatNumber(analytics.reservations.ready)} held and not collected`
              : 'Nothing is being held for collection'
          }
        />
      ),
    },
    {
      id: 'out-of-circulation',
      title: 'Out of circulation',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={7}
          label="Out of circulation"
          value={formatNumber(analytics.unavailable)}
          icon={TriangleAlert}
          tone={analytics.unavailable > 0 ? 'warning' : 'success'}
          href="/library/lost-damaged"
          hint={
            analytics.unavailable > 0
              ? 'Lost, damaged, in repair or unaccounted for'
              : 'Every copy is accounted for'
          }
        />
      ),
    },

    /* ---- The charts ----------------------------------------------------- */

    {
      id: 'flow',
      title: 'Issues and returns',
      span: 8,
      node: (
        <GlassPanel
          className="h-full"
          title="Issues and returns"
          description={`Both directions, day by day, across the last ${WINDOW_DAYS} days.`}
          tone="primary"
          more={{ href: '/library/transactions', label: 'Transaction log' }}
        >
          {analytics.flow.some((day) => day.issued > 0 || day.returned > 0) ? (
            // Two plots rather than two lines on one: they are the same unit, so
            // one scale would be honest, but a crossing pair of lines is read as
            // a balance rather than as two counts. Stacked, each keeps its own
            // shape and the reader compares heights at the same x.
            <div className="space-y-3">
              <ChartWell label="Issued">
                <TrendArea
                  data={analytics.flow.map((day) => ({ label: day.label, value: day.issued }))}
                  format="number"
                  measure="Books issued"
                  height={150}
                />
              </ChartWell>
              <ChartWell label="Returned">
                <TrendArea
                  data={analytics.flow.map((day) => ({ label: day.label, value: day.returned }))}
                  format="number"
                  measure="Books returned"
                  height={150}
                />
              </ChartWell>
            </div>
          ) : (
            nothing(
              'Nothing has moved yet',
              'Issue or return a book and both lines start here.',
              BookOpenCheck,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'shelf',
      title: 'Where the copies are',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Where the copies are"
          description="Every copy in the catalogue, by its current state."
          tone="info"
          more={{ href: '/library/stock', label: 'Stock register' }}
        >
          <div className="space-y-4">
            {copies > 0 && (
              <Meter
                label="Copies out on loan"
                ratio={onLoan / copies}
                invert
                caption={`${formatNumber(onLoan)} of ${formatNumber(copies)} copies are with a borrower`}
              />
            )}
            {Object.keys(analytics.copies).length > 0 ? (
              <ShareBar
                data={Object.entries(analytics.copies).map(([status, n]) => ({
                  name: titleCase(status),
                  value: n,
                }))}
                format="number"
                measure="copies"
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                No copies have been added to the catalogue yet.
              </p>
            )}
          </div>
        </GlassPanel>
      ),
    },
    {
      id: 'ageing',
      title: 'How late the overdue books are',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="How late the overdue books are"
          description="A payment a week late needs a reminder. A payment a term late needs a fresh invoice."
          tone="destructive"
          more={{ href: '/library/overdue', label: 'Overdue register' }}
        >
          {overdue > 0 ? (
            <BarList
              data={analytics.ageing.filter((band) => band.value > 0)}
              format={formatNumber}
              measure="Overdue loans by age"
            />
          ) : (
            nothing(
              'Nothing is overdue',
              'Every book that is out is still within its due date.',
              CalendarClock,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'worst',
      title: 'Longest overdue',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Longest overdue"
          description="The books to chase first, oldest out at the top."
          tone="warning"
          more={{ href: '/library/overdue', label: 'Chase the whole list' }}
        >
          {analytics.worst.length > 0 ? (
            <RecordList
              items={analytics.worst.map((loan) => ({
                id: loan.id,
                title: loan.book,
                meta: `${loan.member} · ${titleCase(loan.memberType)}`,
                href: '/library/overdue',
                trailing: (
                  <>
                    {loan.fine > 0 && (
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {formatCurrency(loan.fine)}
                      </span>
                    )}
                    <Badge variant="destructive">{formatNumber(loan.days)} days</Badge>
                  </>
                ),
              }))}
            />
          ) : (
            nothing('Nothing to chase', 'No book is past its due date.', CalendarClock)
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'popular',
      title: 'Most issued books',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Most issued books"
          description={`Across the last ${WINDOW_DAYS} days.`}
          tone="success"
          more={{ href: '/library/reports/popular-books', label: 'Full report' }}
        >
          {stats?.top_books.length ? (
            <BarList
              data={stats.top_books.map((row) => ({
                label: row.name,
                value: row.value,
                hint: row.hint ?? undefined,
              }))}
              format={formatNumber}
              measure="Times issued"
            />
          ) : (
            nothing(
              'Nothing issued recently',
              `No book has left the shelf in the last ${WINDOW_DAYS} days.`,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'borrowers',
      title: 'Who is reading',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Who is reading"
          description={`Members by loans taken in the last ${WINDOW_DAYS} days.`}
          tone="info"
          more={{ href: '/library/members', label: 'Member register' }}
        >
          {analytics.borrowers.length > 0 ? (
            <BarList
              data={analytics.borrowers.map((row) => ({
                label: row.name,
                value: row.loans,
                hint: row.outstanding > 0 ? `${formatNumber(row.outstanding)} still out` : undefined,
              }))}
              format={formatNumber}
              measure="Loans taken"
            />
          ) : (
            nothing('Nobody has borrowed yet', 'Issue a book and the readers appear here.', Users)
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'membership',
      title: 'Membership breakdown',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Membership breakdown"
          description="Share of members by membership type."
          tone="primary"
          more={{ href: '/library/reports/membership-summary', label: 'Full report' }}
        >
          {stats?.by_membership_type.length ? (
            <ShareBar data={stats.by_membership_type} format="number" measure="members" />
          ) : (
            nothing('No members yet', 'Add a member to see the breakdown here.', Users)
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'money',
      title: 'The fine ledger',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="The fine ledger"
          description="What has been collected, what is owed, and what is still growing."
          tone="warning"
          more={{ href: '/library/fines', label: 'Fine register' }}
        >
          <div className="space-y-3">
            {/* Three states of the same rupee — banked, collectible now, still
                running — so they share a unit and belong on one baseline. Which
                pile is biggest is the whole question a librarian brings to this
                panel, and it is the one thing three stacked figures hide. */}
            <BarList
              data={[
                {
                  label: 'Collected this month',
                  value: stats?.fines_collected_month ?? 0,
                  href: '/library/fines',
                  slot: STATUS.good,
                },
                {
                  label: 'Outstanding',
                  hint: 'books already back',
                  value: outstanding,
                  href: '/library/fines',
                  slot: STATUS.warning,
                },
                {
                  label: 'Still accruing',
                  hint: 'still out, growing daily',
                  value: analytics.accruing,
                  href: '/library/overdue',
                  slot: STATUS.serious,
                },
              ]}
              format={formatCurrency}
              measure="Fine money by which state it is in"
            />
            <div className="border-t border-border/50 pt-2">
              <StatRow
                label="Copies lost or damaged"
                value={formatNumber(analytics.unavailable)}
                hint="Each one needs writing off or replacing"
                href="/library/lost-damaged"
              />
            </div>
          </div>
        </GlassPanel>
      ),
    },
  ];

  return (
    <DashField>
      <PageHeader
        title="Library"
        description="See books lent out, books due back and library fines."
        breadcrumbs={[{ label: 'Library', href: '/library' }, { label: 'Dashboard' }]}
      />
      <TaskCards
        label="Library tasks"
        tasks={[
          { href: "/library/transactions", title: "Lend or return a book", description: "Open the list of books lent out and returned.", icon: BookOpenCheck, primary: true },
          { href: "/library/reports", title: "Library reports", description: "Check books, fines and loans.", icon: BookMarked },
        ]}
      />

      <DashHero
        label="Currently overdue"
        value={formatNumber(overdue)}
        icon={Library}
        tone={overdue > 0 ? 'destructive' : 'success'}
        caption={
          overdue > 0
            ? `${formatCurrency(analytics.accruing)} in fines has accrued on them so far, and ${formatCurrency(outstanding)} is already owed on books that are back.`
            : outstanding > 0
              ? `Nothing is late. ${formatCurrency(outstanding)} in fines is still owed on books that have come back.`
              : 'Nothing is late and no fine is outstanding.'
        }
        facts={[
          { label: 'Issued today', value: formatNumber(stats?.issued_today ?? 0) },
          { label: 'Returned today', value: formatNumber(stats?.returned_today ?? 0) },
          { label: 'Fines this month', value: formatCurrency(stats?.fines_collected_month ?? 0) },
          { label: 'On loan now', value: formatNumber(onLoan) },
        ]}
      />

      {analytics.capped && (
        <GlassPanel tone="warning">
          <p className="pt-4 text-sm text-muted-foreground">
            This library has moved more than 4,000 books in the last {WINDOW_DAYS} days. The lists
            below are built from the most recent of them, so they are a floor rather than a total.
          </p>
        </GlassPanel>
      )}

      <ArrangeableDashboard storageKey="library" widgets={widgets} saved={layout} />
    </DashField>
  );
}
