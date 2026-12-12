import {
  Bus,
  CakeSlice,
  CalendarClock,
  CalendarDays,
  ClipboardList,
  Droplet,
  GraduationCap,
  Home,
  IdCard,
  KeyRound,
  Landmark,
  Layers,
  LogOut,
  Phone,
  Sparkles,
  TriangleAlert,
  UserCheck,
  UserPlus,
  UserRoundX,
  Users,
} from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { ArrangeableDashboard, type ArrangeableWidget } from '@/components/dashboard/arrangeable';
import { BarList } from '@/components/dashboard/bar-list';
import { Donut } from '@/components/dashboard/donut';
import { ChartWell, DashField, GlassPanel, StatRow } from '@/components/dashboard/glass';
import { DashHero } from '@/components/dashboard/hero';
import { Meter } from '@/components/dashboard/meter';
import { MetricTile } from '@/components/dashboard/metric-tile';
import { DE_EMPHASIS, STATUS } from '@/components/dashboard/palette';
import { RecordList } from '@/components/dashboard/record-list';
import { ShareBar } from '@/components/dashboard/share-bar';
import { StatusSplit } from '@/components/dashboard/status-split';
import { TrendArea } from '@/components/dashboard/trend-area';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { getStudentsAnalytics } from '@/features/students/dashboard-analytics';
import { getDirectEnrolNotice } from '@/features/students/direct-enrol';
import { AddStudentButton } from '@/features/students/direct-enrol-dialog';
import { getDashboardLayout } from '@/features/dashboard/layout';
import { getAcademicYear } from '@/lib/academic-year';
import { requirePage } from '@/lib/auth/session';
import { formatDate, formatNumber, fullName } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import type { StudentsDashboard } from '@/types/database';

export const metadata: Metadata = { title: 'Students dashboard' };

/** A share as a whole percent, with nothing to divide by handled once. */
function percent(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 100) : 0;
}

/**
 * The roll, read rather than worked.
 *
 * `/students` is the worklist — filter to VII-B, open a child, come back. This
 * is the other question that gets asked of the same data and cannot be answered
 * by a paginated table: how big is the school, where is it concentrated, who is
 * not turning up, and what is missing from the records.
 *
 * The gaps panels are the part that earns its place. A student with no roll
 * number cannot appear on a printed register, one with no fee category is not
 * billed at all, and one with no guardian mobile cannot be told the school is
 * shut tomorrow — all three are invisible on a list screen, because a list shows
 * you the rows you asked for rather than the ones nobody has finished.
 *
 * Every panel is declared as a widget rather than placed in the markup, because
 * the arrangement belongs to the reader — see `arrangeable.tsx`. The consequence
 * for this file is that a panel may not decide it has nothing to say and vanish:
 * a widget that disappears when a school has published no section capacity
 * cannot be switched back on, and its absence reads as a missing feature rather
 * than a missing setting. So every one of them renders, and the empty ones say
 * what is missing and where to go and set it.
 */
export default async function StudentsDashboardPage() {
  await requirePage('students');
  const supabase = await createClient();

  const year = await getAcademicYear();
  const sessionId = year.selected?.id ?? null;

  const recentQuery = supabase
    .from('students')
    .select('id, first_name, last_name, admission_no, class_name, section, date_of_admission, created_at')
    .eq('status', 'active')
    .order('created_at', { ascending: false })
    .limit(6);

  const [statsResult, recentResult, analytics, layout, directEnrol] = await Promise.all([
    supabase.rpc('students_dashboard', { p_session_id: sessionId }),
    sessionId ? recentQuery.eq('academic_session_id', sessionId) : recentQuery,
    getStudentsAnalytics(sessionId),
    getDashboardLayout('students'),
    // Which door "Add student" opens. See `AddStudentButton`.
    getDirectEnrolNotice(),
  ]);

  const stats = statsResult.data as StudentsDashboard | null;
  const recent = recentResult.data ?? [];

  const total = stats?.total ?? 0;
  const exits = stats?.exits ?? {};
  const exitsOpen = (exits.requested ?? 0) + (exits.approved ?? 0);

  const gaps =
    (stats?.no_class ?? 0) + (stats?.no_roll_no ?? 0) + (stats?.unallocated_fee_category ?? 0);

  const admissions = stats?.admissions_by_month ?? [];
  const admittedThisYear = admissions.reduce((sum, point) => sum + point.value, 0);
  const closed = admissions.slice(0, -1);

  const {
    attendance,
    birthdays,
    classes,
    documents,
    formation,
    leave,
    reach,
    sections,
    transport,
  } = analytics;

  const unreachable = Math.max(0, total - reach.anyPhone);
  const overCapacity = sections.filter((row) => row.capacity !== null && row.strength > row.capacity);
  const emptySections = sections.filter((row) => row.strength === 0);

  /**
   * The gaps, ranked — but ranked inside two groups rather than across them.
   *
   * The groups fail differently. The first four stop a child being processed at
   * all: off every register, unbilled, unable to sign in. The second four leave
   * a record that works and cannot be printed or rung. One ranked list of all
   * eight would bury a single unbilled child under two hundred missing
   * photographs, which is the wrong way round.
   */
  const byCount = (a: { value: number }, b: { value: number }) => b.value - a.value;

  const blockingGaps = [
    {
      label: 'No class',
      hint: 'off every register',
      value: stats?.no_class ?? 0,
      href: '/students',
    },
    {
      label: 'No roll number',
      hint: 'cannot be printed',
      value: stats?.no_roll_no ?? 0,
      href: '/settings/classes',
    },
    {
      label: 'No fee category',
      hint: 'not billed at all',
      value: stats?.unallocated_fee_category ?? 0,
      href: '/fees/categories/assign',
    },
    {
      label: 'No login',
      hint: 'cannot reach the portal',
      value: Math.max(0, total - reach.login),
      href: '/settings/accounts',
    },
  ].sort(byCount);

  const recordGaps = [
    { label: 'No telephone', hint: 'no call, no SMS', value: unreachable, href: '/students' },
    { label: 'No date of birth', hint: 'no age proof', value: Math.max(0, total - reach.dob) },
    {
      label: 'No photograph',
      hint: 'blocks the ID card',
      value: Math.max(0, total - reach.photo),
      href: '/students/id-cards',
    },
    {
      label: 'No admission number',
      hint: 'nothing to quote',
      value: Math.max(0, total - reach.admissionNo),
    },
  ].sort(byCount);

  /**
   * The roll screen filters on the class NAME — `class=IV,V` is what its
   * multi-select writes and `.eq('class_name', …)` is what reads it. Linking on
   * the id instead produces a filter that matches nothing and an empty list
   * that reads as "no children in this class".
   */
  const classHref = (name: string) => `/students?class=${encodeURIComponent(name)}`;

  /**
   * What a panel shows when its answer is "none yet".
   *
   * A bare grey sentence in an otherwise full-height card reads as a panel that
   * failed rather than one with nothing to say, and half this page is empty for
   * a school that has just been set up. Every one of them gets the same framed
   * state, naming what would fill it.
   */
  const nothing = (title: string, description: string, icon = Users) => (
    <EmptyState icon={icon} title={title} description={description} className="py-8" />
  );

  /* ---------------------------------------------------------------------- */
  /* The widgets                                                             */
  /* ---------------------------------------------------------------------- */

  const widgets: ArrangeableWidget[] = [
    {
      id: 'intake',
      title: 'Admissions this year',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={0}
          label="Admissions this year"
          value={formatNumber(admittedThisYear)}
          icon={UserPlus}
          tone="primary"
          href="/admission"
          trend={closed.map((point) => point.value)}
          hint="By date of admission"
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
          value={attendance.presentRate !== null ? `${Math.round(attendance.presentRate * 100)}%` : '—'}
          icon={UserCheck}
          tone={
            attendance.presentRate === null
              ? 'neutral'
              : attendance.presentRate >= 0.9
                ? 'success'
                : attendance.presentRate >= 0.75
                  ? 'warning'
                  : 'destructive'
          }
          href="/attendance"
          hint={
            attendance.presentRate !== null
              ? `${formatNumber(attendance.counts.absent ?? 0)} absences across ${formatNumber(attendance.marked)} marked days`
              : 'The register has not been marked yet'
          }
        />
      ),
    },
    {
      id: 'gaps',
      title: 'Records with gaps',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={2}
          label="Records with gaps"
          value={formatNumber(gaps)}
          icon={TriangleAlert}
          tone={gaps > 0 ? 'warning' : 'success'}
          href="/students"
          hint={gaps > 0 ? 'Class, roll number or fee category' : 'Every record is complete'}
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
          icon={LogOut}
          tone={exitsOpen > 0 ? 'destructive' : 'neutral'}
          href="/students/exits"
          hint={
            exitsOpen > 0
              ? `${formatNumber(exits.requested ?? 0)} to approve · ${formatNumber(exits.approved ?? 0)} to issue`
              : 'Nothing waiting'
          }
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
          index={4}
          label="Reachable by telephone"
          value={total > 0 ? `${percent(reach.anyPhone, total)}%` : '—'}
          icon={Phone}
          tone={total === 0 ? 'neutral' : unreachable === 0 ? 'success' : 'warning'}
          href="/communication"
          hint={
            total === 0
              ? 'Nothing on the roll yet'
              : unreachable === 0
                ? 'Every child has a number against them'
                : `${formatNumber(unreachable)} families have no number at all`
          }
        />
      ),
    },
    {
      id: 'logins',
      title: 'Portal logins',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={5}
          label="Portal logins"
          value={total > 0 ? `${percent(stats?.with_login ?? 0, total)}%` : '—'}
          icon={KeyRound}
          tone={total === 0 ? 'neutral' : (stats?.with_login ?? 0) === total ? 'success' : 'info'}
          href="/settings/accounts"
          hint={`${formatNumber(stats?.with_login ?? 0)} of ${formatNumber(total)} can reach the portal`}
        />
      ),
    },
    {
      id: 'bus',
      title: 'On the school bus',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={6}
          label="On the school bus"
          value={formatNumber(transport.riders)}
          icon={Bus}
          tone={transport.riders > 0 ? 'info' : 'neutral'}
          href="/transport/assign"
          hint={
            transport.riders > 0
              ? `${percent(transport.riders, total)}% of the roll rides`
              : 'Nobody is assigned to a stop'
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
          value={total > 0 ? `${percent(reach.photo, total)}%` : '—'}
          icon={IdCard}
          tone={total === 0 ? 'neutral' : reach.photo === total ? 'success' : 'warning'}
          href="/students/id-cards"
          hint={
            total > 0 && reach.photo < total
              ? `${formatNumber(total - reach.photo)} cannot be printed on an ID card`
              : 'Every card can be printed'
          }
        />
      ),
    },

    {
      id: 'byclass',
      title: 'Strength by class',
      span: 8,
      node: (
        <GlassPanel
          className="h-full"
          title="Strength by class"
          description="This list is in class order. Staff use it to move students to the next step."
          tone="success"
          more={{ href: '/students', label: 'Open the roll' }}
        >
          {stats?.by_class.length ? (
            <BarList
              data={stats.by_class.map((row) => ({
                label: row.name,
                value: row.value,
                // Linked by name, because that is what the roll's filter reads.
                // A row with no id is a child whose class was recorded as free
                // text and never resolved — it still counts, it just has
                // nowhere to send you.
                href: row.id ? classHref(row.name) : undefined,
              }))}
              format={formatNumber}
              measure="Students per class"
            />
          ) : (
            nothing(
              'No students on the roll yet',
              'Add a student, or confirm an admission, and the class breakdown appears here.',
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'gender',
      title: 'Gender split',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Gender split"
          description="As recorded on each child's record."
          tone="info"
        >
          {stats?.by_gender.length ? (
            <ShareBar data={stats.by_gender} format="number" measure="students" />
          ) : (
            nothing('Nothing on the roll to split yet', 'Gender is taken from the student record.')
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'missing',
      title: 'What the records are missing',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="What the records are missing"
          description="Each of these makes a child invisible to something."
          tone="warning"
        >
          {/* Bars rather than a column of figures. Eight counts read as eight
              separate facts; against a common baseline they answer the question
              actually being asked of this panel — which gap to go and close
              first. Red for the four that block a child outright, amber for the
              four that only spoil a printout. */}
          <div className="space-y-3">
            <BarList
              data={blockingGaps}
              format={formatNumber}
              measure="Children blocked by a missing field"
              slot={STATUS.critical}
            />
            <div className="border-t border-border/50 pt-3">
              <BarList
                data={recordGaps}
                format={formatNumber}
                measure="Children whose record is incomplete"
                slot={STATUS.warning}
              />
            </div>
          </div>
        </GlassPanel>
      ),
    },
    {
      id: 'trend',
      title: 'Admissions through the year',
      span: 8,
      node: (
        <GlassPanel
          className="h-full"
          title="Admissions through the year"
          description="By the date each child was admitted, not the date the record was entered."
          tone="primary"
        >
          {admissions.some((point) => point.value > 0) ? (
            <ChartWell>
              <TrendArea data={admissions} format="number" measure="Admissions" />
            </ChartWell>
          ) : (
            nothing(
              'Nothing to plot yet',
              'No admission dates have been recorded, so there is no shape to the year.',
              CalendarDays,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'attendance',
      title: 'The last thirty days',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title={`The last ${attendance.days} days`}
          description="Every register row written in the window, by what it said."
          tone={attendance.presentRate !== null && attendance.presentRate < 0.85 ? 'warning' : 'success'}
          more={{ href: '/attendance', label: 'Open the register' }}
        >
          {attendance.marked > 0 ? (
            <div className="space-y-4">
              <StatusSplit counts={attendance.counts} />
              <div className="space-y-0.5 border-t border-border/50 pt-3">
                <StatRow
                  label="Present or late"
                  hint="Out of the days the person was expected, not counting holidays"
                  value={
                    attendance.presentRate !== null
                      ? `${Math.round(attendance.presentRate * 100)}%`
                      : '—'
                  }
                />
                <StatRow label="On approved leave today" value={formatNumber(leave.outToday)} />
              </div>
            </div>
          ) : (
            nothing(
              'The register is empty',
              'Mark a day of attendance and the month takes shape here.',
              CalendarClock,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'leave',
      title: 'Leave applications',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Leave applications"
          description="What class teachers have been asked to decide."
          tone={leave.pending > 0 ? 'warning' : 'success'}
          more={{ href: '/students/leave', label: 'Open the list' }}
        >
          <div className="space-y-0.5">
            <StatRow
              label="Waiting on a decision"
              hint="Each one is a parent waiting for an answer"
              value={formatNumber(leave.pending)}
              href="/students/leave/approvals"
            />
            <StatRow label="Out on leave today" value={formatNumber(leave.outToday)} />
            <div className="border-t border-border/50 pt-2">
              <StatRow
                label="Decided in thirty days"
                hint="What the class teachers have actually worked through"
                value={formatNumber(leave.decidedThisMonth)}
              />
              <StatRow
                label="Sections without a class teacher"
                hint="Applications from these reach no one"
                value={formatNumber(analytics.sectionsWithoutTeacher)}
                href="/settings/classes"
              />
            </div>
          </div>
        </GlassPanel>
      ),
    },
    {
      id: 'absentees',
      title: 'Missing the most school',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Missing the most school"
          description={`Absences over the last ${attendance.days} days, worst first.${
            attendance.partial ? ' Read from a capped sample, so these are a floor.' : ''
          }`}
          tone="destructive"
          more={{ href: '/attendance/reports', label: 'Attendance reports' }}
        >
          {attendance.chronic.length ? (
            <RecordList
              items={attendance.chronic.map((row) => ({
                id: row.id,
                title: row.name,
                meta: row.className ?? 'No class assigned',
                href: `/students/${row.id}`,
                trailing: (
                  <Badge variant={row.absences >= 10 ? 'destructive' : 'outline'}>
                    {formatNumber(row.absences)} days
                  </Badge>
                ),
              }))}
            />
          ) : (
            nothing(
              'Nobody has missed a day',
              'Children with repeated absences are named here as the register fills in.',
              UserCheck,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'sections',
      title: 'Section loading',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Section loading"
          description="Strength against the capacity each section declares. The fullest first."
          tone="info"
          more={{ href: '/settings/classes', label: 'Classes and sections' }}
        >
          {sections.length ? (
            <div className="space-y-4">
              <BarList
                data={[...sections]
                  .sort((a, b) => b.strength - a.strength)
                  .slice(0, 10)
                  .map((row) => ({
                    label: row.name,
                    value: row.strength,
                    hint: row.capacity
                      ? `of ${formatNumber(row.capacity)} seats${row.strength > row.capacity ? ' · over' : ''}`
                      : 'No capacity set',
                  }))}
                format={formatNumber}
                measure="Students per section"
              />
              <div className="space-y-0.5 border-t border-border/50 pt-3">
                <StatRow
                  label="Over their capacity"
                  hint="More children than the section declares seats"
                  value={formatNumber(overCapacity.length)}
                />
                <StatRow label="With nobody in them" value={formatNumber(emptySections.length)} />
                <StatRow
                  label="Without a class teacher"
                  hint="Leave applications from these sections reach no one"
                  value={formatNumber(analytics.sectionsWithoutTeacher)}
                  href="/settings/classes"
                />
                <StatRow
                  label="Children on no section"
                  hint="On a class, but not in one of its sections"
                  value={formatNumber(analytics.unsectioned)}
                  href="/students"
                />
              </div>
            </div>
          ) : (
            nothing(
              'No sections declared',
              'Add sections under each class and this becomes the loading chart.',
              Layers,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'capacity',
      title: 'Class capacity',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Class capacity"
          description="Strength as a share of the seats each class publishes."
          tone="warning"
          more={{ href: '/settings/classes', label: 'Set class capacity' }}
        >
          {classes.some((row) => row.capacity !== null) ? (
            <BarList
              data={classes
                .filter((row) => row.capacity !== null)
                .map((row) => ({
                  label: row.name,
                  value: Math.round((row.fill ?? 0) * 100),
                  hint: `${formatNumber(row.strength)} of ${formatNumber(row.capacity!)}`,
                  href: row.id ? classHref(row.name) : undefined,
                }))}
              format={(value) => `${value}%`}
              measure="Capacity filled by class"
            />
          ) : (
            <EmptyState
              icon={Layers}
              title="No capacity published"
              description="Set how many students the class can take. Then this list will show applications above that limit."
              className="py-8"
            />
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'birthdays',
      title: 'Birthdays coming up',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Birthdays coming up"
          description="The next thirty days, soonest first."
          tone="success"
        >
          {birthdays.length ? (
            <RecordList
              items={birthdays.map((row) => ({
                id: row.id,
                title: row.name,
                meta: [row.className, row.turning ? `turning ${row.turning}` : null]
                  .filter(Boolean)
                  .join(' · '),
                href: `/students/${row.id}`,
                trailing: (
                  <span className="text-xs text-muted-foreground">
                    {row.inDays === 0 ? 'Today' : row.inDays === 1 ? 'Tomorrow' : formatDate(row.on, 'dd MMM')}
                  </span>
                ),
              }))}
            />
          ) : (
            nothing(
              'No birthdays in the next month',
              'Dates of birth on the student record are what fill this.',
              CakeSlice,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'ages',
      title: 'Age profile',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Age profile"
          description={
            analytics.medianAge !== null
              ? `In bands rather than years. The middle child is ${analytics.medianAge}.`
              : 'In bands rather than years.'
          }
          tone="primary"
        >
          {analytics.ages.length ? (
            <BarList
              data={analytics.ages.map((row) => ({ label: row.label, value: row.value }))}
              format={formatNumber}
              measure="Students per age band"
            />
          ) : (
            nothing('No dates of birth recorded', 'Age is derived from the date of birth on the record.')
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'houses',
      title: 'House strength',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="House strength"
          description="What each house has to field on sports day."
          tone="info"
          more={{ href: '/settings/houses', label: 'Manage houses' }}
        >
          {analytics.houses.length ? (
            <div className="space-y-4">
              {/* The unallocated are a slice rather than a footnote. A bar drawn
                  from the allocated children alone shows one house filling the
                  whole width when fourteen of a hundred and thirty-eight are in
                  it, which reads as "everybody is in Ruby". */}
              <ShareBar
                data={[
                  ...analytics.houses.map((row) => ({ name: row.name, value: row.value })),
                  ...(analytics.housesUnassigned > 0
                    ? [{ name: 'In no house', value: analytics.housesUnassigned }]
                    : []),
                ]}
                format="number"
                measure="students"
                preserveOrder
              />
              {analytics.housesUnassigned > 0 && (
                <div className="border-t border-border/50 pt-3">
                  <StatRow
                    label="In no house"
                    hint="Left out of every inter-house event"
                    value={formatNumber(analytics.housesUnassigned)}
                    href="/settings/houses"
                  />
                </div>
              )}
            </div>
          ) : (
            <EmptyState
              icon={Home}
              title="No houses set up"
              description="Name the school's houses, and the students are divided between them here."
              className="py-8"
            />
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'documents',
      title: 'Document compliance',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Document compliance"
          description="Across the document checklist each class asks for."
          tone="warning"
          more={{ href: '/settings/student-documents', label: 'The checklist' }}
        >
          {documents.applicable > 0 ? (
            <div className="space-y-4">
              <Meter
                label="Collected, of everything asked for"
                ratio={documents.collected / Math.max(1, documents.applicable)}
                caption={`${formatNumber(documents.collected)} of ${formatNumber(documents.applicable)} document lines`}
              />
              <div className="border-t border-border/50 pt-3">
                {/* Ranked rather than listed. These four are not slices of one
                    pie — a document can be expiring and on soft copy at once —
                    so they get bars off a common baseline, which compares them
                    without claiming they add up to anything. */}
                <BarList
                  data={[
                    { label: 'Still missing', value: documents.missing, slot: STATUS.critical },
                    {
                      label: 'Expired',
                      value: documents.expired,
                      hint: 'no longer valid',
                      slot: STATUS.serious,
                    },
                    {
                      label: 'Expiring soon',
                      value: documents.expiringSoon,
                      hint: 'valid, not for long',
                      slot: STATUS.warning,
                    },
                    {
                      label: 'Soft copy only',
                      value: documents.softCopy,
                      hint: 'seen, not filed',
                      slot: DE_EMPHASIS,
                    },
                  ]}
                  format={formatNumber}
                  measure="Document lines by what is wrong with them"
                />
              </div>
              {documents.worst.length > 0 && (
                <div className="border-t border-border/50 pt-3">
                  <BarList
                    data={documents.worst.map((row) => ({ label: row.label, value: row.value }))}
                    format={formatNumber}
                    measure="Children missing each document"
                  />
                </div>
              )}
            </div>
          ) : (
            <EmptyState
              icon={ClipboardList}
              title="No checklist in use"
              description="Name the documents each class must produce and they are tracked from here."
              className="py-8"
            />
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'formation',
      title: 'How the roll was formed',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="How the roll was formed"
          description="Admitted into this year, or promoted into it."
          tone="primary"
          more={{ href: '/settings/promotion', label: 'Promotion' }}
        >
          {total > 0 ? (
            <div className="space-y-4">
              <ShareBar
                data={[
                  { name: 'Admitted', value: formation.admitted },
                  { name: 'Promoted in', value: formation.promoted },
                ]}
                format="number"
                measure="students"
                preserveOrder
              />
              <div className="space-y-0.5 border-t border-border/50 pt-3">
                <StatRow
                  label="Moved up with conditions"
                  hint="On a condition someone agreed to check"
                  value={formatNumber(formation.provisional)}
                />
                <StatRow
                  label="Condition still open"
                  hint="Conditions still open"
                  value={formatNumber(formation.provisionalOpen)}
                  href="/settings/promotion"
                />
              </div>
            </div>
          ) : (
            nothing('Nothing on the roll yet', 'This splits the year between new children and promoted ones.')
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'categories',
      title: 'Fee categories',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Fee categories"
          description="Not allocated is not the same as General. It means the student is not billed at all."
          tone="warning"
          more={{ href: '/fees/categories/assign', label: 'Allocate categories' }}
        >
          {analytics.categories.length ? (
            <ShareBar
              data={analytics.categories.map((row) => ({ name: row.name, value: row.value }))}
              format="number"
              measure="students"
            />
          ) : (
            <EmptyState
              icon={Landmark}
              title="No fee categories"
              description="Create the categories the school bills against, and the students are divided between them here."
              className="py-8"
            />
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'transport',
      title: 'On the bus',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="On the bus"
          description="Children with a live stop against them."
          tone="info"
          more={{ href: '/transport/assign', label: 'Assign students' }}
        >
          {transport.riders > 0 ? (
            <div className="space-y-4">
              <Meter
                label="Share of students who travel by bus"
                ratio={transport.riders / Math.max(1, total)}
                caption={`${formatNumber(transport.riders)} of ${formatNumber(total)} children`}
              />
              {/* The three legs partition the riders exactly, and the figure
                  that leads is the one that sizes the fleet: a child riding
                  both ways occupies a seat on two runs, a one-way rider on one.
                  A ring, because that headline sits in the hole. */}
              <div className="border-t border-border/50 pt-3">
                <Donut
                  size={132}
                  segments={[
                    { label: 'Both ways', value: transport.both },
                    { label: 'Pick-up only', value: transport.pickup },
                    { label: 'Drop only', value: transport.drop },
                  ]}
                  /* Against the legs' own total, not `riders`. A child with a
                     separate pickup row and drop row counts once as a rider and
                     twice here, and a centre reading divided by `riders` would
                     then disagree with the arcs drawn around it. */
                  centre={`${percent(
                    transport.both,
                    transport.both + transport.pickup + transport.drop,
                  )}%`}
                  caption="Ride both ways"
                  format={formatNumber}
                />
              </div>
            </div>
          ) : (
            <EmptyState
              icon={Bus}
              title="Nobody is on a route"
              description="Assign a child to a stop and the transport load lands here."
              className="py-8"
            />
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'siblings',
      title: 'Families and logins',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Families and logins"
          description="What one message to a family actually reaches."
          tone="info"
          more={{ href: '/settings/accounts', label: 'Portal accounts' }}
        >
          {/* Each route as coverage of the whole roll, because that is what the
              panel is for: "who does one message reach" is a share, and three
              raw counts beside a total make the reader do the division. The
              sibling count stays a figure — it is a property of the families,
              not a route anything is sent down. */}
          <div className="space-y-3">
            <Meter
              label="Reachable by telephone"
              ratio={reach.anyPhone / Math.max(1, total)}
              caption={`${formatNumber(reach.anyPhone)} of ${formatNumber(total)} children — call or SMS`}
            />
            <Meter
              label="With a portal login"
              ratio={reach.login / Math.max(1, total)}
              caption={`${formatNumber(reach.login)} of ${formatNumber(total)} can sign in`}
            />
            <Meter
              label="With an email address"
              ratio={reach.email / Math.max(1, total)}
              caption={`${formatNumber(reach.email)} of ${formatNumber(total)} — the only route that carries an attachment`}
            />
            <div className="border-t border-border/50 pt-2">
              <StatRow
                label="Children with a sibling here"
                hint="One family, more than one fee bill"
                value={formatNumber(stats?.siblings ?? 0)}
              />
            </div>
          </div>
        </GlassPanel>
      ),
    },
    {
      id: 'leaving',
      title: 'Leaving the school',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Leaving the school"
          description="The most recent exits, whatever stage they have reached."
          tone={exitsOpen > 0 ? 'destructive' : 'neutral'}
          more={{ href: '/students/exits', label: 'The exit register' }}
        >
          {analytics.exits.length ? (
            <div className="space-y-4">
              <RecordList
                items={analytics.exits.map((row) => ({
                  id: row.id,
                  title: row.name,
                  meta: [row.className, row.reason, formatDate(row.leavingDate)]
                    .filter(Boolean)
                    .join(' · '),
                  href: `/students/exits/${row.id}`,
                  trailing: (
                    <Badge variant={row.status === 'issued' ? 'secondary' : 'outline'}>
                      {row.status === 'requested'
                        ? 'To approve'
                        : row.status === 'approved'
                          ? 'To issue'
                          : row.status === 'issued'
                            ? 'Issued'
                            : 'Rejected'}
                    </Badge>
                  ),
                }))}
              />
              {/* A breakdown, and deliberately NOT a funnel.
                  `students_dashboard` aggregates these with `group by status`,
                  so they are the register's CURRENT states and are mutually
                  exclusive — an issued certificate has left `requested`
                  entirely. A funnel would draw each one as a share of the row
                  above and invite exactly the wrong reading, that one in four
                  applications is stuck at approval. In lifecycle order rather
                  than ranked, because the order is what says which end of the
                  register the work has piled up at. */}
              <div className="border-t border-border/50 pt-3">
                <ShareBar
                  data={[
                    { name: 'Waiting on approval', value: exits.requested ?? 0 },
                    { name: 'Approved, not issued', value: exits.approved ?? 0 },
                    { name: 'Certificates issued', value: exits.issued ?? 0 },
                    { name: 'Rejected', value: exits.rejected ?? 0 },
                  ]}
                  format="number"
                  measure="exits"
                  preserveOrder
                />
              </div>
            </div>
          ) : (
            nothing(
              'Nobody has left',
              'Exit requests and the certificates that close them are listed here.',
              LogOut,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'recent',
      title: 'Newest on the roll',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Newest on the roll"
          description="Most recently created records, newest first."
          tone="success"
          more={{ href: '/students', label: 'View every student' }}
        >
          {recent.length === 0 ? (
            nothing('Nothing on the roll yet', 'New students appear here as they are added.', UserPlus)
          ) : (
            <RecordList
              items={recent.map((student) => ({
                id: student.id,
                title: fullName(student.first_name, student.last_name),
                meta: [
                  student.admission_no,
                  [student.class_name, student.section].filter(Boolean).join(' '),
                ]
                  .filter(Boolean)
                  .join(' · '),
                href: `/students/${student.id}`,
                trailing: (
                  <span className="text-xs text-muted-foreground">
                    {formatDate(student.date_of_admission ?? student.created_at)}
                  </span>
                ),
              }))}
            />
          )}
        </GlassPanel>
      ),
    },

    /* Off by default — real questions, but not the ones asked every morning. */
    {
      id: 'weekly',
      title: 'The last twelve weeks',
      span: 8,
      defaultHidden: true,
      node: (
        <GlassPanel
          className="h-full"
          title="The last twelve weeks"
          description="At the start of an academic year, a monthly chart is too wide to be useful. A busy two-week period will not be visible on it."
          tone="info"
        >
          {analytics.weekly.some((point) => point.value > 0) ? (
            <ChartWell>
              <TrendArea data={analytics.weekly} format="number" measure="Admissions" />
            </ChartWell>
          ) : (
            nothing('No admissions in twelve weeks', 'Nothing has joined over that span.', CalendarDays)
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'inactive',
      title: 'Why children left',
      span: 4,
      defaultHidden: true,
      node: (
        <GlassPanel
          className="h-full"
          title="Why children left"
          description="Inactive records of this year, by the reason given. None of them count anywhere else on this page."
          tone="neutral"
        >
          {analytics.inactive.length ? (
            <BarList
              data={analytics.inactive.map((row) => ({ label: row.label, value: row.value }))}
              format={formatNumber}
              measure="Inactive students by reason"
            />
          ) : (
            nothing(
              'Nobody has been made inactive',
              `All ${formatNumber(stats?.inactive ?? 0)} inactive records carry no reason.`,
              UserRoundX,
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
          description="Different spellings grouped together, because the same answer may have been typed in several ways."
          tone="destructive"
        >
          {analytics.blood.length ? (
            <BarList
              data={analytics.blood.map((row) => ({ label: row.label, value: row.value }))}
              format={formatNumber}
              measure="Students per blood group"
            />
          ) : (
            nothing('No blood groups recorded', 'The field on the student record is what fills this.', Droplet)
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
          description="As recorded on the student record. Most government reports ask for it."
          tone="neutral"
        >
          {analytics.religion.length ? (
            <BarList
              data={analytics.religion.map((row) => ({ label: row.label, value: row.value }))}
              format={formatNumber}
              measure="Students per religion"
            />
          ) : (
            nothing('Nothing recorded', 'The field on the student record is what fills this.', Sparkles)
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'classcount',
      title: 'Classes and sections',
      span: 4,
      defaultHidden: true,
      node: (
        <GlassPanel
          className="h-full"
          title="Classes and sections"
          description="The shape of the year, before any child is in it."
          tone="primary"
          more={{ href: '/settings/classes', label: 'Classes and sections' }}
        >
          <div className="space-y-0.5">
            <StatRow
              label="Classes holding children"
              value={`${formatNumber(classes.filter((row) => row.strength > 0).length)} of ${formatNumber(classes.length)}`}
            />
            <StatRow
              label="Sections holding children"
              value={`${formatNumber(sections.filter((row) => row.strength > 0).length)} of ${formatNumber(sections.length)}`}
            />
            <StatRow
              label="Average section size"
              value={
                sections.length
                  ? formatNumber(
                      Math.round(sections.reduce((sum, row) => sum + row.strength, 0) / sections.length),
                    )
                  : '—'
              }
            />
            <div className="border-t border-border/50 pt-2">
              <StatRow
                label="Classes with no capacity published"
                hint="Nothing to measure the intake against"
                value={formatNumber(classes.filter((row) => row.capacity === null).length)}
                href="/settings/classes"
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
        title="Students dashboard"
        description={`The shape of the roll${year.selected ? ` in ${year.selected.name}` : ''} — where it sits, how it grew, who is missing school, and what is missing from the records.`}
        breadcrumbs={[{ label: 'Student Hub', href: '/students' }, { label: 'Dashboard' }]}
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/students">All students</Link>
            </Button>
            <AddStudentButton notice={directEnrol}>Add student</AddStudentButton>
          </>
        }
      />

      <DashHero
        label={`On the roll${year.selected ? ` · ${year.selected.name}` : ''}`}
        value={formatNumber(total)}
        icon={Users}
        tone="success"
        caption={
          stats?.inactive
            ? `Active students, not yet promoted. A further ${formatNumber(stats.inactive)} records are inactive and excluded from every figure on this page.`
            : 'Active students, not yet promoted out of this year.'
        }
        facts={[
          { label: 'With a login', value: formatNumber(stats?.with_login ?? 0) },
          { label: 'Admitted this year', value: formatNumber(admittedThisYear) },
          { label: 'Siblings on the roll', value: formatNumber(stats?.siblings ?? 0) },
          { label: 'Exits in progress', value: formatNumber(exitsOpen) },
        ]}
      />

      {/**
       * A roll bigger than the page cap is worth saying out loud rather than
       * quietly under-reporting. Every derived panel below is a floor when this
       * shows; the hero's total comes from SQL and stays exact.
       */}
      {analytics.truncated && (
        <GlassPanel tone="warning">
          <p className="font-medium">This roll is larger than the page can read in one go</p>
          <p className="text-sm text-muted-foreground">
            The totals above are exact. The panels below were computed from the first{' '}
            {formatNumber(analytics.roll.length)} records and are a floor, not a count.
          </p>
        </GlassPanel>
      )}

      {formation.provisionalOpen > 0 && (
        <GlassPanel tone="destructive">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-medium">
                {formatNumber(formation.provisionalOpen)} provisional promotions have never been cleared
              </p>
              <p className="text-sm text-muted-foreground">
                Each one is a child moved up on a condition that someone agreed to check and has not.
              </p>
            </div>
            <Button asChild variant="outline">
              <Link href="/settings/promotion">
                <GraduationCap className="size-4" aria-hidden />
                Review them
              </Link>
            </Button>
          </div>
        </GlassPanel>
      )}

      <ArrangeableDashboard storageKey="students" widgets={widgets} saved={layout} />
    </DashField>
  );
}
