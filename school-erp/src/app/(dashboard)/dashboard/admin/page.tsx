import {
  BadgeCheck,
  Banknote,
  BookOpenCheck,
  Building2,
  Bus,
  CalendarClock,
  CalendarDays,
  ClipboardList,
  GraduationCap,
  IndianRupee,
  Megaphone,
  Network,
  Package,
  Percent,
  Receipt,
  Send,
  Trophy,
  UserCheck,
  UserPlus,
  Users,
} from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { ActionList, type ActionRow } from '@/components/dashboard/action-list';
import { ActivityFeed } from '@/components/dashboard/activity-feed';
import { ArrangeableDashboard, type ArrangeableWidget } from '@/components/dashboard/arrangeable';
import { BarList } from '@/components/dashboard/bar-list';
import { Donut } from '@/components/dashboard/donut';
import { DualTrend } from '@/components/dashboard/dual-trend';
import { DashTabs } from '@/components/dashboard/dash-tabs';
import { ChartWell, DashBand, DashField, GlassPanel, StatRow } from '@/components/dashboard/glass';
import { Funnel } from '@/components/dashboard/funnel';
import { Gauge } from '@/components/dashboard/gauge';
import { HomeHero, type HeroChip } from '@/components/dashboard/home-hero';
import { InsightList } from '@/components/dashboard/insight-list';
import { Meter } from '@/components/dashboard/meter';
import { MetricTile } from '@/components/dashboard/metric-tile';
import { STATUS } from '@/components/dashboard/palette';
import { QuickActions, type QuickAction } from '@/components/dashboard/quick-actions';
import { RankSplit } from '@/components/dashboard/rank-split';
import { RecordList } from '@/components/dashboard/record-list';
import { ShareBar } from '@/components/dashboard/share-bar';
import { StackedBars } from '@/components/dashboard/stacked-bars';
import { StatusSplit } from '@/components/dashboard/status-split';
import { TrendArea } from '@/components/dashboard/trend-area';
import { compactMoney } from '@/components/dashboard/value-format';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  ADMISSION_OUTCOME_LABELS,
  ADMISSION_OUTCOMES,
  ADMISSION_STAGE_LABELS,
  ADMISSION_STAGES,
} from '@/features/admission/constants';
import { channelMeta } from '@/features/communication/channel-style';
import { loadRecentActivity } from '@/features/dashboard/activity';
import {
  TREND_WINDOWS,
  WINDOW_LABELS,
  compareAverages,
  comparePeriods,
  dominant,
  parseWindow,
  percent,
  points,
  rank,
  rankSectionsPresent,
  sortInsights,
  type Insight,
  type TrendWindow,
} from '@/features/dashboard/analysis';
import { staffTodayPresentDays, todayPresentDays } from '@/features/attendance/dashboard-credit';
import { loadHomeExtras } from '@/features/dashboard/home-data';
import { getFoldedSections } from '@/features/dashboard/folds';
import { getDashboardLayout } from '@/features/dashboard/layout';
import {
  closedMonths,
  loadSchoolOverview,
  markedTotal,
  presentRate,
} from '@/features/dashboard/overview-data';
import { getAcademicYear } from '@/lib/academic-year';
import { tileSpans } from '@/lib/dashboard-layout';
import { schoolHour } from '@/lib/school-time';
import { dashboardTabs } from '@/features/dashboard/views';
import { canEdit, canView, isAdminRole } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { formatCurrency, formatDate, formatNumber, titleCase } from '@/lib/format';
import { cn } from '@/lib/utils';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'School Overview' };

/**
 * Which window the money panels are cut to.
 *
 * Links rather than buttons, and the window lives in the URL rather than in
 * client state: the whole page is a server component, the figures are recut on
 * the server, and a reader who bookmarks their dashboard on six months gets six
 * months back. The cost is a navigation per click, which the route's own
 * loading bar already reports.
 *
 * `scroll={false}` because the tabs are two thirds of the way down the page and
 * a click that answers the question by jumping to the top has not answered it.
 */
function PeriodTabs({ current }: { current: TrendWindow }) {
  return (
    <div className="flex gap-0.5 rounded-full bg-muted p-0.5">
      {TREND_WINDOWS.map((window) => (
        <Link
          key={window}
          href={`/dashboard?period=${window}`}
          prefetch={false}
          scroll={false}
          aria-current={window === current ? 'true' : undefined}
          aria-label={WINDOW_LABELS[window]}
          className={cn(
            'rounded-full px-2.5 py-1 text-xs font-medium transition-colors',
            'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            window === current
              ? 'bg-card text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {window}M
        </Link>
      ))}
    </div>
  );
}

/**
 * The school, in one screen.
 *
 * ── What this page is arranged around ──────────────────────────────────────
 * Four questions, in the order a head actually asks them, and the page is
 * banded to match:
 *
 *   1. What is happening?      the KPI row
 *   2. What needs attention?   the action list, the findings, the shortcuts
 *   3. Is it improving?        the period-against-period chart
 *   4. Where is it worst?      the rankings
 *   5. Why?                    the arrangeable grid beneath all of it
 *
 * That ordering is the whole redesign. The figures were always here — nine
 * `MetricTile`s with deltas and sparklines, which are the fastest-reading marks
 * on the page — but they sat INSIDE the draggable grid, underneath three large
 * panels, so the five-second read was broken by sequence alone. The same three
 * panels also answered questions the grid answered again further down: the fee
 * trend was drawn twice, the register twice, the admission funnel twice. Bands
 * 1 to 4 are fixed and de-duplicated; the depth stays draggable.
 *
 * ── Every panel is gated on the caller's own grants ─────────────────────────
 * A class teacher who cannot open Fees does not see a fees figure they are then
 * refused — the tile is absent, which is a different and better thing than a
 * locked door — and the query behind it is never fired at all. The quick
 * actions go further and gate on EDIT, because offering "Collect fee" to
 * somebody who may only read the module is a button that exists to refuse them.
 *
 * ── And the arithmetic lives next door ──────────────────────────────────────
 * Comparisons, rankings and the sentences derived from them are in
 * `features/dashboard/analysis`, which queries nothing. Everything the findings
 * panel says is already on the screen somewhere; it just says it out loud.
 */
export default async function SchoolOverviewPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string | string[] }>;
}) {
  /*
   * `requirePage`, not `requireTenant` + a manual check.
   *
   * It does the same thing — redirects a reader without the dashboard grant to
   * `/dashboard`, which is their own board and explains itself — but it does it
   * where the SCANNER can see it. `generate-screen-manifest` decides which
   * grant gates a page by reading its guard call, and falls back to following
   * the page's imports one level deep when it finds none. Following them from
   * here lands in `features/dashboard/activity`, whose own comment happens to
   * quote a guard call for the audit grant — the scanner reads source text, not
   * syntax, so a sentence about a guard reads as one. This page was written
   * into the manifest as an audit screen because of it, and withholding the
   * audit trail from a role would have withheld the school overview with it.
   *
   * Which is also why this note does not quote the call it is describing.
   */
  const session = await requirePage('dashboard');
  const ctx = { role: session.role, permissions: session.permissions };
  const firstName = (session.profile.full_name ?? 'there').split(' ')[0];

  /*
   * Administrators only, and a redirect rather than a refusal.
   *
   * This board is the WHOLE school in one screen — every module's figures side
   * by side, whether or not the reader works in them. That is a leadership
   * view, and the per-page grants underneath it were never meant to add up to
   * one: a clerk with Fees and Admission would otherwise land on a school
   * overview two-thirds empty and reasonably conclude the page was broken.
   *
   * Sent to their own board rather than shown a locked door, because they have
   * one and it is better: `/dashboard` is built out of exactly the modules they
   * do work in. An error page here would be telling somebody they may not read
   * figures that are, panel for panel, already on the screen they came from.
   *
   * The dashboard grant itself is already settled by `requirePage` above.
   */
  if (!isAdminRole(session.role)) {
    redirect('/dashboard');
  }

  const year = await getAcademicYear();
  const activeSession = year.selected;
  const sessionId = activeSession?.id ?? null;
  const period = parseWindow((await searchParams).period);

  const supabase = await createClient();
  const recentQuery = supabase
    .from('admission_enquiries')
    .select('id, enquiry_no, student_name, class_applied, status, outcome, created_at')
    .order('created_at', { ascending: false })
    .limit(6);

  const showActivity = canView(ctx, 'audit_logs');

  const [overview, extras, recentResult, layout, folded, activity] = await Promise.all([
    loadSchoolOverview(ctx, sessionId, {
      schoolId: session.schoolId,
      profileId: session.userId,
      sessionId,
    }),
    // The module RPCs answer the figures; this answers the lists beside them —
    // the calendar, the notice board, the counter's last few receipts. Same
    // gating rule, same single wave.
    loadHomeExtras(ctx, sessionId),
    canView(ctx, 'admissions')
      ? sessionId
        ? recentQuery.eq('academic_session_id', sessionId)
        : recentQuery
      : Promise.resolve({ data: [] as never[] }),
    getDashboardLayout('overview'),
    getFoldedSections(),
    // Same shape as every other gated load on this page: no grant, no query.
    showActivity ? loadRecentActivity() : Promise.resolve([]),
  ]);

  const { stats, fees, attendance, admission, students, staff, exams, communication } = overview;
  const { events, notices, receipts, growth, fleet } = extras;
  const recent = recentResult.data ?? [];

  /* ---------------------------------------------------------------------- */
  /* What the figures mean                                                   */
  /* ---------------------------------------------------------------------- */

  const today = attendance?.today ?? stats?.attendance_today ?? {};
  const markedToday = markedTotal(today);
  // Half days count half (0630). `dashboard_stats` sends no such figure, so the
  // fallback register — only used when the attendance RPC is not loaded — is
  // counted whole, as it always was.
  const rate = presentRate(today, todayPresentDays(attendance, today));
  const roll = attendance?.roll ?? stats?.students ?? 0;

  const staffToday = attendance?.staff_today ?? {};
  const staffMarked = markedTotal(staffToday);

  const feeMonths = fees?.by_month ?? [];
  const lastClosedMonth = feeMonths.at(-2);

  // Demand is what the school has actually asked for — every challan it raised,
  // paid or not. Collection measured against anything else is a figure with no
  // denominator.
  const challans = fees?.challans ?? {};
  const demanded = (challans.issued?.amount ?? 0) + (challans.paid?.amount ?? 0);
  const settled = challans.paid?.amount ?? 0;
  const onDemand = challans.issued?.amount ?? 0;
  const collected = fees?.collected ?? 0;

  const enquiries = stats?.enquiries_total ?? admission?.total ?? 0;
  const byStage = admission?.by_stage ?? stats?.enquiries_by_stage ?? {};
  const seats = admission?.seats;

  const messageMonths = communication?.by_month ?? [];
  const usage = communication?.usage ?? {};
  const quota = communication?.quota ?? {};

  const rateTrend = attendance?.present_rate ?? [];

  const showFees = canView(ctx, 'fees') && fees !== null;
  const showAttendance = canView(ctx, 'attendance');
  const showAdmissions = canView(ctx, 'admissions');
  const showStudents = canView(ctx, 'students') && students !== null;
  const showComms = canView(ctx, 'communication') && communication !== null;
  const showStaff = canView(ctx, 'staff') && staff !== null;
  const showExams = canView(ctx, 'exams') && exams !== null;

  const staffTotal = staff?.total ?? stats?.staff ?? 0;
  const staffRegister = staff?.today ?? staffToday;
  const staffIn = staffRegister.present ?? 0;
  /*
   * The staffroom's rate counts days, not heads (0630): a half-day status, or a
   * shift rule's half day, is half. `staff_dashboard` sends counts only, so the
   * days come from the attendance RPC when it is loaded — the same table and
   * the same date — and fall back to the head count when it is not.
   */
  const staffInDays = staffTodayPresentDays(attendance, staffRegister);
  const staffReckonable = markedTotal(staffRegister) - (staffRegister.holiday ?? 0);

  const bySource = attendance?.today_by_source ?? {};
  const sourcedToday = markedTotal(bySource);
  const devices = attendance?.devices ?? {};

  const examStatuses = Object.entries(exams?.by_status ?? {}).filter(
    ([, count]) => (count ?? 0) > 0,
  );

  const composed = communication?.total ?? 0;
  const dispatched = communication?.sent ?? 0;
  const accepted = communication?.delivered ?? 0;
  const attempted = accepted + (communication?.failures ?? 0);

  /* ---------------------------------------------------------------------- */
  /* Period against period                                                   */
  /* ---------------------------------------------------------------------- */

  /**
   * The money, this window against the one before it.
   *
   * `by_month` is twelve ROLLING calendar months — not the academic year — so
   * the only honest comparison it can support is against its own earlier
   * months. Re-running the RPC for last year's session would return the same
   * twelve months filtered to a year whose receipts were raised before all of
   * them, which is a chart of zeros presented as a decline.
   */
  const feeCompare = comparePeriods(feeMonths, period);
  const settledShare = demanded > 0 ? (settled / demanded) * 100 : null;

  /**
   * The register, recent days against the days before them.
   *
   * A rate is already a percentage, so the two are compared in percentage
   * POINTS. The widest window the last thirty marked days can furnish twice
   * over wins; below three days each side there is nothing worth stating.
   */
  const rateWindow = [7, 5, 3].find((n) => rateTrend.length >= n * 2) ?? null;
  const rateCompare = rateWindow ? compareAverages(rateTrend, rateWindow) : null;

  /* ---------------------------------------------------------------------- */
  /* Where it is best and worst                                              */
  /* ---------------------------------------------------------------------- */

  const sectionRanking = showAttendance
    ? rankSectionsPresent(attendance?.today_by_section ?? [], rate)
    : null;

  const examRanking = showExams
    ? rank(
        'Average mark',
        (exams?.average_by_class ?? []).map((row) => ({
          label: row.name,
          value: row.value,
          hint: row.hint,
          href: '/exams/reports',
        })),
        { average: exams?.average_percent ?? null },
      )
    : null;

  /**
   * Collection by class, with NO average line and neutral labels.
   *
   * Classes differ in size and in what they are charged, so the class that
   * collected most is not thereby the class doing best — it may simply be the
   * biggest. Ranked as a fact ("collecting most") rather than a verdict, this
   * is still the fastest way to find the class the money is not coming from.
   */
  const feeClassRanking = showFees
    ? rank(
        'Collected this year',
        (fees?.by_class ?? [])
          .filter((row) => row.value > 0)
          .map((row) => ({
            label: row.name,
            value: row.value,
            hint: row.hint,
            href: '/fees/reports/class-wise',
          })),
      )
    : null;

  const worstSection = sectionRanking?.bottom[0] ?? null;

  /* ---------------------------------------------------------------------- */
  /* What the figures say                                                    */
  /* ---------------------------------------------------------------------- */

  const modeMix = showFees ? dominant(fees?.by_mode ?? []) : null;
  const smsBurn = quota.sms ? ((usage.sms ?? 0) / quota.sms) * 100 : null;

  /**
   * The findings panel.
   *
   * Every sentence is arithmetic on figures already drawn somewhere on this
   * page, and every one of them names its own numbers — a finding that says
   * "attendance has improved" and makes the reader go and find by how much has
   * saved them nothing. `sortInsights` puts the worst first and keeps six,
   * because a list of fifteen observations is a report and nobody reads a
   * report off a landing page.
   */
  const insights = sortInsights([
    showFees &&
      feeCompare.change !== null && {
        id: 'fee-period',
        tone: feeCompare.change >= 0 ? 'good' : 'warning',
        text: `Collection over the last ${period} closed months is ${formatCurrency(feeCompare.currentTotal)} — ${percent(feeCompare.change)} ${feeCompare.change >= 0 ? 'above' : 'below'} the ${period} months before it.`,
        href: '/fees/reports/summary',
      },
    showFees &&
      settledShare !== null && {
        id: 'demand',
        // A low settled share is only distress when the money is genuinely
        // missing. A counter that takes cash against the fee structure rather
        // than against a printed challan settles almost nothing and collects
        // everything, and calling that critical would put a red siren at the
        // top of the panel on a school having a good year.
        tone:
          settledShare >= 90
            ? 'good'
            : collected >= demanded
              ? 'neutral'
              : settledShare >= 70
                ? 'warning'
                : 'critical',
        text:
          collected >= demanded
            ? `${formatCurrency(onDemand)} of the ${formatCurrency(demanded)} challaned is still on demand — the rest of this year's ${formatCurrency(collected)} came in without a challan behind it.`
            : `${percent(settledShare, 0)} of the ${formatCurrency(demanded)} the school has challaned is settled; ${formatCurrency(onDemand)} is still on demand.`,
        href: '/fees/dues',
      },
    showFees &&
      modeMix !== null &&
      modeMix.share >= 50 && {
        id: 'mode-mix',
        tone: 'neutral',
        text: `${percent(modeMix.share, 0)} of everything collected came in by ${titleCase(modeMix.name).toLowerCase()}.`,
        href: '/fees/collection',
      },
    showAttendance &&
      rateCompare !== null && {
        id: 'rate-move',
        tone:
          rateCompare.pointsChange >= 0.5
            ? 'good'
            : rateCompare.pointsChange <= -2
              ? 'warning'
              : 'neutral',
        text: `Attendance averaged ${rateCompare.current.toFixed(1)}% over the last ${rateWindow} marked days — ${points(rateCompare.pointsChange)} ${rateCompare.pointsChange >= 0 ? 'up on' : 'down on'} the ${rateWindow} before.`,
        href: '/attendance/reports/monthly-trend',
      },
    showAttendance &&
      rate !== null &&
      worstSection !== null &&
      worstSection.value < rate - 2 && {
        id: 'worst-section',
        tone: worstSection.value < rate - 8 ? 'critical' : 'warning',
        text: `${worstSection.label} is at ${worstSection.value.toFixed(1)}% today, ${points(rate - worstSection.value)} under the school's ${rate.toFixed(1)}%.`,
        href: '/attendance/reports/absentees',
      },
    showAttendance &&
      roll > 0 &&
      markedToday < roll && {
        id: 'register-gap',
        tone: markedToday === 0 ? 'warning' : 'neutral',
        text:
          markedToday === 0
            ? `No register has been filled in yet today — all ${formatNumber(roll)} children are unmarked.`
            : `${formatNumber(roll - markedToday)} of ${formatNumber(roll)} children are still unmarked today.`,
        href: '/attendance',
      },
    showAttendance &&
      sourcedToday > 0 &&
      (devices.total ?? 0) > 0 && {
        id: 'device-share',
        tone: 'neutral',
        text: `${percent(((bySource.device ?? 0) / sourcedToday) * 100, 0)} of today's register was read off a device rather than marked by hand.`,
        href: '/attendance/devices',
      },
    showAdmissions &&
      enquiries > 0 && {
        id: 'conversion',
        tone: 'neutral',
        text: `${percent(((admission?.converted ?? 0) / enquiries) * 100, 0)} of ${formatNumber(enquiries)} enquiries have converted to an admission.`,
        href: '/admission/dashboard',
      },
    showAdmissions &&
      seats !== undefined &&
      seats.capacity > 0 &&
      seats.in_pipeline > seats.available && {
        id: 'seat-pressure',
        tone: 'warning',
        text: `The admission pipeline holds ${formatNumber(seats.in_pipeline)} enquiries against ${formatNumber(seats.available)} seats still available.`,
        href: '/admission/dashboard',
      },
    showExams &&
      examRanking !== null &&
      examRanking.top.length > 0 &&
      examRanking.bottom.length > 0 && {
        id: 'exam-spread',
        tone: examRanking.top[0].value - examRanking.bottom[0].value > 20 ? 'warning' : 'neutral',
        text: `${examRanking.top[0].label} averages ${examRanking.top[0].value.toFixed(1)}% against ${examRanking.bottom[0].label} at ${examRanking.bottom[0].value.toFixed(1)}% — a ${points(examRanking.top[0].value - examRanking.bottom[0].value)} spread across classes.`,
        href: '/exams/dashboard',
      },
    showComms &&
      attempted > 0 && {
        id: 'delivery',
        tone: accepted / attempted >= 0.95 ? 'good' : accepted / attempted >= 0.8 ? 'warning' : 'critical',
        text: `${percent((accepted / attempted) * 100, 0)} of ${formatNumber(attempted)} attempted deliveries were accepted by a gateway.`,
        href: '/communication/dashboard',
      },
    showComms &&
      smsBurn !== null &&
      smsBurn >= 75 && {
        id: 'sms-quota',
        tone: smsBurn >= 90 ? 'critical' : 'warning',
        text: `${percent(smsBurn, 0)} of this month's SMS allowance is gone — ${formatNumber(usage.sms ?? 0)} of ${formatNumber(quota.sms ?? 0)}.`,
        href: '/communication/dashboard',
      },
  ] as (Insight | false | undefined)[]);

  /* ---------------------------------------------------------------------- */
  /* What is waiting for somebody                                            */
  /* ---------------------------------------------------------------------- */

  /**
   * The page's one to-do list, assembled from what the panels already loaded.
   *
   * Every module dashboard knows its own backlog and none of them knows anybody
   * else's, so the thing a head actually wants — "what is going wrong across
   * the school this morning" — was the one question this page could answer and
   * did not. It costs no query.
   *
   * `late` is not a severity dial, it is a fact about the row: a follow-up past
   * its date and a delivery a gateway refused have both already failed, while a
   * child with no fee category is merely waiting for somebody.
   */
  const attention: ActionRow[] = (
    [
      showAdmissions && {
        label: 'Follow-ups already overdue',
        hint: 'Past the date someone promised to call',
        value: admission?.followups_overdue ?? 0,
        href: '/admission',
        late: true,
        action: 'Chase',
      },
      showComms && {
        label: 'Deliveries refused by a gateway',
        hint: 'Sent, and the provider would not take them',
        value: communication?.failures ?? 0,
        href: '/communication/dashboard',
        late: true,
        action: 'Inspect',
      },
      showAttendance &&
        (devices.total ?? 0) > 0 && {
          label: 'Readers not answering',
          hint: 'Enrolled, and the gate cannot reach them',
          value: Math.max(0, (devices.total ?? 0) - (devices.online ?? 0)),
          href: '/attendance/devices',
          late: true,
          action: 'Check',
        },
      showAttendance &&
        roll > 0 && {
          label: 'Children not marked today',
          hint: 'Enrolled, but missing from this morning’s register',
          value: Math.max(0, roll - markedToday),
          href: '/attendance',
          late: false,
          action: 'Mark',
        },
      showStudents &&
        canView(ctx, 'fees') && {
          label: 'Children who cannot be billed',
          hint: 'No fee category, so no challan can be raised',
          value: students?.unallocated_fee_category ?? 0,
          href: '/fees/categories/assign',
          late: false,
          action: 'Assign',
        },
      showStudents && {
        label: 'Children off every register',
        hint: 'No class allocated',
        value: students?.no_class ?? 0,
        href: '/students',
        late: false,
        action: 'Allocate',
      },
      showStudents && {
        label: 'Exits approved, nothing issued',
        hint: 'Waiting on a leaving certificate',
        value: students?.exits?.approved ?? 0,
        href: '/students/exits',
        late: false,
        action: 'Issue',
      },
      showFees && {
        label: 'Refunds awaiting a signature',
        hint: 'Approved money that has not gone back',
        value: fees?.refunds?.pending?.n ?? 0,
        href: '/fees/approvals',
        late: false,
        action: 'Approve',
      },
      showFees && {
        label: 'Challans issued and unpaid',
        hint: `${formatCurrency(onDemand)} still on demand`,
        value: challans.issued?.n ?? 0,
        href: '/fees/dues',
        late: false,
        action: 'Collect',
      },
      showStaff && {
        label: 'Staff who cannot sign in',
        hint: 'Enrolled with no account',
        value: Math.max(0, staffTotal - (staff?.with_login ?? 0)),
        href: '/staff',
        late: false,
        action: 'Invite',
      },
      showComms && {
        label: 'Notices still in draft',
        hint: 'Composed and never sent',
        value: communication?.draft ?? 0,
        href: '/communication',
        late: false,
        action: 'Send',
      },
    ] as const
  )
    .filter((row): row is Exclude<typeof row, false> => row !== false)
    .filter((row) => row.value > 0)
    // Late first, then the biggest backlog within each half. Sorting the whole
    // list by value would bury one overdue follow-up under nine hundred drafts.
    .sort((a, b) => Number(b.late) - Number(a.late) || b.value - a.value);

  const overdue = attention.filter((row) => row.late).length;

  /* ---------------------------------------------------------------------- */
  /* What somebody opens this page to start                                  */
  /* ---------------------------------------------------------------------- */

  const quickActions: QuickAction[] = (
    [
      canEdit(ctx, 'fees') && {
        label: 'Collect fee',
        href: '/fees/collect',
        icon: IndianRupee,
        tone: 'var(--success)',
      },
      canEdit(ctx, 'admissions') && {
        label: 'New enquiry',
        href: '/admission/new',
        icon: BookOpenCheck,
        tone: 'var(--info)',
      },
      canEdit(ctx, 'attendance') && {
        label: 'Mark register',
        href: '/attendance',
        icon: ClipboardList,
        tone: 'var(--primary)',
      },
      canEdit(ctx, 'students') && {
        label: 'Add student',
        href: '/students/new',
        icon: UserPlus,
        tone: 'var(--primary)',
      },
      canEdit(ctx, 'communication') && {
        label: 'Send notice',
        href: '/communication/compose',
        icon: Send,
        tone: 'var(--destructive)',
      },
      canEdit(ctx, 'staff') && {
        label: 'Add staff',
        href: '/staff/new',
        icon: BadgeCheck,
        tone: 'var(--warning)',
      },
    ] as const
  )
    .filter((action): action is Exclude<typeof action, false> => action !== false)
    // Six is the point at which a shortcut grid stops being a shortcut and
    // starts being a second navigation menu with worse labels.
    .slice(0, 6);

  /**
   * What a panel shows when its answer is "none yet", framed rather than bare.
   *
   * `h-full` because these panels are stretched: the grid sizes a row by its
   * tallest card, so a "nothing yet" block pinned to the top of a panel beside
   * a full-height chart reads as a rendering fault.
   */
  const nothing = (title: string, description: string, icon = Users) => (
    <EmptyState icon={icon} title={title} description={description} className="h-full py-8" />
  );

  /* ---------------------------------------------------------------------- */
  /* What the common dashboard needs that nothing above computed             */
  /* ---------------------------------------------------------------------- */

  /**
   * The greeting, on the school's clock rather than the server's.
   *
   * A dashboard rendered in a UTC region greets an Indian school with "Good
   * evening" at half past ten in the morning. `SCHOOL_OFFSET_MS` is the same
   * offset every date on this page is bucketed by, so the greeting and the
   * figures agree about what day it is.
   */
  const hour = schoolHour();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  const heroChips: HeroChip[] = [
    {
      icon: CalendarDays,
      label: 'Academic year',
      value: activeSession?.name ?? 'Not set up',
    },
    { icon: Users, label: 'On the roll', value: formatNumber(stats?.students ?? 0) },
    { icon: Network, label: 'Classes', value: formatNumber(stats?.classes ?? 0) },
  ];

  /**
   * The collection ring's slices.
   *
   * Zero-value classes are dropped and the list is capped: a ring cannot draw a
   * nought, and a legend listing eleven classes at nothing pushes the four that
   * actually paid off the bottom of the panel. Past about eight arcs a donut
   * stops being readable at all, which is what the cap is protecting.
   */
  const feeByClass = (fees?.by_class ?? []).filter((row) => row.value > 0).slice(0, 8);

  /**
   * The growth strip, and why each figure names its own period.
   *
   * Two of these are academic-year totals and two are this calendar month. A
   * strip that put them side by side unlabelled would invite the reader to
   * subtract one from another, so each states the window it covers underneath
   * its own name rather than in a footnote nobody reads.
   */
  const growthFields = (
    [
      showAdmissions && {
        label: 'Admissions confirmed',
        period: activeSession?.name ?? 'This year',
        value: stats?.admissions_confirmed ?? admission?.converted ?? 0,
      },
      showStudents && {
        label: 'New enrolments',
        period: students?.admissions_by_month?.at(-1)?.label ?? 'This month',
        value: students?.admissions_by_month?.at(-1)?.value ?? 0,
      },
      growth !== null && { label: 'Transfer certificates', period: 'This month', value: growth.tc },
      growth !== null && {
        label: 'Other certificates',
        period: 'This month',
        value: growth.certificates,
      },
    ] as const
  ).filter((field): field is Exclude<typeof field, false> => field !== false);

  /* ---------------------------------------------------------------------- */
  /* Level 5 — the depth, which the reader arranges                          */
  /* ---------------------------------------------------------------------- */

  /**
   * Everything below the fixed bands.
   *
   * The KPI tiles, the action list, the collection trend and the demand meter
   * used to live in here and no longer do — each of them is now answered once,
   * above, in a place it cannot be dragged away from. What is left is the
   * "why?" layer: the breakdowns a reader goes looking for after the bands have
   * told them where to look.
   */
  const depthWidgets: ArrangeableWidget[] = [
    ...(showAttendance
      ? [
          {
            id: 'register',
            title: "Today's register",
            span: 4 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Today's register"
                description={
                  markedToday === 0
                    ? 'Nothing marked yet today.'
                    : `${formatNumber(markedToday)} children marked.`
                }
                tone="success"
                more={{ href: '/attendance/dashboard', label: 'Open the attendance dashboard' }}
              >
                <div className="space-y-4">
                  <StatusSplit counts={today} />
                  {roll > 0 && (
                    <Meter
                      label="Register filled in"
                      ratio={markedToday / roll}
                      caption={`${formatNumber(markedToday)} of ${formatNumber(roll)} children on the roll`}
                    />
                  )}
                  <Button asChild variant="outline" size="sm" className="w-full">
                    <Link href="/attendance" prefetch={false}>
                      <ClipboardList className="size-4" aria-hidden />
                      Mark attendance
                    </Link>
                  </Button>
                </div>
              </GlassPanel>
            ),
          },
          {
            id: 'rate-trend',
            title: 'Present rate across the term',
            span: 8 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Present rate across the term"
                description="See the last 30 days with attendance records. Late counts as present. Holidays are left out."
                tone="primary"
                more={{
                  href: '/attendance/reports/monthly-trend',
                  label: 'Monthly trend report',
                }}
              >
                {rateTrend.length > 1 ? (
                  <ChartWell>
                    <TrendArea data={rateTrend} format="percent1" measure="Present rate" />
                  </ChartWell>
                ) : (
                  nothing(
                    'Not enough marked days yet',
                    'The line appears once attendance has been taken on more than one day.',
                    ClipboardList,
                  )
                )}
              </GlassPanel>
            ),
          },
          {
            id: 'sections',
            title: 'Absences by section',
            span: 6 as const,
            defaultHidden: true,
            node: (
              <GlassPanel
                className="h-full"
                title="Absences by section"
                description="Today's register, class by class."
                tone="warning"
                more={{ href: '/attendance/reports/absentees', label: 'Absentee report' }}
              >
                {(attendance?.today_by_section ?? []).some((row) => row.absent > 0) ? (
                  <BarList
                    data={(attendance?.today_by_section ?? [])
                      .filter((row) => row.absent > 0)
                      .map((row) => ({
                        label: row.name,
                        value: row.absent,
                        hint: `of ${formatNumber(row.value)} marked`,
                      }))}
                    format={formatNumber}
                    measure="Children absent today"
                  />
                ) : (
                  nothing(
                    markedToday === 0 ? 'Nothing marked yet' : 'Nobody absent',
                    markedToday === 0
                      ? 'Sections appear here as their registers are filled in.'
                      : 'Every child marked today is in school.',
                    ClipboardList,
                  )
                )}
              </GlassPanel>
            ),
          },
        ]
      : []),
    ...(showAdmissions
      ? [
          {
            id: 'pipeline',
            title: 'Admission pipeline',
            span: 8 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Admission pipeline"
                description="The stage every enquiry is at, as a share of all enquiries received."
                tone="info"
                more={{ href: '/admission/dashboard', label: 'Open the admission dashboard' }}
              >
                {enquiries > 0 ? (
                  <div className="space-y-4">
                    <Funnel
                      stages={ADMISSION_STAGES.map((stage) => ({
                        label: ADMISSION_STAGE_LABELS[stage],
                        value: byStage[stage] ?? 0,
                        href: '/admission',
                      }))}
                      format={formatNumber}
                      baseline={enquiries}
                    />
                    {seats && seats.capacity > 0 && (
                      <div className="border-t border-border/50 pt-4">
                        <Meter
                          label="Seats taken"
                          ratio={seats.enrolled / seats.capacity}
                          invert
                          caption={`${formatNumber(seats.enrolled)} of ${formatNumber(seats.capacity)} published seats · ${formatNumber(seats.in_pipeline)} more in the pipeline`}
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  nothing('No enquiries yet', 'New admission enquiries will appear here.', BookOpenCheck)
                )}
              </GlassPanel>
            ),
          },
          {
            id: 'latest',
            title: 'Latest enquiries',
            span: 4 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Latest enquiries"
                description="Newest first."
                tone="primary"
                more={{ href: '/admission', label: 'Open the enquiry register' }}
              >
                {recent.length === 0 ? (
                  nothing(
                    'Nothing enquired yet',
                    'Enquiries appear here as the front desk records them.',
                    UserPlus,
                  )
                ) : (
                  <RecordList
                    items={recent.map((enquiry) => ({
                      id: enquiry.id,
                      title: enquiry.student_name,
                      meta: [enquiry.enquiry_no, enquiry.class_applied, formatDate(enquiry.created_at)]
                        .filter(Boolean)
                        .join(' · '),
                      href: `/admission/${enquiry.id}`,
                      trailing: (
                        <Badge variant="secondary">
                          {enquiry.outcome === 'confirmed'
                            ? 'Confirmed'
                            : ADMISSION_STAGE_LABELS[enquiry.status]}
                        </Badge>
                      ),
                    }))}
                  />
                )}
              </GlassPanel>
            ),
          },
        ]
      : []),
    ...(showStudents
      ? [
          {
            id: 'strength',
            title: 'Class strength',
            span: 6 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Class strength"
                description="Enrolled children, class by class."
                tone="primary"
                more={{ href: '/students/dashboard', label: 'Open the student dashboard' }}
              >
                {(students?.by_class ?? []).length > 0 ? (
                  <BarList
                    data={(students?.by_class ?? []).map((row) => ({
                      label: row.name,
                      value: row.value,
                      hint: row.hint,
                    }))}
                    format={formatNumber}
                    measure="Children by class"
                  />
                ) : (
                  nothing(
                    'No classes to break down',
                    'Set classes up and allocate children to them, and the split appears here.',
                  )
                )}
              </GlassPanel>
            ),
          },
          {
            id: 'roll-gaps',
            title: 'Gaps in the roll',
            span: 3 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Gaps in the roll"
                description="Records that will misbehave somewhere else until they are filled."
                tone="warning"
                more={{ href: '/students', label: 'Open the student register' }}
              >
                {/* Ranked, because the panel exists to be acted on and four
                    right-aligned figures leave the ranking to the reader. Same
                    unit throughout — children with a field left empty — so one
                    baseline is honest. */}
                <BarList
                  data={[
                    {
                      label: 'No class allocated',
                      hint: 'off every register',
                      value: students?.no_class ?? 0,
                      href: '/students',
                    },
                    {
                      label: 'No fee category',
                      hint: 'nothing can be billed',
                      value: students?.unallocated_fee_category ?? 0,
                      href: canView(ctx, 'fees') ? '/fees/categories/assign' : undefined,
                    },
                    { label: 'No roll number', value: students?.no_roll_no ?? 0, href: '/students' },
                    {
                      label: 'Without a portal login',
                      value: Math.max(0, (students?.total ?? 0) - (students?.with_login ?? 0)),
                      href: '/students',
                    },
                  ].sort((a, b) => b.value - a.value)}
                  format={formatNumber}
                  measure="Children with a field left empty"
                  slot={STATUS.warning}
                />
              </GlassPanel>
            ),
          },
        ]
      : []),
    ...(showFees
      ? [
          {
            id: 'modes',
            title: 'How families pay',
            span: 3 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="How families pay"
                description="Every receipt this year, by payment mode."
                tone="success"
                more={{ href: '/fees/collection', label: 'All receipts' }}
              >
                {(fees?.by_mode ?? []).length > 0 ? (
                  <ShareBar
                    data={(fees?.by_mode ?? []).map((row) => ({
                      name: titleCase(row.name),
                      value: row.value,
                    }))}
                    format="currency"
                    measure="collected"
                  />
                ) : (
                  nothing('Nothing taken yet', 'The split appears with the first receipt.', Banknote)
                )}
              </GlassPanel>
            ),
          },
          {
            id: 'fees-class',
            title: 'Collection by class',
            span: 6 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Collection by class"
                description="Every receipt this year, against the class the child was in when it was raised."
                tone="success"
                more={{ href: '/fees/reports/class-wise', label: 'Class-wise report' }}
              >
                {(fees?.by_class ?? []).some((row) => row.value > 0) ? (
                  <BarList
                    data={(fees?.by_class ?? [])
                      .filter((row) => row.value > 0)
                      .map((row) => ({ label: row.name, value: row.value, hint: row.hint }))}
                    format={formatCurrency}
                    measure="Collected by class"
                  />
                ) : (
                  nothing(
                    'Nothing collected yet',
                    'The split appears with the first receipt.',
                    IndianRupee,
                  )
                )}
              </GlassPanel>
            ),
          },
        ]
      : []),
    ...(showComms
      ? [
          {
            id: 'comms-volume',
            title: 'Messages month by month',
            span: 8 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Messages month by month"
                description="Composed each month, split by the year's own channel mix."
                tone="destructive"
                more={{ href: '/communication/dashboard', label: 'Communication dashboard' }}
              >
                {/* The RPC gives a monthly total and a channel split, not a
                    split per month. Rather than invent one, each month's total
                    is apportioned by the year's own channel mix — and the
                    description says so, because a modelled split presented as a
                    measured one is the kind of chart that gets somebody fired. */}
                {(() => {
                  const recentMonths = messageMonths.slice(-6);
                  const byChannel = communication?.by_channel ?? [];
                  const channelTotal = byChannel.reduce((sum, row) => sum + row.value, 0);
                  if (recentMonths.length === 0 || channelTotal === 0) {
                    return nothing(
                      'Nothing sent yet',
                      'Compose a notice and the months fill in.',
                      Megaphone,
                    );
                  }
                  return (
                    <ChartWell>
                      <StackedBars
                        groups={recentMonths.map((month) => ({
                          label: month.label,
                          segments: byChannel.map((row) => ({
                            name: titleCase(row.name),
                            value: (month.value * row.value) / channelTotal,
                          })),
                        }))}
                        series={byChannel.map((row) => titleCase(row.name))}
                        format={(value) => formatNumber(Math.round(value))}
                        measure="Messages"
                        height={180}
                      />
                    </ChartWell>
                  );
                })()}
              </GlassPanel>
            ),
          },
          {
            id: 'broadcast',
            title: 'What the school has sent',
            span: 4 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="What the school has sent"
                description="By channel, with this month's allowance shown below it."
                tone="destructive"
                more={{ href: '/communication/dashboard', label: 'Open the communication dashboard' }}
              >
                <div className="space-y-4">
                  {(communication?.by_channel ?? []).length > 0 ? (
                    <ShareBar
                      data={(communication?.by_channel ?? []).map((row) => ({
                        name: titleCase(row.name),
                        value: row.value,
                      }))}
                      format="number"
                      measure="messages"
                    />
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      Nothing sent on any channel yet.
                    </p>
                  )}
                  {(quota.sms || quota.email) && (
                    <div className="space-y-3 border-t border-border/50 pt-3">
                      {quota.sms ? (
                        <Meter
                          label="SMS allowance"
                          ratio={(usage.sms ?? 0) / quota.sms}
                          invert
                          caption={`${formatNumber(usage.sms ?? 0)} of ${formatNumber(quota.sms)} used this month`}
                        />
                      ) : null}
                      {quota.email ? (
                        <Meter
                          label="Email allowance"
                          ratio={(usage.email ?? 0) / quota.email}
                          invert
                          caption={`${formatNumber(usage.email ?? 0)} of ${formatNumber(quota.email)} used this month`}
                        />
                      ) : null}
                    </div>
                  )}
                </div>
              </GlassPanel>
            ),
          },
        ]
      : []),
    ...(showAttendance && sourcedToday > 0
      ? [
          {
            id: 'marking',
            title: 'How the register was taken',
            span: 4 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="How the register was taken"
                description="Staff can mark attendance in class. A device at the gate can record it too."
                tone="info"
                more={{ href: '/attendance/devices', label: 'Device register' }}
              >
                <div className="space-y-4">
                  <Donut
                    size={132}
                    segments={[
                      { label: 'Read by a device', value: bySource.device ?? 0 },
                      { label: 'Marked by hand', value: bySource.manual ?? 0 },
                    ]}
                    centre={`${Math.round(((bySource.device ?? 0) / sourcedToday) * 100)}%`}
                    caption="Automatic"
                    format={formatNumber}
                  />
                  {(devices.total ?? 0) > 0 && (
                    <div className="space-y-3 border-t border-border/50 pt-3">
                      {/* Two different failures, so two meters rather than one
                          "healthy" figure that hides which one it is: a reader
                          switched off is a decision, a reader that has stopped
                          answering is a fault. */}
                      <Meter
                        label="Devices answering"
                        ratio={(devices.online ?? 0) / (devices.total ?? 1)}
                        caption={`${formatNumber(devices.online ?? 0)} of ${formatNumber(devices.total ?? 0)} readers online`}
                      />
                      <Meter
                        label="Devices switched on"
                        ratio={(devices.enabled ?? 0) / (devices.total ?? 1)}
                        caption={`${formatNumber(attendance?.punches_today ?? 0)} punches recorded today`}
                      />
                    </div>
                  )}
                </div>
              </GlassPanel>
            ),
          },
        ]
      : []),
    ...(showStudents
      ? [
          {
            id: 'composition',
            title: 'Who is on the roll',
            span: 3 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Who is on the roll"
                description="Every active child, by the gender on their record."
                tone="primary"
                more={{ href: '/students', label: 'Open the student register' }}
              >
                {(students?.by_gender ?? []).some((row) => row.value > 0) ? (
                  <Donut
                    size={136}
                    segments={(students?.by_gender ?? [])
                      .filter((row) => row.value > 0)
                      .map((row) => ({ label: titleCase(row.name), value: row.value }))}
                    centre={formatNumber(students?.total ?? 0)}
                    caption="On the roll"
                    format={formatNumber}
                  />
                ) : (
                  nothing(
                    'No gender recorded',
                    'The ring fills in as children are admitted with their details.',
                  )
                )}
              </GlassPanel>
            ),
          },
          {
            id: 'roll-movement',
            title: 'Roll movement',
            span: 6 as const,
            defaultHidden: true,
            node: (
              <GlassPanel
                className="h-full"
                title="Roll movement"
                description="Children admitted month by month, with the pending withdrawals shown below."
                tone="primary"
                more={{ href: '/students/dashboard', label: 'Open the student dashboard' }}
              >
                {(students?.admissions_by_month ?? []).some((point) => point.value > 0) ? (
                  <div className="space-y-4">
                    <ChartWell label="Children admitted per month">
                      <TrendArea
                        data={students?.admissions_by_month ?? []}
                        format="number"
                        measure="Admitted"
                        height={140}
                      />
                    </ChartWell>
                    <div className="border-t border-border/50 pt-3">
                      {/* Exits are a queue, not a total: every one of these is a
                          child whose leaving certificate is somewhere in the
                          process, and the panel exists to say where. */}
                      <BarList
                        data={[
                          { label: 'Exit requested', value: students?.exits?.requested ?? 0 },
                          { label: 'Approved, not issued', value: students?.exits?.approved ?? 0 },
                          { label: 'Certificate issued', value: students?.exits?.issued ?? 0 },
                          { label: 'Refused', value: students?.exits?.rejected ?? 0 },
                        ].filter((row) => row.value > 0)}
                        format={formatNumber}
                        measure="Exits by where they have got to"
                        slot={STATUS.warning}
                      />
                    </div>
                  </div>
                ) : (
                  nothing(
                    'Nothing admitted yet',
                    'The line appears as children join the roll.',
                    CalendarDays,
                  )
                )}
              </GlassPanel>
            ),
          },
        ]
      : []),
    ...(showAdmissions && enquiries > 0
      ? [
          {
            id: 'enquiry-source',
            title: 'Where enquiries come from',
            span: 4 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Where enquiries come from"
                description="The channel each enquiry arrived by, and how much of the season came in unattended."
                tone="info"
                more={{ href: '/admission/reports', label: 'Admission reports' }}
              >
                <div className="space-y-4">
                  {(admission?.by_source ?? []).length > 0 ? (
                    <ShareBar
                      data={(admission?.by_source ?? []).map((row) => ({
                        name: titleCase(row.name),
                        value: row.value,
                      }))}
                      format="number"
                      measure="enquiries"
                    />
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      No source has been recorded against an enquiry yet.
                    </p>
                  )}
                  <div className="border-t border-border/50 pt-3">
                    <Meter
                      label="Filled in by the family online"
                      ratio={(admission?.online ?? 0) / enquiries}
                      caption={`${formatNumber(admission?.online ?? 0)} of ${formatNumber(enquiries)} arrived without the front desk keying them`}
                    />
                  </div>
                </div>
              </GlassPanel>
            ),
          },
          {
            id: 'enquiry-outcome',
            title: 'What was decided',
            span: 3 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="What was decided"
                description="Enquiries the school has ruled on, however they got there."
                tone="info"
                more={{ href: '/admission', label: 'Open the enquiry register' }}
              >
                {ADMISSION_OUTCOMES.some((outcome) => (admission?.by_outcome?.[outcome] ?? 0) > 0) ? (
                  <Donut
                    size={136}
                    segments={ADMISSION_OUTCOMES.filter(
                      (outcome) => (admission?.by_outcome?.[outcome] ?? 0) > 0,
                    ).map((outcome) => ({
                      label: ADMISSION_OUTCOME_LABELS[outcome],
                      value: admission?.by_outcome?.[outcome] ?? 0,
                    }))}
                    centre={formatNumber(admission?.by_outcome?.confirmed ?? 0)}
                    caption="Confirmed"
                    format={formatNumber}
                  />
                ) : (
                  nothing(
                    'Nothing decided yet',
                    'Shortlist, waitlist or confirm an enquiry and the ring fills in.',
                    BookOpenCheck,
                  )
                )}
              </GlassPanel>
            ),
          },
        ]
      : []),
    ...(showStaff
      ? [
          {
            id: 'staff-body',
            title: 'The staff body',
            span: 6 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="The staff body"
                description="Every member of staff, grouped by the department they report to."
                tone="warning"
                more={{ href: '/staff/dashboard', label: 'Open the staff dashboard' }}
              >
                {(staff?.by_department ?? []).length > 0 ? (
                  <div className="space-y-4">
                    <BarList
                      data={(staff?.by_department ?? []).map((row) => ({
                        label: row.name,
                        value: row.value,
                        hint: row.hint,
                        href: '/staff',
                      }))}
                      format={formatNumber}
                      measure="Staff by department"
                    />
                    <div className="space-y-3 border-t border-border/50 pt-3">
                      <Meter
                        label="Able to sign in"
                        ratio={staffTotal > 0 ? (staff?.with_login ?? 0) / staffTotal : 0}
                        caption={`${formatNumber(staff?.with_login ?? 0)} of ${formatNumber(staffTotal)} have an account`}
                      />
                      {/* Two different notions of "has a department", and they
                          disagree on purpose. The bars above fall back to the
                          name typed on the staff record, so they account for
                          everybody; `no_department` counts the ones with no
                          link to a `departments` row. So this is not "missing
                          from the chart above" — it is a record that will not
                          follow a department when one is renamed or merged. */}
                      <Meter
                        label="Not linked to a department record"
                        ratio={staffTotal > 0 ? (staff?.no_department ?? 0) / staffTotal : 0}
                        invert
                        caption={
                          (staff?.no_department ?? 0) > 0
                            ? `${formatNumber(staff!.no_department)} have a department typed in rather than chosen from the list`
                            : 'Every record points at a real department'
                        }
                      />
                    </div>
                  </div>
                ) : (
                  nothing(
                    'No departments to break down',
                    'Set departments up and file staff under them, and the split appears here.',
                    Building2,
                  )
                )}
              </GlassPanel>
            ),
          },
          {
            id: 'staff-register',
            title: 'Staff in today',
            span: 3 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Staff in today"
                description="This morning's staff register."
                tone="warning"
                more={{ href: '/attendance/staff', label: 'Staff attendance' }}
              >
                {markedTotal(staffRegister) > 0 ? (
                  <Donut
                    size={136}
                    segments={[
                      { label: 'In today', value: staffIn },
                      { label: 'Absent', value: staffRegister.absent ?? 0 },
                      { label: 'On leave', value: staffRegister.leave ?? 0 },
                    ]}
                    centre={
                      staffReckonable > 0 ? `${Math.round((staffInDays / staffReckonable) * 100)}%` : '—'
                    }
                    caption="In today"
                    format={formatNumber}
                  />
                ) : (
                  nothing(
                    'Staff register not taken',
                    'The ring fills in once somebody is marked.',
                    UserCheck,
                  )
                )}
              </GlassPanel>
            ),
          },
          {
            id: 'staff-roles',
            title: 'What the staff do',
            span: 3 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="What the staff do"
                description="The eight largest designations. A school with a longer list has a tail this does not draw."
                tone="warning"
                more={{ href: '/staff', label: 'Open the staff register' }}
              >
                {(staff?.by_designation ?? []).length > 0 ? (
                  /* `measure` names what the readout's total actually is. The
                     RPC takes the top eight designations, so this sum is a
                     subtotal — and left as "staff" it read as a headcount and
                     quietly disagreed with the staff figure two panels away. */
                  <ShareBar
                    data={(staff?.by_designation ?? []).map((row) => ({
                      name: row.name,
                      value: row.value,
                    }))}
                    format="number"
                    measure="staff in these designations"
                  />
                ) : (
                  nothing(
                    'No designations set',
                    'Give staff a designation and the split appears here.',
                    BadgeCheck,
                  )
                )}
              </GlassPanel>
            ),
          },
          {
            id: 'staff-intake',
            title: 'When the staff joined',
            span: 6 as const,
            defaultHidden: true,
            node: (
              <GlassPanel
                className="h-full"
                title="When the staff joined"
                description="Joining dates month by month, showing how the school's hiring is spread through the year."
                tone="warning"
                more={{ href: '/staff/reports', label: 'Staff reports' }}
              >
                {(staff?.joined_by_month ?? []).some((point) => point.value > 0) ? (
                  <ChartWell>
                    <TrendArea
                      data={staff?.joined_by_month ?? []}
                      format="number"
                      measure="Joined"
                      height={150}
                    />
                  </ChartWell>
                ) : (
                  nothing(
                    'No joining dates recorded',
                    'The line appears once staff records carry the date they started.',
                    CalendarDays,
                  )
                )}
              </GlassPanel>
            ),
          },
        ]
      : []),
    ...(showExams
      ? [
          {
            id: 'exam-performance',
            title: 'How the year is scoring',
            span: 8 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="How the year is scoring"
                description="Average mark by class, across every exam with marks entered."
                tone="primary"
                more={{ href: '/exams/dashboard', label: 'Open the exams dashboard' }}
              >
                {(exams?.average_by_class ?? []).length > 0 ? (
                  <div className="space-y-4">
                    {/* Percentages, so every bar is already on the same scale —
                        which is the one case where a bar list may be read across
                        rows as well as down them. */}
                    <BarList
                      data={(exams?.average_by_class ?? []).map((row) => ({
                        label: row.name,
                        value: row.value,
                        hint: row.hint,
                      }))}
                      format={(value) => `${value.toFixed(1)}%`}
                      measure="Average mark by class"
                    />
                    <div className="space-y-3 border-t border-border/50 pt-3">
                      {exams?.pass_rate !== null && exams?.pass_rate !== undefined && (
                        <Meter
                          label="Passing the grade scale"
                          ratio={exams.pass_rate / 100}
                          caption={`${formatNumber(exams?.marks ?? 0)} marks entered across ${formatNumber(exams?.subjects ?? 0)} subjects`}
                        />
                      )}
                      <StatRow
                        label="School average"
                        value={
                          exams?.average_percent === null || exams?.average_percent === undefined
                            ? 'Not marked'
                            : `${exams.average_percent.toFixed(1)}%`
                        }
                        hint={`${formatNumber(exams?.students ?? 0)} children examined · ${formatNumber(exams?.absent ?? 0)} absent`}
                        href="/exams/reports"
                      />
                    </div>
                  </div>
                ) : (
                  nothing(
                    'No marks entered yet',
                    'Averages appear as soon as one subject has been marked.',
                    GraduationCap,
                  )
                )}
              </GlassPanel>
            ),
          },
          {
            id: 'exam-entry',
            title: 'Exams and their marks',
            span: 4 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Exams and their marks"
                description="The current status of each exam, and how many marks have been entered."
                tone="info"
                more={{ href: '/exams', label: 'Open the exam register' }}
              >
                {(exams?.exams ?? 0) > 0 ? (
                  <div className="space-y-4">
                    {examStatuses.length > 0 && (
                      <Donut
                        size={128}
                        segments={examStatuses.map(([status, count]) => ({
                          label: titleCase(status),
                          value: count ?? 0,
                        }))}
                        centre={formatNumber(exams?.exams ?? 0)}
                        caption="Exams"
                        format={formatNumber}
                      />
                    )}
                    {(exams?.entry_progress ?? []).length > 0 && (
                      <div className="border-t border-border/50 pt-3">
                        <BarList
                          data={(exams?.entry_progress ?? []).slice(0, 5).map((row) => ({
                            label: row.name,
                            value: row.marks,
                            hint: `${titleCase(row.status)} · ${formatNumber(row.subjects)} subjects`,
                            href: '/exams/marks',
                          }))}
                          format={formatNumber}
                          measure="Marks entered per exam"
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  nothing(
                    'No exams set up',
                    'Create an exam and its progress appears here.',
                    CalendarClock,
                  )
                )}
              </GlassPanel>
            ),
          },
        ]
      : []),
    ...(showComms && composed > 0
      ? [
          {
            id: 'comms-health',
            title: 'Did the messages arrive',
            span: 6 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Did the messages arrive"
                description="The progress of a notice in the office, with the gateway's delivery rate below it."
                tone="destructive"
                more={{ href: '/communication/dashboard', label: 'Delivery reports' }}
              >
                <div className="space-y-4">
                  {/* A funnel of CAMPAIGNS, and only campaigns.

                      `delivered` and `failures` count recipients, not messages
                      — one notice to a class is one campaign and forty
                      deliveries — so putting them on the end of this funnel
                      drew a last stage several times taller than its first and
                      reported 413% accepted. Same page, two units, two shapes:
                      the funnel is the notice board, the meter under it is the
                      gateway, and neither borrows the other's denominator. */}
                  <Funnel
                    stages={[
                      { label: 'Composed', value: composed, href: '/communication' },
                      { label: 'Sent to a gateway', value: dispatched, href: '/communication' },
                      {
                        label: 'Went out without failing',
                        value: Math.max(0, dispatched - (communication?.failed ?? 0)),
                        href: '/communication',
                      },
                    ]}
                    format={formatNumber}
                    baseline={composed}
                  />
                  <div className="space-y-3 border-t border-border/50 pt-3">
                    {attempted > 0 && (
                      <Meter
                        label="Deliveries accepted"
                        ratio={accepted / attempted}
                        caption={`${formatNumber(accepted)} of ${formatNumber(attempted)} attempted recipients`}
                      />
                    )}
                    <StatRow
                      label="Refused by a gateway"
                      value={formatNumber(communication?.failures ?? 0)}
                      hint={
                        (communication?.failed ?? 0) > 0
                          ? `${formatNumber(communication!.failed)} campaigns failed outright`
                          : 'No campaign failed outright'
                      }
                      href="/communication"
                    />
                    {(communication?.by_audience ?? []).length > 0 && (
                      <div className="pt-1">
                        <p className="eyebrow mb-2">Who they went to</p>
                        <ShareBar
                          data={(communication?.by_audience ?? []).map((row) => ({
                            name: titleCase(row.name),
                            value: row.value,
                          }))}
                          format="number"
                          measure="campaigns"
                        />
                      </div>
                    )}
                  </div>
                </div>
              </GlassPanel>
            ),
          },
        ]
      : []),
    {
      id: 'glance',
      title: 'At a glance',
      span: 3,
      node: (
        <GlassPanel
          className="h-full"
          title="At a glance"
          description="The counts that do not need a chart."
          tone="neutral"
        >
          <div className="space-y-0.5">
            <StatRow
              label="Classes set up"
              value={formatNumber(stats?.classes ?? 0)}
              href={canView(ctx, 'academics') ? '/settings/classes' : undefined}
            />
            {showAdmissions && (
              <StatRow
                label="Admissions confirmed"
                value={formatNumber(stats?.admissions_confirmed ?? 0)}
                href="/admission"
              />
            )}
            {showStudents && (
              <StatRow
                label="Siblings on the roll"
                value={formatNumber(students?.siblings ?? 0)}
                hint="Families with more than one child here"
                href="/students/family"
              />
            )}
            {showAttendance && (
              <StatRow
                label="Staff marked today"
                value={formatNumber(staffMarked)}
                hint={`${formatNumber(staffToday.leave ?? 0)} on leave`}
                href="/attendance/staff"
              />
            )}
            {showFees && (
              <StatRow
                label="Receipts raised"
                value={formatNumber(fees?.receipts ?? 0)}
                href="/fees/collection"
              />
            )}
          </div>
        </GlassPanel>
      ),
    },
    {
      id: 'modules',
      title: 'Module overviews',
      span: 3,
      node: (
        <GlassPanel
          className="h-full"
          title="Module overviews"
          description="Each module's own figures, in the depth this page cannot go to."
          tone="primary"
        >
          {/* Toned tiles rather than eight identical bordered rows: the module
              a reader is looking for is findable by its colour before the label
              has been read, and the colours are the same ones its own panels
              above are crowned with.

              `.glass-tile` WITHOUT `.glass` on purpose. The tile utility is
              only the tone wash and the hover lift; the pane — tint, blur, rim
              — would be a second sheet of glass inside the panel that already
              is one. */}
          <ul className="grid grid-cols-2 gap-2">
            {(
              [
                { href: '/admission/dashboard', label: 'Admission', icon: BookOpenCheck, page: 'admissions', tone: 'var(--info)' },
                { href: '/students/dashboard', label: 'Students', icon: Users, page: 'students', tone: 'var(--primary)' },
                { href: '/staff/dashboard', label: 'Staff', icon: BadgeCheck, page: 'staff', tone: 'var(--warning)' },
                { href: '/attendance/dashboard', label: 'Attendance', icon: ClipboardList, page: 'attendance', tone: 'var(--success)' },
                { href: '/exams/dashboard', label: 'Exams', icon: CalendarClock, page: 'exams', tone: 'var(--primary)' },
                { href: '/fees', label: 'Fee Counter', icon: IndianRupee, page: 'fees', tone: 'var(--success)' },
                { href: '/inventory/dashboard', label: 'Inventory', icon: Package, page: 'inventory', tone: 'var(--info)' },
                { href: '/communication/dashboard', label: 'Messages', icon: Network, page: 'communication', tone: 'var(--destructive)' },
              ] as const
            )
              .filter((entry) => canView(ctx, entry.page))
              .map((entry) => {
                const Icon = entry.icon;
                return (
                  <li key={entry.href}>
                    <Link
                      href={entry.href}
                      prefetch={false}
                      style={{ '--tile-tone': entry.tone } as React.CSSProperties}
                      className={cn(
                        'glass-tile glass-tile-interactive',
                        'flex items-center gap-2 rounded-md border border-border/60 px-2.5 py-2 text-sm',
                        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      )}
                    >
                      <Icon className="size-4 shrink-0" style={{ color: entry.tone }} aria-hidden />
                      <span className="truncate">{entry.label}</span>
                    </Link>
                  </li>
                );
              })}
          </ul>
        </GlassPanel>
      ),
    },
  ];


  /* ---------------------------------------------------------------------- */
  /* The common dashboard — what every school sees before it rearranges      */
  /* ---------------------------------------------------------------------- */

  /**
   * The fourteen panels that ARE the dashboard.
   *
   * ── Why these are widgets and not a fixed layout ───────────────────────────
   * They render, in this order, as the school's agreed screen: the register and
   * the money, then the calendar and the notice board, then the trend, the
   * fleet and the counter, and the growth strip at the foot. A reader who
   * changes nothing sees exactly that.
   *
   * But they go through the same grid as the depth panels below them, which
   * means the reader who wants the fee trend above the register drags it there,
   * and the one who never opens Transport turns that panel off. A fixed band
   * would have denied both for the sake of a default that is already the
   * default. The arrangement costs one cookie; refusing it costs every reader
   * who does not work the way the layout assumed.
   *
   * ── Every one is gated, and an absent panel is not an empty one ────────────
   * A class teacher with no fees grant gets no fee panels at all rather than
   * three cards reading zero, and `loadHomeExtras` never fired the reads behind
   * them. Where the grant exists and the answer is genuinely "none yet", the
   * panel stays and says so — those are different facts and they look different.
   */
  const homeWidgets: ArrangeableWidget[] = [
    ...(showAttendance
      ? [
          {
            id: 'attendance-overview',
            title: 'Attendance overview',
            span: 4 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Attendance overview"
                description="Today's register across the whole school."
                tone="success"
                more={{ href: '/attendance/dashboard', label: 'View details' }}
              >
                {markedToday === 0 ? (
                  nothing(
                    'The register has not been taken',
                    'The ring fills in as each class marks its children.',
                    ClipboardList,
                  )
                ) : (
                  <div className="flex flex-wrap items-center gap-5">
                    <Donut
                      size={140}
                      segments={[
                        // Late is present — the child is in the building — so
                        // the ring counts them in rather than drawing a fourth
                        // slice nobody reads as attendance.
                        {
                          label: 'Present',
                          value: (today.present ?? 0) + (today.late ?? 0),
                          slot: STATUS.good,
                        },
                        { label: 'Absent', value: today.absent ?? 0, slot: STATUS.critical },
                        { label: 'On leave', value: today.leave ?? 0, slot: STATUS.warning },
                      ]}
                      centre={rate === null ? '—' : `${rate.toFixed(0)}%`}
                      caption="Present"
                      format={formatNumber}
                      hideLegend
                    />

                    <div className="min-w-[9rem] flex-1 space-y-0.5">
                      <StatRow
                        label="Present"
                        value={formatNumber((today.present ?? 0) + (today.late ?? 0))}
                        hint={(today.late ?? 0) > 0 ? `${formatNumber(today.late ?? 0)} arrived late` : undefined}
                      />
                      <StatRow
                        label="Absent"
                        value={formatNumber(today.absent ?? 0)}
                        href="/attendance/reports/absentees"
                      />
                      <StatRow label="On leave" value={formatNumber(today.leave ?? 0)} />
                      <StatRow label="On the roll" value={formatNumber(roll)} />
                    </div>
                  </div>
                )}
              </GlassPanel>
            ),
          },
        ]
      : []),

    ...(showFees
      ? [
          {
            id: 'fee-summary',
            title: 'Fee collection summary',
            span: 4 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Fee collection summary"
                description="Collection covers every receipt created. The three figures below it show challan value only, which is a smaller amount."
                tone="success"
                more={{ href: '/fees/reports/summary', label: 'View details' }}
              >
                <div className="space-y-4">
                  <div className="glass-well rounded-lg px-4 py-3">
                    <p className="eyebrow">Total collection</p>
                    <div className="mt-1 flex flex-wrap items-baseline gap-2">
                      <p className="text-2xl font-semibold tabular-nums">
                        {formatCurrency(collected)}
                      </p>
                      {feeCompare.change !== null && (
                        <span
                          className={cn(
                            'rounded-full px-2 py-0.5 text-xs font-medium tabular-nums',
                            feeCompare.change >= 0
                              ? 'bg-success-subtle text-success-strong'
                              : 'bg-destructive-subtle text-destructive',
                          )}
                        >
                          {feeCompare.change >= 0 ? '↑' : '↓'} {percent(feeCompare.change)}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Paid, pending and total are all CHALLAN value — three
                      readings off one instrument. Putting the year's collection
                      in the "total" slot would be a column that does not add up
                      with the two beside it: money arrives against challans
                      raised in other years, and against none at all. */}
                  <dl className="grid grid-cols-3 gap-3 border-t border-border/50 pt-3">
                    <div>
                      <dt className="eyebrow">Challans paid</dt>
                      <dd className="text-sm font-semibold tabular-nums text-success-strong">
                        {formatCurrency(settled)}
                      </dd>
                      <dd className="text-xs text-muted-foreground tabular-nums">
                        {demanded > 0 ? `${((settled / demanded) * 100).toFixed(0)}%` : '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="eyebrow">Challans due</dt>
                      <dd
                        className={cn(
                          'text-sm font-semibold tabular-nums',
                          onDemand > 0 ? 'text-destructive' : 'text-success-strong',
                        )}
                      >
                        {formatCurrency(onDemand)}
                      </dd>
                      <dd className="text-xs text-muted-foreground tabular-nums">
                        {demanded > 0 ? `${((onDemand / demanded) * 100).toFixed(0)}%` : '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="eyebrow">Challans raised</dt>
                      <dd className="text-sm font-semibold tabular-nums">
                        {formatCurrency(demanded)}
                      </dd>
                      <dd className="text-xs text-muted-foreground">
                        {formatNumber((challans.issued?.n ?? 0) + (challans.paid?.n ?? 0))} challans
                      </dd>
                    </div>
                  </dl>

                  {settledShare !== null && (
                    <Meter
                      label="Challan value settled"
                      ratio={settled / demanded}
                      caption={`${formatCurrency(settled)} of ${formatCurrency(demanded)} demanded`}
                    />
                  )}
                </div>
              </GlassPanel>
            ),
          },
        ]
      : []),

    ...(events !== null
      ? [
          {
            id: 'upcoming-events',
            title: 'Upcoming events',
            span: 4 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Upcoming events"
                description="The next entries on the school calendar."
                tone="info"
                more={{ href: '/academics/calendar', label: 'View all' }}
              >
                {events.length === 0 ? (
                  nothing(
                    'Nothing on the calendar',
                    'Holidays, exams and events appear here once they are added.',
                    CalendarDays,
                  )
                ) : (
                  <ul className="space-y-2">
                    {events.map((event) => (
                      <li key={event.id}>
                        <Link
                          href="/academics/calendar"
                          prefetch={false}
                          className="flex items-center gap-3 rounded-lg border border-border/60 px-3 py-2 transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        >
                          {/* The entry's own colour, which is what the calendar
                              grid paints it — so a reader who knows an event by
                              its colour there finds it by the same colour here. */}
                          <span
                            className="flex size-10 shrink-0 flex-col items-center justify-center rounded-md text-center leading-none"
                            style={{
                              backgroundColor: `color-mix(in oklab, ${event.color} 18%, transparent)`,
                              color: event.color,
                            }}
                            aria-hidden
                          >
                            <span className="text-sm font-semibold tabular-nums">
                              {formatDate(event.date, 'dd')}
                            </span>
                            <span className="text-[0.625rem] font-medium uppercase">
                              {formatDate(event.date, 'MMM')}
                            </span>
                          </span>

                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">{event.name}</span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {/* "Holiday" is the TYPE; whether the school shuts
                                  is a separate column, and a sports day is on
                                  the calendar with the register still running. */}
                              {[
                                titleCase(event.type),
                                event.closesSchool ? 'School closed' : 'School open',
                                event.schoolWide ? null : 'Selected classes',
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </GlassPanel>
            ),
          },
        ]
      : []),

    ...(notices !== null
      ? [
          {
            id: 'recent-notices',
            title: 'Recent notices',
            span: 4 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Recent notices"
                description="The last campaigns composed, whether or not they have gone."
                tone="warning"
                more={{ href: '/communication', label: 'View all' }}
              >
                {notices.length === 0 ? (
                  nothing(
                    'No notices yet',
                    'Campaigns appear here as soon as one is composed.',
                    Megaphone,
                  )
                ) : (
                  <ul className="space-y-1">
                    {notices.map((notice) => (
                      <li key={notice.id}>
                        <Link
                          href={`/communication/${notice.id}`}
                          prefetch={false}
                          className="flex items-start gap-3 rounded-md px-2 py-2 transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        >
                          <span
                            className={cn(
                              'mt-1.5 size-2 shrink-0 rounded-full',
                              notice.sent
                                ? 'bg-success'
                                : notice.status === 'failed'
                                  ? 'bg-destructive'
                                  : 'bg-warning',
                            )}
                            aria-hidden
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">
                              {notice.title}
                            </span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {/* The module's own label, not `titleCase` — which
                                  renders `sms` as "Sms" and `push` as "Push"
                                  where the rest of the app says "SMS" and
                                  "Notification". One campaign is read here and
                                  on the mailbox in the same sitting. */}
                              {`${channelMeta(notice.channel)?.label ?? titleCase(notice.channel)} · ${
                                notice.sent
                                  ? `${formatNumber(notice.delivered)} delivered`
                                  : titleCase(notice.status)
                              }`}
                            </span>
                          </span>
                          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                            {formatDate(notice.at, 'dd MMM')}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </GlassPanel>
            ),
          },
        ]
      : []),

    ...(showExams
      ? [
          {
            id: 'latest-results',
            title: 'Latest results',
            span: 4 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Latest results"
                description="Average mark per exam, across every subject with marks entered."
                tone="primary"
                more={{ href: '/exams/reports', label: 'View all' }}
              >
                {(exams?.average_by_exam ?? []).length === 0 ? (
                  nothing(
                    'No marks entered yet',
                    'An exam appears here once the first subject has been marked.',
                    GraduationCap,
                  )
                ) : (
                  <ul className="space-y-1">
                    {(exams?.average_by_exam ?? []).slice(0, 5).map((exam) => (
                      <li
                        key={exam.name}
                        className="flex items-center gap-3 rounded-md px-2 py-2 hover:bg-muted/60"
                      >
                        <Trophy
                          className="size-4 shrink-0 text-muted-foreground"
                          aria-hidden
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{exam.name}</span>
                          {exam.hint && (
                            <span className="block truncate text-xs text-muted-foreground">
                              {exam.hint}
                            </span>
                          )}
                        </span>
                        <span
                          className={cn(
                            'shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums',
                            exam.value >= 75
                              ? 'bg-success-subtle text-success-strong'
                              : exam.value >= 40
                                ? 'bg-warning-subtle text-warning-foreground'
                                : 'bg-destructive-subtle text-destructive',
                          )}
                        >
                          {exam.value.toFixed(1)}%
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </GlassPanel>
            ),
          },
        ]
      : []),

    ...(quickActions.length > 0
      ? [
          {
            id: 'quick-actions',
            title: 'Quick actions',
            span: 4 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Quick actions"
                description="The things this page is opened to start."
                tone="primary"
                wash
              >
                <QuickActions actions={quickActions} />
              </GlassPanel>
            ),
          },
        ]
      : []),

    ...(showFees
      ? [
          {
            id: 'fee-trend',
            title: 'Fee collection trend',
            span: 4 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Fee collection trend"
                description={`${WINDOW_LABELS[period]}, closed months only.`}
                tone="success"
                aside={<PeriodTabs current={period} />}
                more={{ href: '/fees/reports/summary', label: 'Month-wise report' }}
              >
                {feeCompare.current.some((point) => point.value > 0) ? (
                  <div className="space-y-4">
                    <ChartWell>
                      <TrendArea
                        data={feeCompare.current}
                        format="currency"
                        measure="Collected"
                        height={180}
                      />
                    </ChartWell>

                    <dl className="grid grid-cols-2 gap-3 border-t border-border/50 pt-3">
                      <div>
                        <dt className="eyebrow">{feeCompare.open?.label ?? 'This month'}</dt>
                        <dd className="text-sm font-semibold tabular-nums">
                          {formatCurrency(feeCompare.open?.value ?? 0)}
                        </dd>
                        <dd className="text-xs text-muted-foreground">Still filling up</dd>
                      </div>
                      <div>
                        <dt className="eyebrow">{lastClosedMonth?.label ?? 'Last month'}</dt>
                        <dd className="text-sm font-semibold tabular-nums">
                          {formatCurrency(lastClosedMonth?.value ?? 0)}
                        </dd>
                        <dd className="text-xs text-muted-foreground">Last full month</dd>
                      </div>
                    </dl>
                  </div>
                ) : (
                  nothing(
                    'Nothing collected yet',
                    'The line appears once the first receipt is raised.',
                    Banknote,
                  )
                )}
              </GlassPanel>
            ),
          },
        ]
      : []),

    ...(fleet !== null
      ? [
          {
            id: 'transport-overview',
            title: 'Transport overview',
            span: 4 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Transport overview"
                description="The fleet, and the children riding on it."
                tone="info"
                more={{ href: '/transport/dashboard', label: 'View all' }}
              >
                {fleet.vehicles === 0 ? (
                  nothing(
                    'No buses on the fleet',
                    'Add a vehicle and its routes to see the fleet here.',
                    Bus,
                  )
                ) : (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center gap-5">
                      <Donut
                        size={128}
                        segments={[
                          { label: 'In service', value: fleet.active, slot: STATUS.good },
                          {
                            label: 'Off the road',
                            value: fleet.vehicles - fleet.active,
                            slot: STATUS.warning,
                          },
                        ]}
                        centre={`${Math.round((fleet.active / fleet.vehicles) * 100)}%`}
                        caption="In service"
                        format={formatNumber}
                        hideLegend
                      />

                      <div className="min-w-[9rem] flex-1 space-y-0.5">
                        <StatRow
                          label="Buses"
                          value={formatNumber(fleet.vehicles)}
                          href="/transport/vehicles"
                        />
                        <StatRow
                          label="In service"
                          value={formatNumber(fleet.active)}
                          hint={
                            fleet.vehicles - fleet.active > 0
                              ? `${formatNumber(fleet.vehicles - fleet.active)} off the road`
                              : undefined
                          }
                        />
                        <StatRow
                          label="Routes"
                          value={formatNumber(fleet.routes)}
                          href="/transport/routes"
                        />
                        <StatRow
                          label="Children riding"
                          value={formatNumber(fleet.riders)}
                          href="/transport/assign"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </GlassPanel>
            ),
          },
        ]
      : []),

    ...(showActivity
      ? [
          {
            id: 'recent-activity',
            title: 'Recent activity',
            span: 4 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Recent activity"
                description="Changes across every module."
                tone="neutral"
                more={{ href: '/settings/audit', label: 'Full audit trail' }}
              >
                <ActivityFeed entries={activity.slice(0, 6)} />
              </GlassPanel>
            ),
          },
        ]
      : []),

    ...(receipts !== null
      ? [
          {
            id: 'fee-receipts',
            title: 'Fee receipts',
            span: 4 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Fee receipts"
                description="The last receipts raised at the counter."
                tone="success"
                more={{ href: '/fees/collection', label: 'View all' }}
              >
                {receipts.length === 0 ? (
                  nothing(
                    'No receipts yet',
                    'The counter fills this in as money is taken.',
                    Receipt,
                  )
                ) : (
                  <div className="-mx-2 overflow-x-auto">
                    <table className="w-full min-w-[22rem] text-sm">
                      <thead>
                        <tr className="border-b border-border/60 text-left">
                          <th className="eyebrow px-2 pb-2 font-medium">Date</th>
                          <th className="eyebrow px-2 pb-2 font-medium">Student</th>
                          <th className="eyebrow px-2 pb-2 text-right font-medium">Amount</th>
                        </tr>
                      </thead>
                      <tbody>
                        {receipts.map((receipt) => (
                          <tr key={receipt.id} className="border-b border-border/40 last:border-0">
                            <td className="px-2 py-2 whitespace-nowrap text-muted-foreground tabular-nums">
                              {formatDate(receipt.paidOn, 'dd MMM')}
                            </td>
                            <td className="max-w-[10rem] px-2 py-2">
                              <span className="block truncate font-medium">{receipt.student}</span>
                              <span className="block truncate text-xs text-muted-foreground">
                                {receipt.className || receipt.receiptNo || '—'}
                              </span>
                            </td>
                            <td className="px-2 py-2 text-right font-semibold whitespace-nowrap tabular-nums">
                              {formatCurrency(receipt.amount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </GlassPanel>
            ),
          },
        ]
      : []),

    ...(showStudents
      ? [
          {
            id: 'class-strength',
            title: 'Class-wise student strength',
            span: 4 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Class-wise student strength"
                description="Enrolled children, class by class."
                tone="primary"
                more={{ href: '/students', label: 'View all' }}
              >
                {(students?.by_class ?? []).length > 0 ? (
                  <BarList
                    data={(students?.by_class ?? []).slice(0, 8).map((row) => ({
                      label: row.name,
                      value: row.value,
                      hint: row.hint,
                    }))}
                    format={formatNumber}
                    measure="Children by class"
                  />
                ) : (
                  nothing(
                    'No children allocated yet',
                    'Classes appear here once children are put in them.',
                    Users,
                  )
                )}
              </GlassPanel>
            ),
          },
        ]
      : []),

    ...(showFees
      ? [
          {
            id: 'fee-class-share',
            title: 'Fee collection by class',
            span: 4 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Fee collection by class"
                description="Where this year's money came from. Classes differ in size, so this is a fact rather than a verdict."
                tone="success"
                more={{ href: '/fees/reports/class-wise', label: 'Class-wise report' }}
              >
                {feeByClass.length > 0 ? (
                  <Donut
                    size={148}
                    segments={feeByClass.map((row) => ({ label: row.name, value: row.value }))}
                    centre={compactMoney(feeByClass.reduce((sum, row) => sum + row.value, 0))}
                    caption="Collected"
                    format={compactMoney}
                  />
                ) : (
                  nothing(
                    'Nothing collected yet',
                    'The ring appears once the first receipt is raised against a class.',
                    IndianRupee,
                  )
                )}
              </GlassPanel>
            ),
          },
        ]
      : []),

    ...(growthFields.length > 0
      ? [
          {
            id: 'student-growth',
            title: 'Student growth overview',
            span: 6 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Student growth overview"
                description="Who joined, and what the office issued them."
                tone="info"
              >
                <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  {growthFields.map((field) => (
                    <div key={field.label} className="min-w-0">
                      {/* Wrapping, not truncating: these labels are the only
                          thing distinguishing four bare numbers, and
                          "Admissions confir…" distinguishes nothing. */}
                      <dt className="eyebrow text-pretty">{field.label}</dt>
                      <dd className="text-xs text-muted-foreground">{field.period}</dd>
                      <dd className="mt-1 text-xl font-semibold tabular-nums">
                        {formatNumber(field.value)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </GlassPanel>
            ),
          },
        ]
      : []),
  ];

  /**
   * The bands the common dashboard replaced.
   *
   * ── Why they are widgets now rather than deleted ───────────────────────────
   * Each of these was a fixed band on the previous dashboard, and each still
   * answers something the mockup's layout does not: what is queued and late,
   * what the arithmetic makes of the figures, the money this period against the
   * last, and which class is at either end of each ranking. Removing them to
   * match a design would have been the design deciding what the school is
   * allowed to ask.
   *
   * So they moved into the grid, off by default, where the arrange strip names
   * every one of them. A head who wants "Action required" back at the top drags
   * it there once and it stays.
   */
  const retiredBands: ArrangeableWidget[] = [
    {
      id: 'action-required',
      title: 'Action required',
      span: 6 as const,
      node: (
        <GlassPanel
          className="h-full"
          title="Action required"
          description={
            attention.length === 0
              ? 'Every queue across the school is clear.'
              : overdue > 0
                ? `${formatNumber(overdue)} already late, ${formatNumber(attention.length - overdue)} waiting.`
                : 'Nothing is late. These are waiting on somebody.'
          }
          tone={overdue > 0 ? 'destructive' : attention.length > 0 ? 'warning' : 'success'}
          wash
        >
          <ActionList rows={attention} />
        </GlassPanel>
      ),
    },
    {
      id: 'findings',
      title: 'What the figures say',
      span: 6 as const,
      node: (
        <GlassPanel
          className="h-full"
          title="What the figures say"
          description={`Read off this page, over ${WINDOW_LABELS[period].toLowerCase()}.`}
          tone="info"
          wash
        >
          <InsightList insights={insights} />
        </GlassPanel>
      ),
    },
    ...(showFees
      ? [
          {
            id: 'collection-period',
            title: 'Collection, period against period',
            span: 8 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Collection, period against period"
                description={`The last ${period} closed months against the ${period} before them. The month still filling up is reported beside them, never inside them.`}
                tone="success"
                aside={
                  feeCompare.change === null ? (
                    <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                      {/* Three different reasons there is no percentage, and they
                          are not the same sentence. "No comparable period" means
                          the series is too short to hold two equal runs. A
                          previous run that exists and summed to nothing is a
                          comparison the page CAN make — the ghost line is drawn
                          at zero — it just has no base to divide by. */}
                      {feeCompare.previous.length === 0
                        ? 'No comparable period yet'
                        : feeCompare.currentTotal > 0
                          ? 'Up from nothing'
                          : 'Nothing collected either period'}
                    </span>
                  ) : (
                    <span
                      className={cn(
                        'rounded-full px-2 py-0.5 text-xs font-medium tabular-nums',
                        feeCompare.change >= 0
                          ? 'bg-success-subtle text-success-strong'
                          : 'bg-destructive-subtle text-destructive',
                      )}
                    >
                      {feeCompare.change >= 0 ? '↑' : '↓'} {percent(feeCompare.change)}
                    </span>
                  )
                }
                more={{ href: '/fees/reports/summary', label: 'Month-wise report' }}
              >
                {feeCompare.current.some((point) => point.value > 0) ||
                feeCompare.previous.some((point) => point.value > 0) ? (
                  <div className="space-y-4">
                    <ChartWell>
                      <DualTrend
                        current={feeCompare.current}
                        previous={feeCompare.previous}
                        format="currency"
                        measure="Collected"
                        currentLabel={`Last ${period} months`}
                        previousLabel={`The ${period} before`}
                        height={240}
                      />
                    </ChartWell>

                    <dl className="grid grid-cols-2 gap-4 border-t border-border/50 pt-3 sm:grid-cols-4 2xl:grid-fill-4">
                      <div>
                        <dt className="eyebrow">This period</dt>
                        <dd className="text-sm font-semibold tabular-nums">
                          {formatCurrency(feeCompare.currentTotal)}
                        </dd>
                      </div>
                      <div>
                        <dt className="eyebrow">Period before</dt>
                        <dd className="text-sm font-semibold tabular-nums">
                          {feeCompare.previous.length > 0
                            ? formatCurrency(feeCompare.previousTotal)
                            : '—'}
                        </dd>
                      </div>
                      <div>
                        <dt className="eyebrow">Last full month</dt>
                        <dd className="text-sm font-semibold tabular-nums">
                          {formatCurrency(lastClosedMonth?.value ?? 0)}
                        </dd>
                      </div>
                      <div>
                        <dt className="eyebrow">{feeCompare.open?.label ?? 'This month'} so far</dt>
                        <dd className="text-sm font-semibold tabular-nums">
                          {formatCurrency(feeCompare.open?.value ?? 0)}
                        </dd>
                      </div>
                    </dl>
                  </div>
                ) : (
                  nothing(
                    'Nothing collected yet',
                    'The comparison appears once the first receipt is raised.',
                    Banknote,
                  )
                )}
              </GlassPanel>
            ),
          },
          {
            id: 'against-demand',
            title: 'Against what was demanded',
            span: 4 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Against what was demanded"
                description="What the school has asked for, against what has come back."
                tone="info"
                more={{ href: '/fees/challans', label: 'Challan register' }}
              >
                <div className="space-y-4">
                  <Gauge
                    value={collected}
                    // A needle jammed at the end of its travel says "off the
                    // scale", which is a fault light rather than a good month —
                    // so where more has come in than was ever challaned, the
                    // scale opens up to the reading instead of clipping it.
                    max={Math.max(demanded, collected)}
                    format={compactMoney}
                    label={demanded > 0 ? 'Collected against demand' : 'Collected this year'}
                  />

                  {settledShare !== null && (
                    <Meter
                      label="Challan value settled"
                      ratio={settled / demanded}
                      caption={`${formatCurrency(settled)} of ${formatCurrency(demanded)} demanded`}
                    />
                  )}

                  <div className="space-y-0.5 border-t border-border/50 pt-3">
                    <StatRow
                      label="Collected this year"
                      value={formatCurrency(collected)}
                      href="/fees/collection"
                    />
                    <StatRow
                      label="Late fees within it"
                      value={formatCurrency(fees?.fines ?? 0)}
                      href="/fees/fines"
                    />
                    <StatRow
                      label="Refunds awaiting a signature"
                      value={formatNumber(fees?.refunds?.pending?.n ?? 0)}
                      href="/fees/approvals"
                    />
                  </div>
                </div>
              </GlassPanel>
            ),
          },
        ]
      : []),
    ...(sectionRanking
      ? [
          {
            id: 'rank-sections',
            title: 'Attendance by section',
            span: 4 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Attendance by section"
                description={
                  rate === null
                    ? "Today's register, section by section."
                    : `Today's register against the school's ${rate.toFixed(1)}%.`
                }
                tone="success"
                more={{ href: '/attendance/reports/absentees', label: 'Absentee report' }}
              >
                <RankSplit
                  ranking={sectionRanking}
                  format={(value) => `${value.toFixed(1)}%`}
                  gap={(delta) => points(delta)}
                />
              </GlassPanel>
            ),
          },
        ]
      : []),
    ...(examRanking
      ? [
          {
            id: 'rank-marks',
            title: 'Marks by class',
            span: 4 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Marks by class"
                description={
                  exams?.average_percent === null || exams?.average_percent === undefined
                    ? 'Average mark across every exam with marks entered.'
                    : `Against a school average of ${exams.average_percent.toFixed(1)}%.`
                }
                tone="primary"
                more={{ href: '/exams/dashboard', label: 'Open the exams dashboard' }}
              >
                <RankSplit
                  ranking={examRanking}
                  format={(value) => `${value.toFixed(1)}%`}
                  gap={(delta) => points(delta)}
                  bottomLabel="Falling behind"
                />
              </GlassPanel>
            ),
          },
        ]
      : []),
    ...(feeClassRanking
      ? [
          {
            id: 'rank-fees',
            title: 'Collection by class',
            span: 4 as const,
            node: (
              <GlassPanel
                className="h-full"
                title="Collection by class"
                description="Highest and lowest collecting classes. Classes differ in size, so this is a fact rather than a verdict."
                tone="info"
                more={{ href: '/fees/reports/class-wise', label: 'Class-wise report' }}
              >
                <RankSplit
                  ranking={feeClassRanking}
                  format={compactMoney}
                  topLabel="Collecting most"
                  bottomLabel="Collecting least"
                />
              </GlassPanel>
            ),
          },
        ]
      : []),
  ];

  /**
   * The common dashboard first, then everything else, hidden.
   *
   * ── Why the depth panels arrive switched off ───────────────────────────────
   * There are thirty-odd of them and each is a real answer to a real question,
   * but a landing page that opens with thirty-six panels has no landing on it.
   * They are all still here — the arrange strip lists every one by name, and
   * turning one on puts it back permanently — which is a different thing from
   * deleting them, and the difference is the whole point of the grid.
   *
   * `defaultHidden` only bites on a widget this browser has never been offered,
   * so a reader who had arranged the old dashboard keeps their arrangement.
   * Nothing anybody deliberately placed is taken away by this default.
   */
  const widgets: ArrangeableWidget[] = [
    // Widened to tile, rather than written to tile: which of the panels above
    // exist depends on the reader's permissions and on whether the tenant has
    // any transport, notices or receipts at all, so the row a panel lands in
    // is not knowable here. See `tileSpans`.
    ...tileSpans(homeWidgets),
    ...[...depthWidgets, ...retiredBands].map((widget) => ({ ...widget, defaultHidden: true })),
  ];

  /* ---------------------------------------------------------------------- */
  /* The page                                                                */
  /* ---------------------------------------------------------------------- */

  return (
    <DashField>
      {/* ── The band, and why there is no PageHeader above it ────────────────
          The hero says the school's name, the reader's name, the year and the
          roll. A page title reading "Dashboard" above all that is a label for
          something already introduced, and it pushes the KPI row down by its
          own height for nothing. The sidebar and the browser tab both still
          name the page. */}
      <HomeHero
        greeting={greeting}
        name={firstName}
        schoolName={session.school.name}
        role="Administrator"
        tabs={<DashTabs tabs={dashboardTabs(ctx, session.role, { admin: true })} />}
        caption={
          activeSession
            ? `Here is what is happening across ${activeSession.name}${year.isHistorical ? ' — a closed year, read only' : ''}.`
            : 'Set up a school year to see its details here.'
        }
        chips={heroChips}
        logoUrl={session.school.logo_url}
        profileHref={canView(ctx, 'settings') ? '/settings/school-profile' : undefined}
      />

      {!activeSession && canView(ctx, 'academics') && (
        <GlassPanel tone="warning">
          <div className="flex flex-col gap-3 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-medium">No active academic session</p>
              <p className="text-sm text-muted-foreground">
                Set up a school year to see classes, admissions, attendance and fees.
              </p>
            </div>
            <Button asChild variant="outline">
              <Link href="/settings/academic-sessions">Set up a session</Link>
            </Button>
          </div>
        </GlassPanel>
      )}

      {/* ── The KPI row ──────────────────────────────────────────────────────
          Fixed, and the only band that is. Six figures is what fits on one line
          at a glance, and the row is the reason the page is opened — a reader
          who could drag it away would be one refresh from a dashboard that no
          longer answers its first question.

          Six columns at xl, three at lg, two on a phone. Never a single column:
          a KPI that needs scrolling past is a stat row, not a KPI. */}
      <DashBand
        title="Where the school stands"
        description="The six figures this page exists to answer, and the only band that cannot be rearranged."
        aside={showFees ? <PeriodTabs current={period} /> : undefined}
        // Foldable, though it cannot be rearranged. The two are different
        // promises: the figures keep their order and their place on the page
        // for everyone, and a reader who came to read the panels underneath can
        // still put them away for the afternoon.
        foldKey="admin-figures"
        folded={folded.has('admin-figures')}
      >
      <section
        aria-label="Key figures"
        className="grid grid-cols-2 gap-4 lg:grid-cols-3 2xl:grid-fill-3 xl:grid-cols-6"
      >
        <MetricTile
          wash
          index={0}
          label="Total students"
          value={formatNumber(stats?.students ?? 0)}
          icon={Users}
          tone="primary"
          href={canView(ctx, 'students') ? '/students/dashboard' : undefined}
          trend={closedMonths(students?.admissions_by_month ?? [])}
          hint={activeSession ? `On the roll in ${activeSession.name}` : 'No academic year set up'}
        />

        <MetricTile
          wash
          index={1}
          label="Total staff"
          value={formatNumber(staffTotal)}
          icon={BadgeCheck}
          tone="info"
          href={canView(ctx, 'staff') ? '/staff/dashboard' : undefined}
          trend={closedMonths(staff?.joined_by_month ?? [])}
          hint={
            staffMarked > 0
              ? `${formatNumber(staffToday.present ?? 0)} in today · ${formatNumber(staffToday.leave ?? 0)} on leave`
              : `${formatNumber(stats?.classes ?? 0)} classes configured`
          }
        />

        {showFees && (
          <>
            <MetricTile
              wash
              index={2}
              label="Fees collected"
              value={formatCurrency(collected)}
              icon={IndianRupee}
              tone="success"
              href="/fees"
              trend={closedMonths(feeMonths)}
              delta={
                // The PERIOD comparison, not month-on-month.
                //
                // `monthOnMonth` measures the open month against the last closed
                // one, and a part-month against a whole one is not a comparison:
                // on the 8th of a strong month it reported +5400%, and on the
                // 2nd of any month it reports a collapse. `feeCompare` only ever
                // holds two equal runs of closed months, so it cannot do either
                // — and it is the window the period tabs are pointed at, so this
                // tile and the trend panel can never disagree.
                feeCompare.change === null
                  ? undefined
                  : {
                      value: Number(feeCompare.change.toFixed(1)),
                      label: `vs the previous ${period} months`,
                      unit: '%',
                      goodWhen: 'up',
                    }
              }
              hint={activeSession?.name ?? 'Across every year'}
            />

            <MetricTile
              wash
              index={3}
              label="Pending fees"
              value={formatCurrency(onDemand)}
              icon={Receipt}
              tone={onDemand > 0 ? 'destructive' : 'success'}
              href="/fees/dues"
              hint={
                onDemand > 0
                  ? `${formatNumber(challans.issued?.n ?? 0)} challans issued and unpaid`
                  : 'Every challan raised has been settled'
              }
            />
          </>
        )}

        {showAttendance && (
          <MetricTile
            wash
            index={4}
            label="Attendance today"
            value={rate === null ? 'Not marked' : `${rate.toFixed(rate < 99.95 ? 1 : 0)}%`}
            icon={Percent}
            tone={
              rate === null
                ? 'neutral'
                : rate >= 90
                  ? 'success'
                  : rate >= 75
                    ? 'warning'
                    : 'destructive'
            }
            href="/attendance/dashboard"
            trend={rateTrend.map((point) => point.value)}
            delta={
              rateCompare === null
                ? undefined
                : {
                    value: Number(rateCompare.pointsChange.toFixed(1)),
                    label: `pts vs the ${rateWindow} days before`,
                    goodWhen: 'up',
                  }
            }
            hint={
              markedToday === 0
                ? 'Nothing marked yet today'
                : `${formatNumber(markedToday)} of ${formatNumber(roll)} children marked`
            }
          />
        )}

        {showExams && (
          <MetricTile
            wash
            index={5}
            label="Exams conducted"
            value={formatNumber(exams?.exams ?? 0)}
            icon={GraduationCap}
            tone="warning"
            href="/exams/dashboard"
            hint={
              exams?.average_percent === null || exams?.average_percent === undefined
                ? `${formatNumber(exams?.marks ?? 0)} marks entered`
                : `${exams.average_percent.toFixed(1)}% average mark`
            }
          />
        )}
      </section>
      </DashBand>

      {/* ── Everything else ──────────────────────────────────────────────────
          The fourteen panels of the common dashboard, in the school's agreed
          order, followed by every depth panel switched off. One grid, so a
          reader moving a hidden panel up among the defaults is doing the same
          thing as reordering two defaults. */}
      <DashBand
        title="The whole school"
        description="Move, resize or hide any panel. This browser saves your layout."
        foldKey="admin-panels"
        folded={folded.has('admin-panels')}
      >
        <ArrangeableDashboard storageKey="overview" widgets={widgets} saved={layout} />
      </DashBand>
    </DashField>
  );
}
