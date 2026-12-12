import {
  AlarmClock,
  Banknote,
  BadgePercent,
  CalendarDays,
  CalendarClock,
  Coins,
  FileMinus2,
  Gauge,
  HandCoins,
  Landmark,
  Layers,
  PenLine,
  ReceiptText,
  ScrollText,
  Stamp,
  TicketX,
  TrendingUp,
  Undo2,
  UserRound,
  Wallet,
} from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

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
import { FeePageHeader } from '@/features/fees/ui';
import { FeeTaskCards } from '@/features/fees/ui/fee-task-cards';
import { EmptyState, ErrorState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { getDashboardLayout } from '@/features/dashboard/layout';
import { loadFeeDashboardAnalytics, RECENT_DAYS } from '@/features/fees/dashboard-analytics';
import { FeeSetupChecklist } from '@/features/fees/setup-checklist';
import { loadFeeReadiness } from '@/features/fees/readiness';
import { getAcademicYear } from '@/lib/academic-year';
import { requirePage } from '@/lib/auth/session';
import { formatCurrency, formatDate, formatNumber, titleCase } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import type { FeesDashboard } from '@/types/database';

export const metadata: Metadata = { title: 'Fee Counter' };

/**
 * The fees overview.
 *
 * Every year figure on this page is summed in SQL by `fees_dashboard`, not
 * here. That is not a preference: PostgREST caps a response at 1000 rows, so a
 * page that fetches receipts and adds them up in JavaScript reports the right
 * total until the school raises its 1001st receipt and a quietly wrong one from
 * then on. Anything needing a receipt's own columns — who keyed it, what it
 * settled, whether it was back-dated — is computed over a bounded recent window
 * by `dashboard-analytics`, and every panel built from that window says so.
 *
 * The lead figure is what has come in, because that is what somebody opening
 * Fees on a Tuesday morning came to check. Everything else exists to qualify
 * it — when it came in, how, from whom, against which heads, and what is still
 * on demand or waiting for a signature.
 *
 * ── Why it is arrangeable rather than a fixed statement ────────────────────
 * It was a statement of account: one figure ruled beside its qualifications, in
 * a fixed order, on the argument that money screens should not be mistaken for
 * the overview pages the rest of the ERP is made of.
 *
 * That argument holds for the FIGURES and not for the ARRANGEMENT. Fees has
 * more readers than any other module and they do not want the same page: the
 * bursar wants the year's trend and the head breakdown, the counter clerk wants
 * today, the average receipt and what is in the cheque drawer, the principal
 * wants the approval queues and nothing else above the fold. A single fixed
 * order serves one of them, and arguing about which produces a page that serves
 * none. So every panel is declared as a widget and the reader decides — the
 * same arrangement the admission dashboard uses, remembered per browser.
 *
 * The consequence for this file is the one `admission/dashboard` states: a
 * panel may not decide it has nothing to say and vanish. A widget that
 * disappears when a school has issued no challans cannot be switched back on,
 * and its absence reads as a missing feature rather than a missing setting. So
 * every one of them renders, and the empty ones name what would fill them.
 */
export default async function FeesDashboardPage() {
  await requirePage('fees');
  const supabase = await createClient();

  const year = await getAcademicYear();
  const sessionId = year.selected?.id ?? null;

  const recentQuery = supabase
    .from('fee_receipts')
    .select('id, receipt_no, fee_for, amount, payment_mode, paid_on, enquiry_id, student_id')
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(6);

  const [statsResult, recentResult, readiness, analytics, layout] = await Promise.all([
    supabase.rpc('fees_dashboard', { p_session_id: sessionId }),
    // Filtered only when there is a year to filter by — an empty string is not a
    // uuid, and PostgREST answers that with an error rather than no rows.
    sessionId ? recentQuery.eq('academic_session_id', sessionId) : recentQuery,
    loadFeeReadiness(),
    loadFeeDashboardAnalytics(sessionId),
    getDashboardLayout('fees'),
  ]);

  const stats = statsResult.data as FeesDashboard | null;
  const recent = recentResult.data ?? [];

  /**
   * ── A failed `fees_dashboard` is not a school that has taken no money ──────
   *
   * `statsResult.error` was never read. Every figure on this page then flowed
   * through `?? 0`, so a timeout, a revoked grant or a broken RPC rendered the
   * module home for MONEY as a confident statement: "Collected ₹0.00 · Across 0
   * receipts, every one of them still live", "Collected today ₹0.00", and three
   * charts in their "Nothing collected yet" state. A bursar opening Fees during
   * a database blip was told the school had taken nothing all year, with no
   * hint that the page had failed to ask.
   *
   * Two things follow from reading it. The failure is SAID, in a banner above
   * the figures; and every number that came from this RPC is drawn as an em dash
   * rather than as a zero — `money()` and `count()` below are the only way those
   * figures reach the page. Unknown and none are different answers, and ₹0.00 is
   * the wrong one to guess.
   *
   * The rest of the page is left alone on purpose: `dashboard-analytics`, the
   * readiness checklist and the recent-receipt list are separate reads that may
   * well have succeeded, and blanking them too would hide facts the reader can
   * still trust.
   */
  const statsError = statsResult.error;
  if (statsError) {
    // Logged as well as shown. The banner tells the bursar; this tells whoever
    // is asked why the bursar saw it.
    console.error('[fees] fees_dashboard failed:', statsError.message);
  }

  /** A year total, or an em dash when the RPC that holds it failed. */
  const money = (value: number | null | undefined) =>
    statsError ? '—' : formatCurrency(value ?? 0);
  /** The same, for a count. */
  const count = (value: number | null | undefined) =>
    statsError ? '—' : formatNumber(value ?? 0);

  // Six rows at most, so the payer names cost two queries rather than twelve.
  const enquiryIds = [...new Set(recent.map((r) => r.enquiry_id).filter(Boolean))] as string[];
  const studentIds = [...new Set(recent.map((r) => r.student_id).filter(Boolean))] as string[];

  const [{ data: enquiries }, { data: students }] = await Promise.all([
    enquiryIds.length
      ? supabase.from('admission_enquiries').select('id, student_name').in('id', enquiryIds)
      : Promise.resolve({ data: [] as { id: string; student_name: string }[] }),
    studentIds.length
      ? supabase.from('students').select('id, first_name, last_name').in('id', studentIds)
      : Promise.resolve({
          data: [] as { id: string; first_name: string; last_name: string | null }[],
        }),
  ]);

  const payerById = new Map<string, string>();
  for (const enquiry of enquiries ?? []) payerById.set(enquiry.id, enquiry.student_name);
  for (const student of students ?? []) {
    payerById.set(student.id, [student.first_name, student.last_name].filter(Boolean).join(' '));
  }

  const challans = stats?.challans ?? {};
  const issued = challans.issued?.n ?? 0;
  const paid = challans.paid?.n ?? 0;
  const demanded = (challans.issued?.amount ?? 0) + (challans.paid?.amount ?? 0);
  const settled = challans.paid?.amount ?? 0;

  const refundsPending = stats?.refunds?.pending;
  const byMonth = stats?.by_month ?? [];

  // Only the closed months, so the delta is not comparing a full month with
  // however much of this one has happened.
  const closed = byMonth.slice(0, -1);
  const lastFull = closed.at(-1)?.value ?? 0;
  const previousFull = closed.at(-2)?.value ?? 0;
  const monthDelta = previousFull > 0 ? ((lastFull - previousFull) / previousFull) * 100 : null;

  const { recent: last30, queues, window } = analytics;

  /** Everything sitting on somebody's desk. The one number a principal wants. */
  const waiting =
    (refundsPending?.n ?? 0) + queues.waivers.n + queues.concessions.n + queues.cancellations.n;

  const period = year.selected ? ` in ${year.selected.name}` : '';
  const since = `${formatDate(window.from)} – ${formatDate(window.to)}`;

  /**
   * What a panel shows when its answer is "none yet".
   *
   * A bare grey sentence in an otherwise full-height card reads as a panel that
   * failed rather than one with nothing to say, and most of this page is empty
   * for a school in its first week. Every one of them gets the same framed
   * state, naming what would fill it.
   */
  const nothing = (title: string, description: string, icon = Banknote) => (
    <EmptyState icon={icon} title={title} description={description} className="py-8" />
  );

  /* ---------------------------------------------------------------------- */
  /* The widgets                                                             */
  /* ---------------------------------------------------------------------- */

  /*
   * ── Why the spans are what they are ─────────────────────────────────────
   *
   * The grid is twelve columns and a row that does not add up to twelve leaves
   * the remainder as bare page, which reads as a panel that failed to load
   * rather than as a design. Three rows did not.
   *
   * These are the DEFAULT arrangement — the one every school sees until
   * somebody resizes a panel — so they are the ones that have to tile. The
   * `defaultHidden` panels are excluded from the sum on purpose: they are off
   * until a reader turns one on, and a reader who does has the resize control
   * right there on its header.
   *
   * If you add a widget, add its span to the row it lands in and check the
   * total. The rows, in order: 3·3·3·3 / 3·3·3·3 / 4·4·4 / 4·4·4 / 8·4 / 8·4 / 6·6 /
   * 4·4·4 / 6·6 / 6·6.
   */
  const widgets: ArrangeableWidget[] = [
    {
      id: 'today',
      title: 'Collected today',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={0}
          label="Collected today"
          value={money(stats?.today)}
          icon={Banknote}
          tone={statsError ? 'neutral' : 'success'}
          href="/fees/daybook"
          // The last fortnight of the window, so the tile answers "and is that a
          // normal day?" rather than only "how much".
          trend={last30.byDay.slice(-14).map((point) => point.value)}
          hint={
            statsError
              ? 'The counter total could not be read'
              : `${formatNumber(stats?.today_receipts ?? 0)} receipts at the counter`
          }
        />
      ),
    },
    {
      id: 'month',
      title: 'Last full month',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={1}
          label="Last full month"
          value={statsError ? '—' : formatCurrency(lastFull)}
          icon={CalendarDays}
          tone={statsError ? 'neutral' : 'primary'}
          /* /fees/reports is the report catalogue now; the figures these tiles
             drill into are on the collection dashboard, which is where they
             have always actually gone. */
          href="/fees/reports/summary"
          delta={
            monthDelta === null
              ? undefined
              : { value: Number(monthDelta.toFixed(1)), label: 'vs the month before', unit: '%' }
          }
          hint={
            statsError
              ? 'The monthly totals could not be read'
              : (closed.at(-1)?.label ?? 'No month has closed yet')
          }
        />
      ),
    },
    {
      id: 'receipts',
      title: 'Live receipts',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={2}
          label="Live receipts"
          value={count(stats?.receipts)}
          icon={ReceiptText}
          tone={statsError ? 'neutral' : 'info'}
          href="/fees/collection"
          hint={
            statsError
              ? 'The receipt count could not be read'
              : (year.selected?.name ?? 'Across every year')
          }
        />
      ),
    },
    {
      id: 'average',
      title: 'Average receipt',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={3}
          label="Average receipt"
          value={last30.receipts > 0 ? formatCurrency(last30.average) : '—'}
          icon={Gauge}
          tone="neutral"
          href="/fees/reports/summary"
          hint={
            last30.receipts > 0
              ? `Across ${formatNumber(last30.receipts)} in the last ${window.days} days · largest ${formatCurrency(last30.largest)}`
              : `Nothing taken in the last ${window.days} days`
          }
        />
      ),
    },
    {
      id: 'fines',
      title: 'Late fees collected',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={4}
          label="Late fees collected"
          value={money(stats?.fines)}
          icon={AlarmClock}
          tone={!statsError && (stats?.fines ?? 0) > 0 ? 'warning' : 'neutral'}
          href="/fees/fines"
          hint={
            statsError
              ? 'The late-fee total could not be read'
              : (stats?.collected ?? 0) > 0
                ? `${(((stats?.fines ?? 0) / (stats?.collected || 1)) * 100).toFixed(1)}% of everything collected${period}`
                : 'Penalty within the collected figure, not on top of it'
          }
        />
      ),
    },
    {
      id: 'challans-open',
      title: 'Challans awaiting payment',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={5}
          label="Challans awaiting payment"
          value={formatNumber(issued)}
          icon={ScrollText}
          tone={issued > 0 ? 'warning' : 'success'}
          href="/fees/challans"
          hint={
            issued > 0
              ? `${formatCurrency(challans.issued?.amount ?? 0)} still on demand`
              : 'Every challan raised has been settled'
          }
        />
      ),
    },
    {
      id: 'challans-expired',
      title: 'Challans past their date',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={6}
          label="Challans past their date"
          value={formatNumber(analytics.challansExpired.n)}
          icon={CalendarClock}
          tone={analytics.challansExpired.n > 0 ? 'destructive' : 'success'}
          href="/fees/challans"
          hint={
            analytics.challansExpired.n > 0
              ? `${formatCurrency(analytics.challansExpired.amount)} the bank will no longer accept`
              : 'Nothing issued has gone stale'
          }
        />
      ),
    },
    {
      id: 'refunds',
      title: 'Refunds pending',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={7}
          label="Refunds pending"
          value={count(refundsPending?.n)}
          icon={Undo2}
          tone={!statsError && (refundsPending?.n ?? 0) > 0 ? 'destructive' : 'neutral'}
          href="/fees/refunds"
          hint={
            statsError
              ? 'The refund queue could not be read'
              : refundsPending?.n
                ? `${formatCurrency(refundsPending.amount)} awaiting a decision`
                : `${formatCurrency(queues.refundsApproved.amount)} approved and paid out${period}`
          }
        />
      ),
    },
    {
      id: 'cancelled',
      title: 'Cancelled receipts',
      span: 4,
      node: (
        <MetricTile
          className="h-full"
          index={8}
          label="Cancelled receipts"
          value={count(stats?.cancelled)}
          icon={TicketX}
          tone={!statsError && (stats?.cancelled ?? 0) > 0 ? 'warning' : 'neutral'}
          href="/fees/cancel"
          hint={
            statsError
              ? 'The cancellation total could not be read'
              : (stats?.cancelled ?? 0) > 0
                ? `${formatCurrency(stats?.cancelled_amount ?? 0)} struck out and kept for the audit trail`
                : 'Nothing has been struck out'
          }
        />
      ),
    },
    {
      id: 'bounced',
      title: 'Cheques returned',
      span: 4,
      node: (
        <MetricTile
          className="h-full"
          index={9}
          label="Cheques returned"
          value={formatNumber(analytics.bounced.n)}
          icon={FileMinus2}
          tone={analytics.bounced.n > 0 ? 'destructive' : 'success'}
          href="/fees/cancel"
          hint={
            analytics.bounced.n > 0
              ? `${formatCurrency(analytics.bounced.amount)} the bank sent back`
              : 'Nothing the school banked has come back'
          }
        />
      ),
    },
    {
      id: 'instruments',
      title: 'Cheques on file',
      span: 4,
      node: (
        <MetricTile
          className="h-full"
          index={10}
          label="Cheques on file"
          value={formatNumber(analytics.instruments.open)}
          icon={Stamp}
          tone={analytics.instruments.unused > 0 ? 'info' : 'neutral'}
          href="/fees/collect"
          hint={
            analytics.instruments.open > 0
              ? `${formatCurrency(analytics.instruments.unused)} of ${formatCurrency(analytics.instruments.faceValue)} not yet drawn against`
              : 'No pooled cheque or draft is open'
          }
        />
      ),
    },
    {
      id: 'adhoc',
      title: 'Adhoc charges raised',
      span: 4,
      node: (
        <MetricTile
          className="h-full"
          index={11}
          label="Adhoc charges raised"
          value={formatNumber(analytics.adhoc.n)}
          icon={PenLine}
          tone={analytics.adhoc.n > 0 ? 'info' : 'neutral'}
          href="/fees/types"
          hint={
            analytics.adhoc.n > 0
              ? `${formatCurrency(analytics.adhoc.amount)} charged outside every price list${period}`
              : 'Nothing charged case by case'
          }
        />
      ),
    },
    {
      id: 'backdated',
      title: 'Back-dated receipts',
      span: 4,
      node: (
        <MetricTile
          className="h-full"
          index={12}
          label="Back-dated receipts"
          value={formatNumber(last30.backdated)}
          icon={CalendarClock}
          tone={last30.backdated > 0 ? 'warning' : 'neutral'}
          href="/fees/daybook"
          hint={
            last30.backdated > 0
              ? `Dated before the day they were keyed, in the last ${window.days} days`
              : 'Everything was keyed on the day it was taken'
          }
        />
      ),
    },
    {
      id: 'waiting',
      title: 'Waiting on a signature',
      span: 4,
      node: (
        <MetricTile
          className="h-full"
          index={13}
          label="Waiting on a signature"
          value={formatNumber(waiting)}
          icon={HandCoins}
          tone={waiting > 0 ? 'warning' : 'success'}
          href="/fees/waivers/approve"
          hint={
            waiting > 0
              ? 'Refunds, waivers, concessions and cancellations together'
              : 'Every request has been decided'
          }
        />
      ),
    },

    /* ---- The charts ----------------------------------------------------- */

    {
      id: 'trend',
      title: 'Collection through the year',
      span: 8,
      node: (
        <GlassPanel
          className="h-full"
          title="Collection through the year"
          description="Money in, month by month. The current month is still filling up."
          tone="primary"
          more={{ href: '/fees/reports/monthly-collection', label: 'Month-wise report' }}
        >
          {byMonth.some((point) => point.value > 0) ? (
            <ChartWell>
              <TrendArea data={byMonth} format="currency" measure="Collected" />
            </ChartWell>
          ) : statsError ? (
            // Not "nothing collected yet": this panel is drawn from the RPC
            // that failed, and its ordinary empty state is a claim about the
            // school rather than about the read.
            nothing(
              'The monthly totals could not be read',
              'The trend is drawn from the year’s totals, which this page failed to fetch.',
            )
          ) : (
            nothing(
              'Nothing collected yet',
              'The trend appears once the first receipt is raised.',
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'demand',
      title: 'Demand and settlement',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Demand and settlement"
          description="Challans the school has raised, against what has come back."
          tone="info"
          more={{ href: '/fees/challans', label: 'Challan register' }}
        >
          <div className="space-y-4">
            <Meter
              label="Challan value settled"
              ratio={demanded > 0 ? settled / demanded : 0}
              caption={
                statsError
                  ? 'The challan totals could not be read'
                  : demanded > 0
                    ? `${formatCurrency(settled)} of ${formatCurrency(demanded)} demanded`
                    : 'No challan has been raised yet'
              }
            />
            <div className="space-y-0.5 border-t border-border/50 pt-3">
              <StatRow label="Issued, unpaid" value={count(issued)} href="/fees/challans" />
              <StatRow label="Paid" value={count(paid)} />
              <StatRow
                label="Past their valid-till date"
                value={formatNumber(analytics.challansExpired.n)}
                hint="Still unpaid, and the bank will no longer take them"
              />
              <StatRow
                label="Cancelled or superseded"
                value={count((challans.cancelled?.n ?? 0) + (challans.superseded?.n ?? 0))}
              />
            </div>
          </div>
        </GlassPanel>
      ),
    },
    {
      id: 'daily',
      title: `The counter, day by day`,
      span: 8,
      node: (
        <GlassPanel
          className="h-full"
          title="The counter, day by day"
          description={`Money in each day over the last ${window.days} days — ${since}.`}
          tone="success"
          more={{ href: '/fees/daybook', label: 'Day book' }}
        >
          {last30.collected > 0 ? (
            <ChartWell>
              <TrendArea data={last30.byDay} format="currency" measure="Collected" height={180} />
            </ChartWell>
          ) : (
            nothing(
              'A quiet month',
              `Nothing has been taken at the counter since ${formatDate(window.from)}.`,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'modes',
      title: 'How families paid',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="How families paid"
          description={`The split across cash, cheque, online and the rest${period}.`}
          tone="info"
          more={{ href: '/fees/banking', label: 'Banking' }}
        >
          {stats?.by_mode.length ? (
            <ShareBar
              data={stats.by_mode.map((slice) => ({
                name: titleCase(slice.name),
                value: slice.value,
              }))}
              format="currency"
              measure="collected"
            />
          ) : statsError ? (
            nothing(
              'The split could not be read',
              'It is drawn from the year’s totals, which this page failed to fetch.',
              Wallet,
            )
          ) : (
            nothing(
              'No payments yet',
              'The split by mode appears with the first receipt.',
              Wallet,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'classes',
      title: 'Collection by class',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Collection by class"
          description="Largest first. Receipts against an applicant rather than a student are grouped as Applicants."
          tone="primary"
          more={{ href: '/fees/reports/class-wise-collection', label: 'Class-wise report' }}
        >
          {stats?.by_class.length ? (
            <BarList
              data={stats.by_class.slice(0, 10).map((row) => ({ label: row.name, value: row.value }))}
              format={formatCurrency}
              measure="Collected by class"
            />
          ) : statsError ? (
            nothing(
              'The class split could not be read',
              'It is drawn from the year’s totals, which this page failed to fetch.',
              Layers,
            )
          ) : (
            nothing(
              'Nothing collected against a class',
              'A receipt takes its class from the student it was raised for.',
              Layers,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'heads',
      title: 'What the money settled',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="What the money settled"
          description={`Which heads the last ${window.days} days of collection actually cleared.`}
          tone="success"
          more={{ href: '/fees/reports/head-wise-collection', label: 'By head and ledger' }}
        >
          {last30.byHead.length ? (
            <div className="space-y-3">
              <BarList
                data={last30.byHead.slice(0, 8).map((row) => ({ label: row.name, value: row.value }))}
                format={formatCurrency}
                measure="Collected by head"
              />
              {last30.unattributed > 0 && (
                <p className="border-t border-border/50 pt-3 text-xs text-muted-foreground">
                  {formatCurrency(last30.unattributed)} more came in against no named head — money
                  taken as a round figure towards fees. It is real and it is not guessed at here.
                </p>
              )}
            </div>
          ) : (
            nothing(
              'Nothing allocated yet',
              'A receipt says which head it cleared once it is taken against a bill rather than as a round figure.',
              Coins,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'queues',
      title: 'Waiting on a signature',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Waiting on a signature"
          description="Each of these is someone at a counter who cannot complete their work."
          tone={waiting > 0 ? 'warning' : 'success'}
          /* The hub, not the waiver queue. This panel counts four queues and
             used to send all four to one of them, so a reader who came for the
             three pending concessions landed on an empty waiver list and
             concluded the count was wrong. */
          more={{ href: '/fees/approvals', label: 'Check requests' }}
        >
          <div className="space-y-3">
            {/* Four queues, one unit — people waiting — so they are drawn
                against a common baseline and the longest one is visible without
                reading four figures. Counted, not totalled by value: an approver
                works through decisions, and one large refund is still one
                signature. */}
            <BarList
            data={[
              {
                label: 'Refunds',
                hint: refundsPending?.n ? formatCurrency(refundsPending.amount) : undefined,
                value: refundsPending?.n ?? 0,
                href: '/fees/refunds',
              },
              {
                label: 'Waivers',
                hint: queues.waivers.n ? formatCurrency(queues.waivers.amount) : undefined,
                value: queues.waivers.n,
                href: '/fees/waivers/approve',
              },
              {
                label: 'Concessions',
                hint: 'nothing is discounted until signed',
                value: queues.concessions.n,
                href: '/fees/concessions/approve',
              },
              {
                label: 'Receipt cancellations',
                hint: queues.cancellations.n
                  ? formatCurrency(queues.cancellations.amount)
                  : undefined,
                value: queues.cancellations.n,
                href: '/fees/cancel',
              },
              ].sort((a, b) => b.value - a.value)}
              format={formatNumber}
              measure="Decisions waiting on an approver"
              slot={STATUS.warning}
            />
            <div className="border-t border-border/50 pt-2">
              <StatRow
                label="Refunds approved and paid"
                value={formatCurrency(queues.refundsApproved.amount)}
                hint={`${formatNumber(queues.refundsApproved.n)} refunds${period}`}
              />
            </div>
          </div>
        </GlassPanel>
      ),
    },
    {
      id: 'collectors',
      title: 'Who took the money',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Who took the money"
          description={`By the person who keyed the receipt, over the last ${window.days} days.`}
          tone="info"
          more={{ href: '/fees/daybook', label: 'Day book' }}
        >
          {last30.byCollector.length ? (
            <div className="space-y-3">
              <BarList
                data={last30.byCollector.slice(0, 8).map((row) => ({
                  label: row.name,
                  value: row.amount,
                  hint: `${formatNumber(row.receipts)} receipts`,
                }))}
                format={formatCurrency}
                measure="Collected by counter clerk"
              />
              {last30.withoutCollector > 0 && (
                <p className="border-t border-border/50 pt-3 text-xs text-muted-foreground">
                  {formatCurrency(last30.withoutCollector)} more came in against no named person —
                  imported or seeded rows, which record no counter clerk. The bars are the money
                  somebody was signed in for, not the whole window.
                </p>
              )}
            </div>
          ) : (
            nothing(
              'Nobody has taken money yet',
              'Every receipt records who keyed it; the split appears with the first one.',
              UserRound,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'weekday',
      title: 'Which days are busy',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Which days are busy"
          description={`Money in by day of the week, over the last ${window.days} days. What to staff the counter for.`}
          tone="neutral"
        >
          {last30.collected > 0 ? (
            <BarList
              data={last30.byWeekday.map((point) => ({ label: point.label, value: point.value }))}
              format={formatCurrency}
              measure="Collected by weekday"
            />
          ) : (
            nothing(
              'Nothing to compare yet',
              'The weekly pattern appears once a few days of collection exist.',
              TrendingUp,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'window',
      title: `The last ${RECENT_DAYS} days`,
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title={`The last ${window.days} days`}
          description={since}
          tone="success"
          more={{ href: '/fees/reports/summary', label: 'Report on a period' }}
        >
          <div className="space-y-0.5">
            <StatRow label="Collected" value={formatCurrency(last30.collected)} />
            <StatRow label="Receipts" value={formatNumber(last30.receipts)} />
            <StatRow
              label="Late fees collected"
              value={formatCurrency(last30.fines)}
              href="/fees/fines"
            />
            <StatRow label="Average receipt" value={formatCurrency(last30.average)} />
            <StatRow label="Largest single receipt" value={formatCurrency(last30.largest)} />
            <div className="space-y-3 border-t border-border/50 pt-3">
              {/* The five figures above are four different units and rank
                  against nothing. These two are shares of a whole the page
                  already knows, which is what makes a window comparable with
                  the window before it. */}
              {(stats?.collected ?? 0) > 0 && (
                <Meter
                  label="Share of the year that came in here"
                  ratio={last30.collected / Math.max(1, stats?.collected ?? 0)}
                  caption={`${formatCurrency(last30.collected)} of ${formatCurrency(stats?.collected ?? 0)} collected${period}`}
                />
              )}
              <Meter
                label="Struck out again"
                invert
                ratio={last30.cancelled.amount / Math.max(1, last30.collected)}
                caption={
                  last30.cancelled.n
                    ? `${formatNumber(last30.cancelled.n)} receipts, ${formatCurrency(last30.cancelled.amount)} cancelled`
                    : 'Nothing struck out in the window'
                }
              />
            </div>
            {window.truncated && (
              <p className="pt-2 text-xs text-warning-foreground">
                More receipts fell in this window than one page holds, so these six figures are a
                partial reading. The year totals above are summed in the database and are not.
              </p>
            )}
          </div>
        </GlassPanel>
      ),
    },
    {
      id: 'recent',
      title: 'Latest receipts',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Latest receipts"
          description="The most recent money in, newest first."
          tone="primary"
          more={{ href: '/fees/collection', label: 'Every receipt' }}
        >
          {recent.length === 0 ? (
            nothing(
              'Nothing collected yet',
              'Receipts raised against a student or an applicant appear here.',
              ReceiptText,
            )
          ) : (
            <RecordList
              items={recent.map((receipt) => ({
                id: receipt.id,
                title: payerById.get(receipt.enquiry_id ?? receipt.student_id ?? '') ?? 'Unknown',
                meta: [receipt.receipt_no, receipt.fee_for, formatDate(receipt.paid_on)]
                  .filter(Boolean)
                  .join(' · '),
                href: '/fees/collection',
                trailing: (
                  <>
                    <Badge variant="outline">{titleCase(receipt.payment_mode)}</Badge>
                    <span className="font-semibold tabular-nums">
                      {formatCurrency(Number(receipt.amount))}
                    </span>
                  </>
                ),
              }))}
            />
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'reconcile',
      title: 'Cash and paper on hand',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Cash and paper on hand"
          description="What the school is physically holding, and what the bank has sent back."
          tone={analytics.bounced.n > 0 ? 'destructive' : 'neutral'}
          more={{ href: '/fees/banking', label: 'Bank payments and checks' }}
        >
          <div className="space-y-3">
            {/* Face value and the unused balance are two ends of one bar, and
                the bar is the reading that matters: how much of the paper the
                school is holding has actually been drawn against. Two figures
                in a column make the reader subtract. */}
            {analytics.instruments.faceValue > 0 && (
              <Meter
                label="Drawn against, of the face value held"
                ratio={
                  (analytics.instruments.faceValue - analytics.instruments.unused) /
                  Math.max(1, analytics.instruments.faceValue)
                }
                caption={`${formatCurrency(analytics.instruments.unused)} of ${formatCurrency(analytics.instruments.faceValue)} is still a balance a family can put towards another child`}
              />
            )}
            <StatRow
              label="Pooled cheques and drafts open"
              value={formatNumber(analytics.instruments.open)}
              hint="One cheque or draft covering more than one child"
            />
            <div className="border-t border-border/50 pt-2">
              <StatRow
                label="Returned by the bank"
                value={formatNumber(analytics.bounced.n)}
                hint={
                  analytics.bounced.n
                    ? `${formatCurrency(analytics.bounced.amount)} un-collected after the fact`
                    : 'Nothing has bounced'
                }
                href="/fees/cancel"
              />
              <StatRow
                label="Adhoc charges raised"
                value={formatCurrency(analytics.adhoc.amount)}
                hint={`${formatNumber(analytics.adhoc.n)} charges outside every price list`}
              />
            </div>
          </div>
        </GlassPanel>
      ),
    },
    {
      id: 'shortcuts',
      title: 'More fee tools',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="More fee tools"
          tone="neutral"
        >
          <div className="grid gap-2 sm:grid-cols-2">
            {[
              { href: '/fees/challans/generate', label: 'Generate challans', icon: ScrollText },
              { href: '/fees/concessions', label: 'Concessions', icon: BadgePercent },
              { href: '/fees/structures', label: 'Fee structures', icon: Layers },
              { href: '/fees/banking', label: 'Banking', icon: Landmark },
              { href: '/fees/reports', label: 'Fee reports', icon: TrendingUp },
            ].map((link) => (
              <Button key={link.href} asChild variant="outline" size="sm" className="justify-start">
                <Link href={link.href}>
                  <link.icon className="size-4" aria-hidden />
                  {link.label}
                </Link>
              </Button>
            ))}
          </div>
        </GlassPanel>
      ),
    },
  ];

  return (
    <DashField>
      <FeePageHeader
        title="Fee Counter"
        description="Collect fees, check unpaid fees and find receipts."
        breadcrumbs={[{ label: 'Fees' }, { label: 'Overview' }]}
      />

      {/* Above everything, including the checklist: if the totals could not be
          read then nothing below them is a fact about this school, and the
          reader has to know that before they read a single figure. */}
      {statsError && (
        <ErrorState
          title="The year’s fee totals could not be read"
          description={`${statsError.message} — the figures that come from those totals show as a dash rather than as zero, because unknown and none are different answers. The panels built from the last ${window.days} days are a separate read and are still shown.`}
        />
      )}

      <FeeTaskCards />

      {readiness.outstanding > 0 && <FeeSetupChecklist readiness={readiness} />}

      <DashHero
        label={`Collected${period}`}
        value={money(stats?.collected)}
        icon={Banknote}
        tone={statsError ? 'destructive' : 'success'}
        caption={
          statsError
            ? 'The year’s totals could not be read — see the notice above. This is not a figure of zero.'
            : stats && stats.cancelled > 0
              ? `Across ${formatNumber(stats.receipts)} live receipts. ${formatNumber(stats.cancelled)} cancelled receipts worth ${formatCurrency(stats.cancelled_amount)} are excluded and kept for the audit trail.`
              : `Across ${formatNumber(stats?.receipts ?? 0)} receipts, every one of them still live.`
        }
        facts={[
          { label: 'Today', value: money(stats?.today) },
          { label: 'Receipts today', value: count(stats?.today_receipts) },
          { label: 'Late fees within it', value: money(stats?.fines) },
          {
            label: 'Challans paid',
            value: statsError ? '—' : `${formatNumber(paid)} of ${formatNumber(paid + issued)}`,
          },
        ]}
      />

      {waiting > 0 && (
        <GlassPanel tone="warning">
          <div className="flex flex-col gap-3 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-medium">
                {formatNumber(waiting)} fee requests need a decision
              </p>
              <p className="text-sm text-muted-foreground">
                See refund, fee waiver, discount and receipt cancellation requests that need a decision.
              </p>
            </div>
            <Button asChild variant="outline">
              {/* Same reason as the panel above: the sentence beside it names
                  four queues. */}
              <Link href="/fees/approvals">
                <HandCoins className="size-4" aria-hidden />
                Work the approvals
              </Link>
            </Button>
          </div>
        </GlassPanel>
      )}

      <ArrangeableDashboard storageKey="fees" widgets={widgets} saved={layout} />
    </DashField>
  );
}
