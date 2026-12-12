import {
  Archive,
  AtSign,
  BadgeCheck,
  BookOpen,
  Briefcase,
  Cake,
  CalendarClock,
  Church,
  ClipboardList,
  Clock,
  FileWarning,
  FolderOpen,
  GraduationCap,
  HandCoins,
  Heart,
  IdCard,
  KeyRound,
  Network,
  PartyPopper,
  Phone,
  ShieldCheck,
  TriangleAlert,
  UserRoundX,
  UsersRound,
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
import { StatusSplit } from '@/components/dashboard/status-split';
import { TrendArea } from '@/components/dashboard/trend-area';
import { PageHeader } from '@/components/shared/page-header';
import { TaskCards } from '@/components/shared/task-cards';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { getDashboardLayout } from '@/features/dashboard/layout';
import { getStaffAnalytics } from '@/features/staff/dashboard-analytics';
import { requirePage } from '@/lib/auth/session';
import { formatCurrency, formatDate, formatNumber, fullName } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import type { StaffDashboard } from '@/types/database';

export const metadata: Metadata = { title: 'Staff dashboard' };

/** A share as a whole percent, with nothing to divide by handled once. */
function percent(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 100) : 0;
}

/**
 * The establishment.
 *
 * Not year-scoped, and the functions behind it are not either: a school's staff
 * do not belong to an academic session the way a class list does. Switching the
 * year in the sidebar changes nothing on this page, which is correct and worth
 * knowing before somebody reports it as a bug.
 *
 * "In today" comes from `staff_attendance_days` — the same table the eSSL
 * terminals write into — so it is the staffroom as the machine at the gate saw
 * it, not as somebody remembers it.
 *
 * ── Why it rearranges ──────────────────────────────────────────────────────
 * The same reason the admission and student dashboards do. A head of school
 * opens this for the department strengths and the retention bands; the HR clerk
 * opens it for what is missing from the records and whose contract is running
 * out. One fixed order serves one of them. The panels stay server components —
 * they arrive at the grid as rendered nodes — so the arrangement costs one
 * client boundary rather than pulling every query result across it.
 */
export default async function StaffDashboardPage() {
  await requirePage('staff');
  const supabase = await createClient();

  const [statsResult, recentResult, analytics, layout] = await Promise.all([
    supabase.rpc('staff_dashboard'),
    supabase
      .from('staff')
      .select(
        'id, first_name, last_name, employee_no, department, designation, date_of_joining, status, created_at',
      )
      .order('created_at', { ascending: false })
      .limit(6),
    getStaffAnalytics(),
    getDashboardLayout('staff'),
  ]);

  const stats = statsResult.data as StaffDashboard | null;
  const recent = recentResult.data ?? [];

  const today = stats?.today ?? {};
  const inToday = today.present ?? 0;
  const exits = stats?.exits ?? {};
  const exitsOpen = (exits.requested ?? 0) + (exits.approved ?? 0);

  const joined = stats?.joined_by_month ?? [];
  const joinedThisYear = joined.reduce((sum, point) => sum + point.value, 0);
  const active = stats?.active ?? 0;
  const withLogin = stats?.with_login ?? 0;

  const {
    absenceTrend,
    anniversaries,
    attendance,
    birthdays,
    blood,
    categories,
    contractsEnding,
    departments,
    departmentsWithoutHead,
    documents,
    employmentTypes,
    experience,
    gaps,
    gender,
    inactive,
    leave,
    leaveBook,
    maritalStatus,
    payroll,
    qualifications,
    reach,
    religion,
    service,
    shifts,
    statutory,
    teaching,
  } = analytics;

  const unreachable = Math.max(0, active - reach.phone);
  const gapTotal = gaps.department + gaps.designation + gaps.employeeNo + gaps.joiningDate;
  const lapsed = contractsEnding.filter((row) => row.inDays < 0).length;
  /** Active staff payroll would skip, because there is nothing to pay them from. */
  const unpayable = Math.max(0, active - payroll.onStructure);
  const cycleStatus = payroll.latestCycle?.status ?? null;

  /**
   * What a panel shows when its answer is "none yet".
   *
   * A bare grey sentence in an otherwise full-height card reads as a panel that
   * failed rather than one with nothing to say, and half this page is empty for
   * a school that has just been set up. Every one of them gets the same framed
   * state, naming what would fill it.
   */
  const nothing = (title: string, description: string, icon = UsersRound) => (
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
   * rather than as a design. Twelve rows did not.
   *
   * These are the DEFAULT arrangement — the one every school sees until
   * somebody resizes a panel — so they are the ones that have to tile. The
   * `defaultHidden` panels are excluded from the sum on purpose: they are off
   * until a reader turns one on, and a reader who does has the resize control
   * right there on its header.
   *
   * If you add a widget, add its span to the row it lands in and check the
   * total. The rows, in order: 3·3·3·3 / 3·3·3·3 / 3·3·3·3 / 8·4 / 4·4·4 / 6·6 /
   * 8·4 / 6·6 / 6·6 / 12 / 6·6 / 6·6 / 6·6 / 6·6.
   */
  const widgets: ArrangeableWidget[] = [
    {
      id: 'in-today',
      title: 'In today',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={0}
          label="In today"
          value={formatNumber(inToday)}
          icon={UsersRound}
          tone={inToday > 0 ? 'success' : 'neutral'}
          href="/attendance/staff"
          hint={
            Object.keys(today).length === 0
              ? 'The staff register has not been marked today'
              : `${formatNumber(today.absent ?? 0)} absent · ${formatNumber(today.leave ?? 0)} on leave`
          }
        />
      ),
    },
    {
      id: 'attendance-rate',
      title: 'Attendance, 30 days',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={1}
          label={`Attendance, ${attendance.days} days`}
          value={
            attendance.presentRate !== null
              ? `${Math.round(attendance.presentRate * 100)}%`
              : '—'
          }
          icon={ClipboardList}
          tone={
            attendance.presentRate === null
              ? 'neutral'
              : attendance.presentRate >= 0.95
                ? 'success'
                : attendance.presentRate >= 0.85
                  ? 'warning'
                  : 'destructive'
          }
          href="/attendance/staff"
          hint={
            attendance.presentRate !== null
              ? `${formatNumber(attendance.counts.absent ?? 0)} absences across ${formatNumber(attendance.marked)} marked days`
              : 'The staff register has not been marked yet'
          }
        />
      ),
    },
    {
      id: 'leave-pending',
      title: 'Leave awaiting a decision',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={2}
          label="Leave awaiting a decision"
          value={formatNumber(leave.pending)}
          icon={CalendarClock}
          tone={leave.pending > 0 ? 'warning' : 'success'}
          href="/staff/leave/approvals"
          hint={
            leave.pending > 0
              ? `${formatNumber(leave.outToday)} on leave today`
              : 'Nothing sitting with anybody'
          }
        />
      ),
    },
    {
      id: 'exits',
      title: 'Exits awaiting a step',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={3}
          label="Exits awaiting a step"
          value={formatNumber(exitsOpen)}
          icon={UserRoundX}
          tone={exitsOpen > 0 ? 'destructive' : 'neutral'}
          href="/staff/exits"
          hint={
            exitsOpen > 0
              ? `${formatNumber(exits.requested ?? 0)} to approve · ${formatNumber(exits.approved ?? 0)} to relieve`
              : 'Nothing waiting'
          }
        />
      ),
    },
    {
      id: 'departments',
      title: 'Departments in use',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={4}
          label="Departments in use"
          value={formatNumber(departments.filter((row) => row.strength > 0).length)}
          icon={Network}
          tone="info"
          href="/settings/departments"
          hint={
            analytics.unassignedToDepartment > 0
              ? `${formatNumber(analytics.unassignedToDepartment)} staff unassigned`
              : 'Everybody is in a department'
          }
        />
      ),
    },
    {
      id: 'logins',
      title: 'Can sign in',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={5}
          label="Can sign in"
          value={active > 0 ? `${percent(withLogin, active)}%` : '—'}
          icon={KeyRound}
          tone={active === 0 ? 'neutral' : withLogin === active ? 'success' : 'warning'}
          href="/settings/accounts"
          hint={`${formatNumber(withLogin)} of ${formatNumber(active)} active staff`}
        />
      ),
    },
    {
      id: 'reach',
      title: 'Reachable by telephone',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={6}
          label="Reachable by telephone"
          value={active > 0 ? `${percent(reach.phone, active)}%` : '—'}
          icon={Phone}
          tone={active === 0 ? 'neutral' : unreachable === 0 ? 'success' : 'warning'}
          href="/communication"
          hint={
            active === 0
              ? 'Nobody on the establishment yet'
              : unreachable === 0
                ? 'Everybody has a number against them'
                : `${formatNumber(unreachable)} have no number at all`
          }
        />
      ),
    },
    {
      id: 'photos',
      title: 'Photographs on file',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={7}
          label="Photographs on file"
          value={active > 0 ? `${percent(reach.photo, active)}%` : '—'}
          icon={IdCard}
          tone={active === 0 ? 'neutral' : reach.photo === active ? 'success' : 'warning'}
          href="/staff/id-cards"
          hint={
            active > 0 && reach.photo < active
              ? `${formatNumber(active - reach.photo)} cannot be printed on an ID card`
              : 'Every card can be printed'
          }
        />
      ),
    },

    {
      id: 'salary-cover',
      title: 'On a salary structure',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={8}
          label="On a salary structure"
          value={active > 0 ? `${percent(payroll.onStructure, active)}%` : '—'}
          icon={Wallet}
          tone={active === 0 ? 'neutral' : unpayable === 0 ? 'success' : 'destructive'}
          href="/payroll/structures"
          hint={
            active === 0
              ? 'Nobody on the establishment yet'
              : unpayable === 0
                ? 'Every active record can be run'
                : `${formatNumber(unpayable)} would be skipped by a payroll run`
          }
        />
      ),
    },
    {
      id: 'class-teachers',
      title: 'Class teachers',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={9}
          label="Class teachers"
          value={formatNumber(teaching.classTeachers)}
          icon={GraduationCap}
          tone={teaching.sectionsWithoutTeacher > 0 ? 'warning' : 'info'}
          href="/settings/classes"
          hint={
            teaching.sections === 0
              ? 'No sections have been created'
              : teaching.sectionsWithoutTeacher > 0
                ? `${formatNumber(teaching.sectionsWithoutTeacher)} of ${formatNumber(teaching.sections)} sections have nobody`
                : `Every one of ${formatNumber(teaching.sections)} sections is held`
          }
        />
      ),
    },
    {
      id: 'documents-tile',
      title: 'Documents on file',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={10}
          label="Documents on file"
          value={active > 0 ? `${percent(documents.withAny, active)}%` : '—'}
          icon={FolderOpen}
          tone={active === 0 ? 'neutral' : documents.none === 0 ? 'success' : 'warning'}
          href="/staff"
          hint={
            documents.total > 0
              ? `${formatNumber(documents.total)} files · ${formatNumber(documents.none)} staff with none`
              : 'Nothing has been scanned in yet'
          }
        />
      ),
    },
    {
      id: 'loans',
      title: 'Loans running',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={11}
          label="Loans running"
          value={formatNumber(payroll.loans.active)}
          icon={HandCoins}
          tone={payroll.loans.active > 0 ? 'warning' : 'neutral'}
          href="/payroll/loans"
          hint={
            payroll.loans.active > 0
              ? `${formatCurrency(payroll.loans.outstanding)} still to recover from ${formatNumber(payroll.loans.borrowers)} people`
              : 'Nothing outstanding against anybody'
          }
        />
      ),
    },

    {
      id: 'by-department',
      title: 'Staff by department',
      span: 8,
      node: (
        <GlassPanel
          className="h-full"
          title="Staff by department"
          description="Active records only, largest first. An empty department is a setting to fill or delete."
          tone="warning"
          more={{ href: '/staff', label: 'Open the directory' }}
        >
          {departments.length ? (
            <BarList
              data={departments.map((row) => ({
                label: row.name,
                value: row.strength,
                hint: row.headName ? `Head: ${row.headName}` : 'No head of department',
              }))}
              format={formatNumber}
              measure="Staff per department"
            />
          ) : (
            nothing(
              'No departments yet',
              'Add one under Settings → Departments and the breakdown appears here.',
              Network,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'gaps',
      title: 'What the records are missing',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="What the records are missing"
          description="Each of these stops something else from working."
          tone="warning"
        >
          {/* Bars off a common baseline, because the question this panel is
              asked is comparative — which gap to close first — and eight
              right-aligned figures make the reader do that ranking themselves.
              The two groups stay apart: the first four break a workflow
              outright, the second four only spoil a document. */}
          <div className="space-y-3">
            <BarList
              data={[
                {
                  label: 'No leave policy',
                  hint: 'cannot apply at all',
                  value: leave.unassigned,
                  href: '/settings/leave',
                },
                {
                  label: 'No department',
                  hint: 'skips approval level 2',
                  value: gaps.department,
                  href: '/settings/departments',
                },
                {
                  label: 'No reporting head',
                  hint: 'leave goes nowhere',
                  value: gaps.reportingHead,
                  href: '/staff',
                },
                {
                  label: 'No designation',
                  hint: 'blank on letters',
                  value: gaps.designation,
                  href: '/staff',
                },
              ].sort((a, b) => b.value - a.value)}
              format={formatNumber}
              measure="Staff blocked by a missing field"
              slot={STATUS.critical}
            />
            <div className="border-t border-border/50 pt-3">
              <BarList
                data={[
                  {
                    label: 'No employee number',
                    hint: 'nothing on a payslip',
                    value: gaps.employeeNo,
                    href: '/staff',
                  },
                  {
                    label: 'No joining date',
                    hint: 'no service length',
                    value: gaps.joiningDate,
                    href: '/staff',
                  },
                  {
                    label: 'No telephone number',
                    hint: 'no call, no SMS',
                    value: gaps.phone,
                    href: '/communication',
                  },
                  {
                    label: 'No photograph',
                    hint: 'blocks the ID card',
                    value: gaps.photo,
                    href: '/staff/id-cards',
                  },
                ].sort((a, b) => b.value - a.value)}
                format={formatNumber}
                measure="Staff whose record is incomplete"
                slot={STATUS.warning}
              />
            </div>
          </div>
        </GlassPanel>
      ),
    },
    {
      id: 'staffroom-today',
      title: 'The staffroom today',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="The staffroom today"
          description="As recorded in the attendance register, or by the device at the gate."
          tone="success"
          more={{ href: '/attendance/staff', label: 'Open the register' }}
        >
          <StatusSplit counts={today} />
        </GlassPanel>
      ),
    },
    {
      id: 'service',
      title: 'Length of service',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Length of service"
          description="How long the people here have been here."
          tone="info"
        >
          {service.length ? (
            <>
              <BarList data={service} format={formatNumber} measure="Staff by length of service" />
              {analytics.medianServiceYears !== null && (
                <p className="mt-3 border-t border-border/50 pt-3 text-sm text-muted-foreground">
                  Half the staffroom has been here{' '}
                  <span className="font-medium text-foreground">
                    {analytics.medianServiceYears} year
                    {analytics.medianServiceYears === 1 ? '' : 's'}
                  </span>{' '}
                  or longer.
                </p>
              )}
            </>
          ) : (
            nothing(
              'No joining dates recorded',
              'Fill in a date of joining on a staff record and the bands appear here.',
              CalendarClock,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'contracts',
      title: 'Contracts running out',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Contracts running out"
          description="Inside the next three months, soonest first. Ones already past are kept."
          tone={lapsed > 0 ? 'destructive' : 'warning'}
        >
          {contractsEnding.length ? (
            <RecordList
              items={contractsEnding.map((row) => ({
                id: row.id,
                title: row.name,
                meta: [row.designation, row.department].filter(Boolean).join(' · ') || undefined,
                href: `/staff/${row.id}`,
                trailing:
                  row.inDays < 0 ? (
                    <Badge variant="destructive">
                      Lapsed {formatDate(row.endsOn)}
                    </Badge>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      {row.inDays === 0 ? 'Today' : `in ${row.inDays}d`}
                    </span>
                  ),
              }))}
            />
          ) : (
            nothing(
              'No contract end dates coming up',
              'A contract end date is typed on the staff record, under Employment.',
              FileWarning,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'absences',
      title: 'Missing the most work',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Missing the most work"
          description={`Days marked absent in the last ${attendance.days}. One absence is a day off, not a pattern, so the list starts at two.`}
          tone="destructive"
          more={{ href: '/attendance/staff', label: 'Open the register' }}
        >
          {attendance.worst.length ? (
            <RecordList
              items={attendance.worst.map((row) => ({
                id: row.id,
                title: row.name,
                meta: row.department ?? undefined,
                href: `/staff/${row.id}`,
                trailing: (
                  <span className="text-sm font-medium tabular-nums">
                    {row.days} day{row.days === 1 ? '' : 's'}
                  </span>
                ),
              }))}
            />
          ) : (
            nothing(
              'Nobody with a run of absences',
              attendance.marked === 0
                ? 'The staff register has not been marked in this window.'
                : 'Nobody has been marked absent more than once.',
              ClipboardList,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'by-designation',
      title: 'By designation',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="By designation"
          description="The eight largest."
          tone="primary"
        >
          {stats?.by_designation.length ? (
            <ShareBar data={stats.by_designation} format="number" measure="staff" />
          ) : (
            nothing(
              'No designations recorded',
              'Set one under Settings → Designations, then pick it on a staff record.',
              BadgeCheck,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'joining-trend',
      title: 'Joining through the year',
      span: 8,
      node: (
        <GlassPanel
          className="h-full"
          title="Joining through the year"
          description="By the date of joining, not the date the record was entered."
          tone="info"
        >
          {joined.some((point) => point.value > 0) ? (
            <ChartWell>
              <TrendArea data={joined} format="number" measure="Joined" height={170} />
            </ChartWell>
          ) : (
            nothing(
              'No joining dates in the last twelve months',
              'The chart fills in as staff are added with a date of joining.',
              CalendarClock,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'accounts',
      title: 'Accounts and exits',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Accounts and exits"
          description="Who can get in, and who is on the way out."
          tone="info"
        >
          <div className="space-y-4">
            <Meter
              label="Staff who can sign in"
              ratio={active > 0 ? withLogin / active : 0}
              caption={`${formatNumber(withLogin)} of ${formatNumber(active)} active staff`}
            />
            <div className="space-y-0.5 border-t border-border/50 pt-3">
              <StatRow
                label="Exits to approve"
                value={formatNumber(exits.requested ?? 0)}
                href="/staff/exits"
              />
              <StatRow
                label="Approved, not yet relieved"
                value={formatNumber(exits.approved ?? 0)}
                href="/staff/exits"
              />
              <StatRow label="Relieved" value={formatNumber(exits.relieved ?? 0)} />
            </div>
          </div>
        </GlassPanel>
      ),
    },
    {
      id: 'birthdays',
      title: 'Birthdays coming up',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Birthdays coming up"
          description="The next thirty days, soonest first."
          tone="warning"
          more={{ href: '/staff/reports/birthday', label: 'The full report' }}
        >
          {birthdays.length ? (
            <RecordList
              items={birthdays.map((row) => ({
                id: row.id,
                title: row.name,
                meta: row.department ?? undefined,
                href: `/staff/${row.id}`,
                trailing: (
                  <span className="text-xs text-muted-foreground">
                    {row.inDays === 0 ? 'Today' : row.inDays === 1 ? 'Tomorrow' : row.on}
                  </span>
                ),
              }))}
            />
          ) : (
            nothing(
              'No birthdays in the next month',
              analytics.gaps.dob > 0
                ? `${formatNumber(analytics.gaps.dob)} staff have no date of birth recorded.`
                : 'Nobody has a birthday in the window.',
              Cake,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'employment-type',
      title: 'How people are employed',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="How people are employed"
          description="Full time, part time, contract or visiting."
          tone="primary"
        >
          {employmentTypes.length ? (
            <ShareBar data={employmentTypes} format="number" measure="staff" />
          ) : (
            nothing(
              'Employment type not recorded',
              'It is a field on the staff record, under Employment.',
              BadgeCheck,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'department-heads',
      title: 'Departments and their heads',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Departments and their heads"
          description="This is the second leave approval step. If a department has no head, it skips this step."
          tone={departmentsWithoutHead > 0 ? 'warning' : 'success'}
          more={{ href: '/settings/departments', label: 'Manage departments' }}
        >
          {departments.length ? (
            <RecordList
              items={departments.map((row) => ({
                id: row.id,
                title: row.name,
                meta: `${formatNumber(row.strength)} staff`,
                trailing: row.headName ? (
                  <span className="text-xs text-muted-foreground">{row.headName}</span>
                ) : (
                  <Badge variant="warning">No head</Badge>
                ),
              }))}
            />
          ) : (
            nothing(
              'No departments yet',
              'Add one under Settings → Departments.',
              Network,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'newest',
      title: 'Newest on the establishment',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Newest on the establishment"
          tone="warning"
          more={{ href: '/staff', label: 'View every staff member' }}
        >
          {recent.length === 0 ? (
            nothing('No staff records yet', 'Add somebody and they appear here.', BadgeCheck)
          ) : (
            <RecordList
              items={recent.map((person) => ({
                id: person.id,
                title: fullName(person.first_name, person.last_name),
                meta: [person.employee_no, person.designation ?? person.department]
                  .filter(Boolean)
                  .join(' · '),
                href: `/staff/${person.id}`,
                trailing:
                  person.status === 'inactive' ? (
                    <Badge variant="secondary">Inactive</Badge>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      {formatDate(person.date_of_joining ?? person.created_at)}
                    </span>
                  ),
              }))}
            />
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'exit-lines',
      title: 'Leaving the school',
      span: 6,
      defaultHidden: true,
      node: (
        <GlassPanel
          className="h-full"
          title="Leaving the school"
          description="The six most recent resignations, whatever their status."
          tone="destructive"
          more={{ href: '/staff/exits', label: 'The exit register' }}
        >
          {analytics.exits.length ? (
            <RecordList
              items={analytics.exits.map((row) => ({
                id: row.id,
                title: row.name,
                meta: [row.department, row.reason].filter(Boolean).join(' · '),
                href: '/staff/exits',
                trailing: (
                  <span className="text-xs text-muted-foreground">
                    {formatDate(row.lastWorkingDay)}
                  </span>
                ),
              }))}
            />
          ) : (
            nothing('Nobody has resigned', 'Resignations are raised from the exit register.', UserRoundX)
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'ages',
      title: 'Age profile',
      span: 4,
      defaultHidden: true,
      node: (
        <GlassPanel
          className="h-full"
          title="Age profile"
          description="Bands, from the dates of birth on file."
          tone="info"
        >
          {analytics.ages.length ? (
            <>
              <BarList data={analytics.ages} format={formatNumber} measure="Staff by age" />
              {analytics.medianAge !== null && (
                <p className="mt-3 border-t border-border/50 pt-3 text-sm text-muted-foreground">
                  The median age is{' '}
                  <span className="font-medium text-foreground">{analytics.medianAge}</span>.
                </p>
              )}
            </>
          ) : (
            nothing('No dates of birth recorded', 'The bands fill in as records are completed.', Cake)
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'gender',
      title: 'Gender split',
      span: 4,
      defaultHidden: true,
      node: (
        <GlassPanel
          className="h-full"
          title="Gender split"
          description="As recorded on the staff record."
          tone="primary"
        >
          {gender.length ? (
            <BarList data={gender} format={formatNumber} measure="Staff by gender" />
          ) : (
            nothing('Gender not recorded', 'It is a field on the staff record.', UsersRound)
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'qualifications',
      title: 'Highest qualification',
      span: 4,
      defaultHidden: true,
      node: (
        <GlassPanel
          className="h-full"
          title="Highest qualification"
          description="Typed by hand, so near-spellings are folded together."
          tone="info"
        >
          {qualifications.length ? (
            <BarList data={qualifications} format={formatNumber} measure="Staff by qualification" />
          ) : (
            nothing(
              'No qualifications recorded',
              'It is a field on the staff record, under Qualifications.',
              BadgeCheck,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'blood',
      title: 'Blood groups',
      span: 4,
      defaultHidden: true,
      node: (
        <GlassPanel
          className="h-full"
          title="Blood groups"
          description="This is read quickly by someone who does not know the person, which is the reason for recording it."
          tone="destructive"
        >
          {blood.length ? (
            <BarList data={blood} format={formatNumber} measure="Staff by blood group" />
          ) : (
            nothing('No blood groups recorded', 'It is a field on the staff record.', TriangleAlert)
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'categories',
      title: 'Category',
      span: 4,
      defaultHidden: true,
      node: (
        <GlassPanel
          className="h-full"
          title="Category"
          description="As recorded for government reports."
          tone="neutral"
        >
          {categories.length ? (
            <BarList data={categories} format={formatNumber} measure="Staff by category" />
          ) : (
            nothing('No categories recorded', 'It is a field on the staff record.', UsersRound)
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'weekly',
      title: 'The last twelve weeks',
      span: 4,
      defaultHidden: true,
      node: (
        <GlassPanel
          className="h-full"
          title="The last twelve weeks"
          description="Joiners per week, oldest first."
          tone="success"
        >
          {analytics.weekly.some((point) => point.value > 0) ? (
            <ChartWell>
              <TrendArea data={analytics.weekly} format="number" measure="Joined" height={150} />
            </ChartWell>
          ) : (
            nothing('Nobody joined in the last twelve weeks', 'The chart fills in as staff are added.', CalendarClock)
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'absence-trend',
      title: 'Absences, day by day',
      span: 12,
      node: (
        <GlassPanel
          className="h-full"
          title="Absences, day by day"
          description={`Every day marked absent across the last ${attendance.days}, oldest first. A rate says whether the month was good; this says whether it was evenly good.`}
          tone="destructive"
          more={{ href: '/attendance/staff', label: 'Open the register' }}
        >
          {absenceTrend.some((point) => point.value > 0) ? (
            <ChartWell>
              <TrendArea data={absenceTrend} format="number" measure="Absent" height={170} />
            </ChartWell>
          ) : (
            nothing(
              'Nobody has been marked absent',
              attendance.marked === 0
                ? 'The staff register has not been marked in this window.'
                : 'Every marked day in the window was present, on leave or a holiday.',
              ClipboardList,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'leave-balances',
      title: 'The leave ledger',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="The leave ledger"
          description={
            leaveBook.year
              ? `Days still available across the establishment, for the ${leaveBook.year} leave year.`
              : 'Days still available across the establishment.'
          }
          tone={leaveBook.exhausted > 0 ? 'warning' : 'info'}
          more={{ href: '/staff/leave/balances', label: 'Open the balances' }}
        >
          {leaveBook.lines.length ? (
            <div className="space-y-4">
              <BarList
                data={leaveBook.lines.map((line) => ({
                  label: line.name,
                  value: Math.max(0, Math.round(line.available)),
                  hint: `${formatNumber(Math.round(line.availed))} of ${formatNumber(Math.round(line.entitled))} days taken`,
                }))}
                format={formatNumber}
                measure="Days available per leave type"
              />
              <div className="space-y-0.5 border-t border-border/50 pt-3">
                <StatRow
                  label="Staff with a ledger"
                  hint="Balances are generated for each policy, so anyone else has nothing to apply against"
                  value={formatNumber(leaveBook.onLedger)}
                  href="/settings/leave"
                />
                <StatRow
                  label="Have exhausted a type"
                  hint="Nothing left on a leave that counts against a quota"
                  value={formatNumber(leaveBook.exhausted)}
                  href="/staff/leave/balances"
                />
              </div>
            </div>
          ) : (
            nothing(
              'No balances have been generated',
              'Assign a leave policy and generate the year under Settings → Leave.',
              CalendarClock,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'leave-taken',
      title: 'Leave taken, by type',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Leave taken, by type"
          description="Days approved over the last twelve months."
          tone="primary"
          more={{ href: '/staff/leave', label: 'The leave register' }}
        >
          {leaveBook.takenByType.length ? (
            <div className="space-y-4">
              <ShareBar data={leaveBook.takenByType} format="number" measure="days" />
              <p className="border-t border-border/50 pt-3 text-sm text-muted-foreground">
                <span className="font-medium text-foreground">
                  {formatNumber(leaveBook.takenDays)}
                </span>{' '}
                days in all, across{' '}
                {formatNumber(leaveBook.takenByType.length)} type
                {leaveBook.takenByType.length === 1 ? '' : 's'}.
              </p>
            </div>
          ) : (
            nothing(
              'No leave has been approved',
              'The split appears as applications are decided.',
              CalendarClock,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'payroll',
      title: 'Whether payroll can run',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Whether payroll can run"
          description="Set the staff member&apos;s salary first. Then make the payslip. SchoolRadar skips staff with no salary set and gives no warning."
          tone={unpayable > 0 ? 'destructive' : 'success'}
          more={{ href: '/payroll', label: 'Open payroll' }}
        >
          <div className="space-y-4">
            <Meter
              label="Active staff with a salary structure"
              ratio={active > 0 ? payroll.onStructure / active : 0}
              caption={`${formatNumber(payroll.onStructure)} of ${formatNumber(active)} active staff`}
            />
            <div className="space-y-0.5 border-t border-border/50 pt-3">
              {payroll.latestCycle ? (
                <>
                  <StatRow
                    label={`Latest run — ${formatDate(payroll.latestCycle.month, 'MMM yyyy')}`}
                    hint={
                      cycleStatus === 'paid'
                        ? 'Paid and closed'
                        : cycleStatus === 'locked'
                          ? 'Locked, not yet marked paid'
                          : 'Still a draft — nothing has gone out'
                    }
                    value={`${formatNumber(payroll.latestCycle.staff)} payslips`}
                    href="/payroll"
                  />
                  <StatRow
                    label="Net in that run"
                    value={formatCurrency(payroll.latestCycle.net)}
                  />
                </>
              ) : (
                <StatRow
                  label="No payroll has ever been run"
                  hint="The first cycle is created from the payroll screen"
                  value="—"
                  href="/payroll"
                />
              )}
              <StatRow
                label="Loans still recovering"
                value={formatCurrency(payroll.loans.outstanding)}
                href="/payroll/loans"
              />
            </div>
          </div>
        </GlassPanel>
      ),
    },
    {
      id: 'statutory',
      title: 'Official and bank records',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Official and bank records"
          description="Each of these is read by someone outside the school — a government report, a transfer file, or an ambulance crew."
          tone={statutory.bank < active ? 'warning' : 'success'}
        >
          {active > 0 ? (
            /* Every row here is the same fraction — how much of the
               establishment holds this record — so each is drawn as that
               fraction rather than as a bare count beside a total the reader
               has to divide by. Seven bars of a common denominator also rank
               themselves, which is the whole question when a return is due. */
            <div className="space-y-3">
              <Meter
                label="Bank account and IFSC"
                ratio={statutory.bank / Math.max(1, active)}
                caption={`${formatNumber(statutory.bank)} of ${formatNumber(active)} — both halves, or the salary cannot be transferred`}
              />
              <Meter
                label="PAN"
                ratio={statutory.pan / Math.max(1, active)}
                caption={`${formatNumber(statutory.pan)} of ${formatNumber(active)} — deducted tax is filed against it`}
              />
              <Meter
                label="Aadhaar"
                ratio={statutory.aadhaar / Math.max(1, active)}
                caption={`${formatNumber(statutory.aadhaar)} of ${formatNumber(active)}`}
              />
              <div className="space-y-3 border-t border-border/50 pt-3">
                <Meter
                  label="PF number"
                  ratio={statutory.pf / Math.max(1, active)}
                  caption={`${formatNumber(statutory.pf)} of ${formatNumber(active)}`}
                />
                <Meter
                  label="ESI number"
                  ratio={statutory.esi / Math.max(1, active)}
                  caption={`${formatNumber(statutory.esi)} of ${formatNumber(active)}`}
                />
                <Meter
                  label="Emergency contact"
                  ratio={statutory.emergency / Math.max(1, active)}
                  caption={`${formatNumber(statutory.emergency)} of ${formatNumber(active)} — a name and a number that answers it`}
                />
                <Meter
                  label="An address on file"
                  ratio={statutory.address / Math.max(1, active)}
                  caption={`${formatNumber(statutory.address)} of ${formatNumber(active)}`}
                />
              </div>
            </div>
          ) : (
            nothing(
              'Nobody on the establishment yet',
              'These are filled in under Payroll & bank on the staff record.',
              ShieldCheck,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'documents',
      title: 'What is in the file drawer',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="What is in the file drawer"
          description="Scanned files attached to staff records, such as certificates, contracts and proofs of identity."
          tone={documents.none > 0 ? 'warning' : 'success'}
          more={{ href: '/staff', label: 'Open the directory' }}
        >
          {documents.total > 0 ? (
            <div className="space-y-4">
              <Meter
                label="Staff with at least one file"
                ratio={active > 0 ? documents.withAny / active : 0}
                caption={`${formatNumber(documents.withAny)} of ${formatNumber(active)} active staff · ${formatNumber(documents.total)} files in all`}
              />
              <div className="border-t border-border/50 pt-3">
                <BarList
                  data={documents.byType.map((row) => ({ label: row.label, value: row.value }))}
                  format={formatNumber}
                  measure="Files by kind"
                />
              </div>
              {documents.none > 0 && (
                <p className="border-t border-border/50 pt-3 text-sm text-muted-foreground">
                  <span className="font-medium text-foreground">
                    {formatNumber(documents.none)}
                  </span>{' '}
                  staff have nothing scanned in at all.
                </p>
              )}
            </div>
          ) : (
            nothing(
              'Nothing has been scanned in',
              'Files are uploaded from the Documents tab of a staff record.',
              FolderOpen,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'teaching',
      title: 'Who is carrying the timetable',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Who is carrying the timetable"
          description="See each teacher’s total periods per week across all subjects for the school year selected in the side menu."
          tone={teaching.unstaffed > 0 ? 'warning' : 'info'}
          more={{ href: '/academics/subject-teacher-mapping', label: 'Subject allocation' }}
        >
          <div className="space-y-4">
            <div className="space-y-0.5">
              <StatRow
                label="Staff teaching a subject"
                value={formatNumber(teaching.teaching)}
                href="/academics/subject-teacher-mapping/teacher"
              />
              <StatRow
                label="Subjects with no teacher against them"
                hint="Allocated to a class, not to a teacher"
                value={formatNumber(teaching.unstaffed)}
                href="/settings/class-subjects"
              />
              <StatRow
                label="Assistant class teachers"
                hint="The second pair of eyes on a section"
                value={formatNumber(teaching.assistants)}
                href="/settings/classes"
              />
            </div>
            {teaching.busiest.length ? (
              <div className="border-t border-border/50 pt-3">
                <RecordList
                  items={teaching.busiest.map((row) => ({
                    id: row.id,
                    title: row.name,
                    meta: [row.department, `${row.subjects} subject${row.subjects === 1 ? '' : 's'}`]
                      .filter(Boolean)
                      .join(' · '),
                    href: `/staff/${row.id}`,
                    trailing: (
                      <span className="text-sm font-medium tabular-nums">
                        {formatNumber(row.periods)}/wk
                      </span>
                    ),
                  }))}
                />
              </div>
            ) : (
              nothing(
                'No subjects have been allocated',
                'Map subjects to teachers under Academics and the load appears here.',
                BookOpen,
              )
            )}
          </div>
        </GlassPanel>
      ),
    },
    {
      id: 'anniversaries',
      title: 'Work anniversaries',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Work anniversaries"
          description="The next thirty days. Counted from the date of joining, so a first week does not appear."
          tone="success"
          more={{ href: '/staff/reports/joinees', label: 'The joinees report' }}
        >
          {anniversaries.length ? (
            <RecordList
              items={anniversaries.map((row) => ({
                id: row.id,
                title: row.name,
                meta: [row.designation, row.department].filter(Boolean).join(' · ') || undefined,
                href: `/staff/${row.id}`,
                trailing: (
                  <span className="flex items-center gap-2">
                    <Badge variant={row.years >= 10 ? 'success' : 'outline'}>
                      {row.years} yr{row.years === 1 ? '' : 's'}
                    </Badge>
                    <span className="text-xs text-muted-foreground">
                      {row.inDays === 0 ? 'Today' : row.inDays === 1 ? 'Tomorrow' : row.on}
                    </span>
                  </span>
                ),
              }))}
            />
          ) : (
            nothing(
              'No anniversaries in the next month',
              analytics.gaps.joiningDate > 0
                ? `${formatNumber(analytics.gaps.joiningDate)} staff have no date of joining recorded.`
                : 'Nobody completes a year in the window.',
              PartyPopper,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'contactable',
      title: 'How the staffroom can be reached',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="How the staffroom can be reached"
          description="Four separate routes. A school that can only reach people one way cannot reach them at all on the day that route fails."
          tone={unreachable > 0 ? 'warning' : 'success'}
          more={{ href: '/communication', label: 'Open communication' }}
        >
          {active > 0 ? (
            <div className="space-y-3">
              <Meter
                label="By telephone"
                ratio={reach.phone / active}
                caption={`${formatNumber(reach.phone)} of ${formatNumber(active)}`}
              />
              <Meter
                label="By email"
                ratio={reach.email / active}
                caption={`${formatNumber(reach.email)} of ${formatNumber(active)}`}
              />
              <Meter
                label="In the app"
                ratio={reach.login / active}
                caption={`${formatNumber(reach.login)} of ${formatNumber(active)} can sign in`}
              />
              <Meter
                label="On an identity card"
                ratio={reach.photo / active}
                caption={`${formatNumber(reach.photo)} of ${formatNumber(active)} have a photograph`}
              />
            </div>
          ) : (
            nothing('Nobody on the establishment yet', 'Add a staff record and the routes appear here.', AtSign)
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'inactive',
      title: 'Off the establishment',
      span: 4,
      defaultHidden: true,
      node: (
        <GlassPanel
          className="h-full"
          title="Off the establishment"
          description="Staff who left or were archived are counted here. The totals above cover active staff only."
          tone="neutral"
        >
          {inactive.total > 0 ? (
            <div className="space-y-4">
              <BarList
                data={inactive.byDepartment}
                format={formatNumber}
                measure="Inactive staff per department"
              />
              {inactive.recent.length > 0 && (
                <div className="border-t border-border/50 pt-3">
                  <RecordList
                    items={inactive.recent.map((row) => ({
                      id: row.id,
                      title: row.name,
                      meta: row.department ?? undefined,
                      href: `/staff/${row.id}`,
                      trailing: (
                        <span className="text-xs text-muted-foreground">
                          {row.on ? formatDate(row.on) : 'No leaving date'}
                        </span>
                      ),
                    }))}
                  />
                </div>
              )}
            </div>
          ) : (
            nothing('Nobody has come off the establishment', 'Every staff record is active.', Archive)
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'experience',
      title: 'Experience brought in',
      span: 4,
      defaultHidden: true,
      node: (
        <GlassPanel
          className="h-full"
          title="Experience brought in"
          description="Years worked elsewhere before joining this school, as entered in the staff record."
          tone="info"
        >
          {experience.length ? (
            <BarList data={experience} format={formatNumber} measure="Staff by prior experience" />
          ) : (
            nothing(
              'No prior experience recorded',
              'It is a field on the staff record, under Employment.',
              Briefcase,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'marital',
      title: 'Marital status',
      span: 4,
      defaultHidden: true,
      node: (
        <GlassPanel
          className="h-full"
          title="Marital status"
          description="As recorded on the record. It is used by the benefit rules your school applies."
          tone="primary"
        >
          {maritalStatus.length ? (
            <BarList data={maritalStatus} format={formatNumber} measure="Staff by marital status" />
          ) : (
            nothing('Marital status not recorded', 'It is a field on the staff record.', Heart)
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'religion',
      title: 'Religion',
      span: 4,
      defaultHidden: true,
      node: (
        <GlassPanel
          className="h-full"
          title="Religion"
          description="Typed by hand, so similar spellings are grouped together. Kept for government reports."
          tone="neutral"
        >
          {religion.length ? (
            <BarList data={religion} format={formatNumber} measure="Staff by religion" />
          ) : (
            nothing('Religion not recorded', 'It is a field on the staff record.', Church)
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'shifts',
      title: 'Work shifts',
      span: 4,
      defaultHidden: true,
      node: (
        <GlassPanel
          className="h-full"
          title="Work shifts"
          description="Who is in when. A school running two shifts has two staffrooms that never meet."
          tone="info"
        >
          {shifts.length ? (
            <BarList data={shifts} format={formatNumber} measure="Staff by work shift" />
          ) : (
            nothing('No shifts recorded', 'It is a field on the staff record, under Employment.', Clock)
          )}
        </GlassPanel>
      ),
    },
  ];

  return (
    <DashField>
      <PageHeader
        title="Staff dashboard"
        description="See staff numbers, how staff are grouped, today’s attendance and missing details."
        breadcrumbs={[{ label: 'Staff Room', href: '/staff' }, { label: 'Dashboard' }]}
      />
      <TaskCards
        label="Staff tasks"
        tasks={[
          { href: "/staff/new", title: "Add staff", description: "Enter details for a new staff member.", icon: BadgeCheck, primary: true },
          { href: "/staff", title: "Staff directory", description: "Find a staff member and open their record.", icon: UsersRound },
        ]}
      />

      <DashHero
        label="Staff on the establishment"
        value={formatNumber(active)}
        icon={BadgeCheck}
        tone="warning"
        caption={
          stats?.inactive
            ? `Active records. A further ${formatNumber(stats.inactive)} are inactive — relieved or archived — and are excluded from the breakdowns below.`
            : 'Active records, teaching and non-teaching together.'
        }
        facts={[
          { label: 'With a login', value: formatNumber(withLogin) },
          { label: 'In today', value: formatNumber(inToday) },
          { label: 'Joined this year', value: formatNumber(joinedThisYear) },
          { label: 'Exits in progress', value: formatNumber(exitsOpen) },
        ]}
      />

      {/**
       * A staffroom bigger than the page cap is worth saying out loud rather
       * than quietly under-reporting. Every derived panel below is a floor when
       * this shows; the hero's total comes from SQL and stays exact.
       */}
      {analytics.truncated && (
        <GlassPanel tone="warning">
          <p className="font-medium">This establishment is larger than the page can read in one go</p>
          <p className="text-sm text-muted-foreground">
            The totals above are exact. The panels below were computed from the first{' '}
            {formatNumber(analytics.establishment.length)} records and are a floor, not a count.
          </p>
        </GlassPanel>
      )}

      {lapsed > 0 && (
        <GlassPanel tone="destructive">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-medium">
                {formatNumber(lapsed)} contract{lapsed === 1 ? ' has' : 's have'} already lapsed
              </p>
              <p className="text-sm text-muted-foreground">
                These staff members are still on the list after their contracts ended.
              </p>
            </div>
            <Button asChild variant="outline">
              <Link href="/staff">
                <FileWarning className="size-4" aria-hidden />
                Review them
              </Link>
            </Button>
          </div>
        </GlassPanel>
      )}

      {unpayable > 0 && payroll.latestCycle !== null && (
        <GlassPanel tone="destructive">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-medium">
                {formatNumber(unpayable)} active staff have no salary structure
              </p>
              <p className="text-sm text-muted-foreground">
                Payroll skips these staff without a warning. Set up their salary to make a payslip.
              </p>
            </div>
            <Button asChild variant="outline">
              <Link href="/payroll/structures">
                <Wallet className="size-4" aria-hidden />
                Set their structures
              </Link>
            </Button>
          </div>
        </GlassPanel>
      )}

      {gapTotal > 0 && leave.unassigned > 0 && (
        <GlassPanel tone="warning">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-medium">
                {formatNumber(leave.unassigned)} staff are on no leave policy
              </p>
              <p className="text-sm text-muted-foreground">
                They cannot apply for leave at all — the Apply button refuses them rather than
                explaining why.
              </p>
            </div>
            <Button asChild variant="outline">
              <Link href="/settings/leave">
                <CalendarClock className="size-4" aria-hidden />
                Assign a policy
              </Link>
            </Button>
          </div>
        </GlassPanel>
      )}

      <ArrangeableDashboard storageKey="staff" widgets={widgets} saved={layout} />
    </DashField>
  );
}
