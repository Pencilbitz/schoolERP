import {
  CalendarClock,
  CalendarDays,
  CalendarOff,
  ClipboardList,
  Clock,
  Fingerprint,
  Percent,
  ScanLine,
  Sunrise,
  TriangleAlert,
  UserCheck,
  UserRoundX,
  Users,
} from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { ArrangeableDashboard, type ArrangeableWidget } from '@/components/dashboard/arrangeable';
import { BarList } from '@/components/dashboard/bar-list';
import { ChartWell, DashField, GlassPanel, StatRow } from '@/components/dashboard/glass';
import { DashHero } from '@/components/dashboard/hero';
import { Meter } from '@/components/dashboard/meter';
import { Donut } from '@/components/dashboard/donut';
import { MetricTile } from '@/components/dashboard/metric-tile';
import { DE_EMPHASIS, STATUS } from '@/components/dashboard/palette';
import { RecordList } from '@/components/dashboard/record-list';
import { ShareBar } from '@/components/dashboard/share-bar';
import { StatusSplit } from '@/components/dashboard/status-split';
import { TrendArea } from '@/components/dashboard/trend-area';
import { PageHeader } from '@/components/shared/page-header';
import { TaskCards } from '@/components/shared/task-cards';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { todayPresentDays } from '@/features/attendance/dashboard-credit';
import { getAttendanceAnalytics } from '@/features/attendance/dashboard-analytics';
import { formatDays } from '@/features/attendance/status-types';
import { getDashboardLayout } from '@/features/dashboard/layout';
import { getAcademicYear } from '@/lib/academic-year';
import { canView } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { formatDate, formatNumber, titleCase } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import type { AttendanceDashboard } from '@/types/database';

export const metadata: Metadata = { title: 'Attendance dashboard' };

/**
 * Who is in today, and how the term has been running.
 *
 * ── The one number this page leads with ─────────────────────────────────────
 * Present rate, not present count. A count of 812 means nothing without the roll
 * beside it, and the roll changes across the year, so the count and the rate move
 * for different reasons. The rate counts LATE as present — a child who arrived at
 * 09:20 was in school, and a figure that says otherwise is measuring punctuality
 * while claiming to measure attendance.
 *
 * ── Why "marked" is a separate figure ──────────────────────────────────────
 * An unmarked register and a register full of absences are the same shape in the
 * data and opposite in meaning. So the page states how much of the roll has been
 * marked at all, before it states anything about who was in.
 *
 * ── Why the blank registers are the loudest thing here ─────────────────────
 * Everything else on this page is a fact about a register somebody filled in.
 * A register nobody filled in produces no rows, no absences and no bar — it is
 * invisible in exactly the way that matters, and at half past nine the only
 * question worth answering is which class has not been taken. So it is a banner
 * above the grid, a tile, and a panel that names them.
 *
 * ── Why every panel renders even when empty ────────────────────────────────
 * The arrangement belongs to the reader (see `arrangeable.tsx`), and a panel
 * that decides it has nothing to say and disappears cannot be switched back on.
 * Its absence then reads as a missing feature rather than a missing setting. So
 * every widget renders, and the empty ones name what would fill them.
 */
export default async function AttendanceDashboardPage() {
  const session = await requirePage('attendance');
  const supabase = await createClient();

  const year = await getAcademicYear();
  const sessionId = year.selected?.id ?? null;

  const [statsResult, analytics, layout] = await Promise.all([
    supabase.rpc('attendance_dashboard', { p_session_id: sessionId }),
    getAttendanceAnalytics(sessionId),
    getDashboardLayout('attendance'),
  ]);

  const stats = statsResult.data as AttendanceDashboard | null;

  const today = stats?.today ?? {};
  const roll = stats?.roll ?? 0;
  const marked = stats?.marked_today ?? 0;

  // Holidays are not absences, so they leave the denominator rather than being
  // counted as either.
  const reckonable = marked - (today.holiday ?? 0);
  // Days, not rows: a half-day status counts half (0630).
  const present = todayPresentDays(stats);
  const rate = reckonable > 0 ? (present / reckonable) * 100 : null;

  const byStatus = (Object.entries(today) as [keyof typeof today, number][])
    .filter(([, n]) => n > 0)
    .map(([status, n]) => ({ name: titleCase(status), value: n }));

  const trend = stats?.present_rate ?? [];
  const sections = stats?.today_by_section ?? [];
  const devices = stats?.devices ?? {};
  const source = stats?.today_by_source ?? {};

  /**
   * The window's rate, weighted by row rather than by day.
   *
   * Averaging the trend line's daily percentages is the tempting shortcut and
   * it is wrong: a morning when one section of six was marked would carry the
   * same weight as a full day of four hundred, and one such day near zero drags
   * the term's figure twenty points. The counts behind this are head counts —
   * see `windowStatusCounts` — so the honest version costs no more than the
   * misleading one.
   */
  const windowRate = analytics.counts.rate === null ? null : analytics.counts.rate * 100;

  const blank = analytics.blank;
  const partial = analytics.partial;
  // A register on leave on the school calendar today has nothing to take, so it
  // is neither blank nor finished: it leaves today's count altogether.
  const onLeaveRegisters = analytics.onLeaveRegisters;
  const due = analytics.registers.length - onLeaveRegisters.length;
  const finished = Math.max(0, due - blank.length - partial.length);
  const leaveNote =
    onLeaveRegisters.length > 0 ? (
      <p className="rounded-md border border-border/60 bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
        On leave on the school calendar today, so no register to take:{' '}
        {onLeaveRegisters
          .slice(0, 6)
          .map((entry) => `${entry.key} (${entry.leave})`)
          .join(', ')}
        {onLeaveRegisters.length > 6
          ? `, and ${formatNumber(onLeaveRegisters.length - 6)} more`
          : ''}
        .
      </p>
    ) : null;

  // Gated on `staff`, not `attendance` — the same split the sidebar makes. A
  // class teacher who marks the children's register has no business reading the
  // staffroom's arrival times.
  const canReadStaff = canView({ role: session.role, permissions: session.permissions }, 'staff');

  /**
   * What a panel shows when its answer is "none yet".
   *
   * A bare grey sentence in an otherwise full-height card reads as a panel that
   * failed rather than one with nothing to say, and half this page is empty on
   * a morning before the first register is taken.
   */
  const nothing = (title: string, description: string, icon = ClipboardList) => (
    <EmptyState icon={icon} title={title} description={description} className="py-8" />
  );

  /**
   * A link that opens the named register, not whichever class sorts first.
   *
   * By class NAME, because the name is what the register's own select writes
   * and what the counts on this page are grouped by. `/attendance` took no
   * search parameters at all until 2026-11-25 and seeded its class from
   * `classes[0]`, so every row in "Registers still to be taken" opened LKG with
   * its roll defaulted to present — one Save on that screen gave the wrong
   * class a fabricated full-attendance day while the class the reader clicked
   * stayed blank. The page validates both values against the year's classes
   * before it seeds anything.
   */
  const registerHref = (className: string, section: string | null) =>
    `/attendance?class=${encodeURIComponent(className)}${section ? `&section=${encodeURIComponent(section)}` : ''}`;

  const rateTone = (value: number | null) =>
    value === null ? 'neutral' : value >= 90 ? 'success' : value >= 75 ? 'warning' : 'destructive';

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
   * total. The rows, in order: 3·3·3·3 / 3·3·3·3 / 8·4 / 4·4·4 / 6·6 / 6·6 / 6·6 / 6·6.
   */
  const widgets: ArrangeableWidget[] = [
    {
      id: 'coverage',
      title: 'Register coverage',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={0}
          label="Register coverage"
          value={roll > 0 ? `${Math.round((marked / roll) * 100)}%` : '—'}
          icon={ClipboardList}
          tone={roll === 0 ? 'neutral' : marked >= roll ? 'success' : 'warning'}
          href="/attendance"
          hint={`${formatNumber(marked)} of ${formatNumber(roll)} on the roll`}
        />
      ),
    },
    {
      id: 'blank',
      title: 'Registers still blank',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={1}
          label="Registers still blank"
          value={formatNumber(blank.length)}
          icon={CalendarOff}
          tone={blank.length > 0 ? 'destructive' : 'success'}
          href="/attendance"
          hint={
            blank.length > 0
              ? `${formatNumber(analytics.unmarkedChildren)} children unaccounted for`
              : due === 0 && onLeaveRegisters.length > 0
                ? 'Every class is on leave on the calendar today'
                : `All ${formatNumber(due)} class registers taken${
                    onLeaveRegisters.length > 0
                      ? ` · ${formatNumber(onLeaveRegisters.length)} on leave`
                      : ''
                  }`
          }
        />
      ),
    },
    {
      id: 'absent',
      title: 'Absent today',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={2}
          label="Absent today"
          value={formatNumber(today.absent ?? 0)}
          icon={UserRoundX}
          tone={(today.absent ?? 0) > 0 ? 'destructive' : 'success'}
          href="/attendance/reports/absentees"
          hint={`${formatNumber(today.late ?? 0)} late · ${formatNumber(today.leave ?? 0)} on leave`}
        />
      ),
    },
    {
      id: 'window-rate',
      title: 'Present rate, 30 days',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={3}
          label={`Present rate, ${analytics.window.days} days`}
          value={windowRate === null ? '—' : `${windowRate.toFixed(1)}%`}
          icon={Percent}
          tone={rateTone(windowRate)}
          href="/attendance/reports/summary"
          trend={trend.map((point) => point.value)}
          hint={
            windowRate === null
              ? 'Nothing has been marked in the window'
              : `${formatNumber(analytics.counts.absent)} absences across ${formatNumber(
                  analytics.counts.present + analytics.counts.late + analytics.counts.absent + analytics.counts.leave,
                )} marks`
          }
        />
      ),
    },
    {
      id: 'chronic-count',
      title: 'Missing a fortnight or more',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={4}
          label="Missing the most school"
          value={formatNumber(analytics.chronic.filter((child) => child.absences >= 10).length)}
          icon={CalendarClock}
          tone={analytics.chronic.some((child) => child.absences >= 10) ? 'warning' : 'success'}
          href="/attendance/reports/irregular"
          hint={`Ten or more absences in ${analytics.window.days} days`}
        />
      ),
    },
    {
      id: 'leave-count',
      title: 'Away with permission',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={5}
          label="Away with permission"
          value={formatNumber(analytics.onLeave.length)}
          icon={CalendarDays}
          tone={analytics.onLeave.length > 0 ? 'info' : 'neutral'}
          href="/students/leave"
          hint={
            analytics.onLeave.length > 0
              ? 'Approved leave covering today'
              : 'Nobody is on approved leave'
          }
        />
      ),
    },
    {
      id: 'source',
      title: 'Marked by a platform',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={6}
          label="Marked by a platform"
          value={formatNumber(source.device ?? 0)}
          icon={ScanLine}
          tone="info"
          href="/attendance/devices"
          hint={`${formatNumber(source.manual ?? 0)} marked by hand`}
        />
      ),
    },
    {
      id: 'terminals',
      title: 'Platforms reporting',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={7}
          label="Platforms reporting"
          value={`${formatNumber(devices.online ?? 0)}/${formatNumber(devices.total ?? 0)}`}
          icon={Fingerprint}
          tone={
            (devices.total ?? 0) === 0
              ? 'neutral'
              : (devices.online ?? 0) === devices.total
                ? 'success'
                : 'warning'
          }
          href="/attendance/devices"
          hint={
            (devices.total ?? 0) === 0
              ? 'No biometric platforms enrolled'
              : 'Seen within the last ten minutes'
          }
        />
      ),
    },

    {
      id: 'trend',
      title: 'Present rate across the term',
      span: 8,
      node: (
        <GlassPanel
          className="h-full"
          title="Present rate across the term"
          description="The chart shows days when staff marked attendance. Days with no attendance record, such as most Sundays, are left out."
          tone="info"
          more={{ href: '/attendance/reports/monthly-trend', label: 'The monthly trend' }}
        >
          {trend.length > 1 ? (
            <ChartWell>
              <TrendArea data={trend} format="percent1" measure="Present rate" />
            </ChartWell>
          ) : (
            nothing(
              'Not enough marked days yet',
              'The trend needs at least two days on the register before it can draw a line.',
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'states',
      title: "Today's register",
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Today's register"
          description="Every state, with its share."
          tone="success"
          more={{ href: '/attendance/reports/day-wise', label: 'Day-wise report' }}
        >
          {byStatus.length ? (
            <div className="space-y-4">
              <StatusSplit counts={today} />
              <div className="space-y-0.5 border-t border-border/50 pt-3">
                <StatRow
                  label="Present or late"
                  hint="Of the children marked today — holidays excluded"
                  value={rate === null ? '—' : `${rate.toFixed(1)}%`}
                />
                <StatRow
                  label="Not marked at all"
                  hint="Enrolled, with no entry against today"
                  value={formatNumber(analytics.unmarkedChildren)}
                  href="/attendance"
                />
              </div>
            </div>
          ) : (
            nothing(
              'Nothing marked today',
              'The first register filled in gives this panel its shape.',
              CalendarOff,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'to-mark',
      title: 'Registers still to be taken',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Registers still to be taken"
          description="The count starts with the student list. A class adds to this count only after staff mark attendance for it."
          tone={blank.length ? 'destructive' : 'success'}
          more={{ href: '/attendance', label: 'Mark attendance' }}
        >
          <div className="space-y-3">
            {blank.length || partial.length ? (
              <RecordList
                items={[...blank, ...partial].slice(0, 8).map((entry) => ({
                  id: entry.key,
                  title: entry.key,
                  meta:
                    entry.marked === 0
                      ? `${formatNumber(entry.strength)} children · nothing marked`
                      : `${formatNumber(entry.marked)} of ${formatNumber(entry.strength)} marked`,
                  href: registerHref(entry.className, entry.section),
                  trailing: (
                    <Badge variant={entry.marked === 0 ? 'destructive' : 'outline'}>
                      {entry.marked === 0 ? 'Blank' : 'Part done'}
                    </Badge>
                  ),
                }))}
              />
            ) : due === 0 && onLeaveRegisters.length > 0 ? (
              nothing(
                'No registers today',
                'Every class is on leave on the school calendar today.',
                UserCheck,
              )
            ) : (
              nothing(
                'Every register is complete',
                `All ${formatNumber(due)} class registers due today have been taken for every child on their roll.`,
                UserCheck,
              )
            )}
            {leaveNote}
          </div>
        </GlassPanel>
      ),
    },
    {
      id: 'sections',
      title: 'Absences by section today',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Absences by section today"
          description="In section order. A section missing from this list has not been marked."
          tone="destructive"
          more={{ href: '/attendance/reports/class-summary', label: 'Class summary' }}
        >
          {sections.length ? (
            <BarList
              data={sections.map((row) => ({
                label: row.name,
                value: row.absent,
                hint: `of ${formatNumber(row.value)} marked`,
              }))}
              format={formatNumber}
              measure="Absences per section"
            />
          ) : (
            nothing(
              'No register marked today',
              'There is nothing to break down until a class has been taken.',
              CalendarOff,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'chronic',
      title: 'Missing the most school',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Missing the most school"
          description={`Absences over the last ${analytics.window.days} days, worst first.${
            analytics.truncated ? ' Read from a capped sample, so these are a floor.' : ''
          }`}
          tone="destructive"
          more={{ href: '/attendance/reports/irregular', label: 'Irregular attendance' }}
        >
          {analytics.chronic.length ? (
            <RecordList
              items={analytics.chronic.map((child) => ({
                id: child.id,
                title: child.name,
                meta: [child.className, child.admissionNo].filter(Boolean).join(' · ') || 'No class',
                href: `/students/${child.id}`,
                trailing: (
                  <Badge variant={child.absences >= 10 ? 'destructive' : 'outline'}>
                    {formatNumber(child.absences)} days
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
      id: 'lates',
      title: 'Arriving late most often',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Arriving late most often"
          description={`Late marks over the last ${analytics.window.days} days. Late is present — this is punctuality, not attendance.`}
          tone="warning"
          more={{ href: '/attendance/reports/late-comers', label: 'Late comers' }}
        >
          {analytics.lates.length ? (
            <RecordList
              items={analytics.lates.map((child) => ({
                id: child.id,
                title: child.name,
                meta: child.className ?? 'No class',
                href: `/students/${child.id}`,
                trailing: (
                  <Badge variant="outline">{formatNumber(child.lates)} times</Badge>
                ),
              }))}
            />
          ) : (
            nothing(
              'Nobody has been marked late',
              'A register that never uses the Late mark cannot tell punctuality from absence.',
              Clock,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'by-class',
      title: 'Absences by class',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Absences by class"
          description={`Over the last ${analytics.window.days} days, worst first — the class-level view of the same rows the section chart splits by today.`}
          tone="warning"
          more={{ href: '/attendance/reports/shortage', label: 'Shortage report' }}
        >
          {analytics.byClass.length ? (
            <BarList
              data={analytics.byClass.slice(0, 12).map((row) => ({
                label: row.name,
                value: row.absences,
                hint: `${formatNumber(row.strength)} on the roll`,
              }))}
              format={formatNumber}
              measure="Absences per class"
            />
          ) : (
            nothing(
              'No absences recorded',
              `Nothing has been marked absent in the last ${analytics.window.days} days.`,
              UserCheck,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'arrivals',
      title: 'When the school arrives',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="When the school arrives"
          description={
            analytics.firstIn
              ? `Arrival punches today in half-hour bands. First in at ${analytics.firstIn}, last at ${analytics.lastIn}.`
              : 'Arrival punches today, in half-hour bands.'
          }
          tone="info"
          more={{ href: '/attendance/reports/device-activity', label: 'Device activity' }}
        >
          {analytics.arrivals.length ? (
            <BarList
              data={analytics.arrivals.map((band) => ({
                label: band.label,
                value: band.value,
                hint: 'children through the gate',
              }))}
              format={formatNumber}
              measure="Arrivals per half hour"
            />
          ) : (
            nothing(
              'No punches today',
              (devices.total ?? 0) === 0
                ? 'Enrol a biometric platform and the morning rush is drawn here.'
                : 'The platforms have sent nothing today.',
              Sunrise,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'source-panel',
      title: "Where today's marks came from",
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Where today's marks came from"
          description="Which half of the register a platform wrote."
          tone="info"
          more={{ href: '/attendance/reports/source-mix', label: 'Source mix' }}
        >
          {(source.device ?? 0) + (source.manual ?? 0) > 0 ? (
            // Categorical, not status. Which half of the register a platform
            // wrote is IDENTITY — neither source is the good one — and a status
            // colour here would quietly claim that marking by hand is a warning.
            // The status palette stays reserved for present, absent, late and
            // leave, which are states.
            <ShareBar
              data={[
                { name: 'Platform', value: source.device ?? 0 },
                { name: 'Marked by hand', value: source.manual ?? 0 },
              ].filter((slice) => slice.value > 0)}
              format="number"
              measure="marks"
              preserveOrder
            />
          ) : (
            nothing(
              'Nothing marked today',
              'This splits the day between the platforms and the teachers.',
              ScanLine,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'devices',
      title: 'Biometric platforms',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Biometric platforms"
          description="Seen within the last ten minutes counts as reporting."
          tone="info"
          more={{ href: '/attendance/devices', label: 'Manage platforms' }}
        >
          {analytics.terminals.length ? (
            <div className="space-y-4">
              <Meter
                label="Platforms seen in the last ten minutes"
                ratio={(devices.online ?? 0) / Math.max(1, devices.total ?? 0)}
                caption={`${formatNumber(devices.online ?? 0)} of ${formatNumber(devices.total ?? 0)} enrolled`}
              />
              <RecordList
                items={analytics.terminals.slice(0, 6).map((device) => ({
                  id: device.id,
                  title: device.label,
                  meta: `${device.serial}${device.active ? '' : ' · disabled'}`,
                  href: '/attendance/devices',
                  trailing: (
                    <Badge variant={device.online ? 'outline' : 'destructive'}>
                      {device.online
                        ? 'Reporting'
                        : device.lastSeen
                          ? formatDate(device.lastSeen, 'dd MMM HH:mm')
                          : 'Never seen'}
                    </Badge>
                  ),
                }))}
              />
              <div className="space-y-0.5 border-t border-border/50 pt-3">
                <StatRow label="Enabled" value={formatNumber(devices.enabled ?? 0)} />
                <StatRow
                  label="Punches received today"
                  value={formatNumber(stats?.punches_today ?? 0)}
                />
              </div>
            </div>
          ) : (
            <EmptyState
              icon={Fingerprint}
              title="No platforms enrolled"
              description="Staff are marking attendance by hand. Add an eSSL device to record it automatically."
              className="py-8"
            />
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'on-leave',
      title: 'Away with permission',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Away with permission"
          description="These students have approved leave today. Marking one present cancels their leave."
          tone="info"
          more={{ href: '/students/leave', label: 'The leave queue' }}
        >
          {analytics.onLeave.length ? (
            <RecordList
              items={analytics.onLeave.map((child) => ({
                id: child.id,
                title: child.name,
                meta: child.className ?? 'No class',
                href: `/students/${child.id}`,
                trailing: (
                  <span className="text-xs text-muted-foreground">
                    to {formatDate(child.until, 'dd MMM')}
                  </span>
                ),
              }))}
            />
          ) : (
            nothing(
              'Nobody is on approved leave',
              'Leave the office has granted appears here on the days it covers.',
              CalendarDays,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'health',
      title: 'Register health',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Register health"
          description="These records are missing details. Each missing detail can stop a student from using a school service."
          tone={blank.length || partial.length ? 'warning' : 'success'}
          more={{ href: '/attendance/reports/unmarked-days', label: 'Unmarked days' }}
        >
          <div className="space-y-4">
            {/* Every register is in exactly one of these three states today, so
                they do partition and one figure leads: how much of the school
                is actually finished. That reading goes in the hole, which is
                what a ring is for — the arcs are its context, and the legend
                states every count so nothing is reachable by colour alone. */}
            {due > 0 && (
              <Donut
                size={140}
                segments={[
                  { label: 'Fully marked', value: finished, slot: STATUS.good },
                  { label: 'Part marked', value: partial.length, slot: STATUS.warning },
                  { label: 'Blank', value: blank.length, slot: DE_EMPHASIS },
                ]}
                centre={`${Math.round((finished / Math.max(1, due)) * 100)}%`}
                caption="Registers finished today"
                format={formatNumber}
              />
            )}

            <div className="space-y-0.5 border-t border-border/50 pt-3">
              <StatRow
                label="Class registers"
                hint="Every class-section holding a child"
                value={formatNumber(analytics.registers.length)}
              />
              {onLeaveRegisters.length > 0 && (
                <StatRow
                  label="On leave on the calendar"
                  hint="Registers with no attendance to take today"
                  value={formatNumber(onLeaveRegisters.length)}
                  href="/academics/calendar"
                />
              )}
              <StatRow
                label="Children unaccounted for"
                hint="Enrolled, with no entry against today"
                value={formatNumber(analytics.unmarkedChildren)}
              />
              <StatRow
                label="Days the trend is drawn from"
                hint="School days with something on them, most recent first"
                value={formatNumber(trend.length)}
                href="/attendance/reports/unmarked-days"
              />
              <StatRow
                label="Bulk upload a month"
                hint="Load a register that was taken on paper"
                value="Open"
                href="/attendance/bulk-upload"
              />
            </div>
          </div>
        </GlassPanel>
      ),
    },
  ];

  if (canReadStaff) {
    widgets.push({
      id: 'staffroom',
      title: 'The staffroom today',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="The staffroom today"
          description="You need access to staff records to see when a teacher arrived."
          tone="primary"
          more={{ href: '/attendance/staff', label: 'Punches and the month' }}
        >
          {Object.values(stats?.staff_today ?? {}).some((n) => n > 0) ? (
            <StatusSplit counts={stats?.staff_today ?? {}} />
          ) : (
            nothing(
              'The staffroom has not been marked',
              'Staff attendance is taken on its own screen, or written by a platform.',
              Users,
            )
          )}
        </GlassPanel>
      ),
    });
  }

  return (
    <DashField>
      <PageHeader
        title="Attendance dashboard"
        description={
          year.isHistorical
            ? `${year.selected?.name} has closed. Its registers can be read and printed, but not changed.`
            : 'See who came to school today. Check attendance for the term.'
        }
        breadcrumbs={[{ label: 'Attendance Register', href: '/attendance' }, { label: 'Dashboard' }]}
      />
      <TaskCards
        label="Attendance tasks"
        tasks={[
          { href: "/attendance", title: "Mark attendance", description: "Choose a class. Mark who came to school.", icon: UserCheck, primary: true },
          { href: "/attendance/reports/register", title: "Monthly register", description: "See attendance for a class by month.", icon: CalendarDays },
        ]}
      />

      <DashHero
        label="Present today"
        value={rate === null ? '—' : `${rate.toFixed(rate < 99.95 ? 1 : 0)}%`}
        icon={UserCheck}
        tone={rateTone(rate)}
        caption={
          marked === 0
            ? 'No one has marked attendance today. The attendance rate appears after the first register is saved.'
            : `${formatDays(present)} of ${formatNumber(reckonable)} children marked today were in, counting late arrivals as present and a half day as half. ${
                marked < roll
                  ? `${formatNumber(roll - marked)} of the roll has not been marked at all yet.`
                  : 'The whole roll has been marked.'
              }`
        }
        facts={[
          { label: 'On the roll', value: formatNumber(roll) },
          { label: 'Marked today', value: formatNumber(marked) },
          { label: 'Absent', value: formatNumber(today.absent ?? 0) },
          { label: 'Punches received', value: formatNumber(stats?.punches_today ?? 0) },
        ]}
      />

      {/**
       * A roll bigger than the page cap is worth saying out loud rather than
       * quietly under-reporting. The hero's figures come from SQL and stay
       * exact; the named lists below are a floor when this shows.
       */}
      {analytics.truncated && (
        <GlassPanel tone="warning">
          <p className="font-medium">This roll is larger than the page can read in one go</p>
          <p className="text-sm text-muted-foreground">
            The totals above use all the records. The lists below use only some records. There may be more names than these lists show.
          </p>
        </GlassPanel>
      )}

      {/**
       * The one thing on this page that is worth interrupting for. A blank
       * register is invisible everywhere else — it writes no rows, so it moves
       * no chart — and it is the only state here that somebody has to act on
       * before the children go home.
       */}
      {blank.length > 0 && (
        <GlassPanel tone="destructive">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-medium">
                {formatNumber(blank.length)} register{blank.length === 1 ? ' has' : 's have'} not
                been taken today
              </p>
              <p className="text-sm text-muted-foreground">
                {blank
                  .slice(0, 6)
                  .map((entry) => entry.key)
                  .join(', ')}
                {blank.length > 6 ? `, and ${formatNumber(blank.length - 6)} more` : ''} —{' '}
                {formatNumber(analytics.unmarkedChildren)} children are unaccounted for.
              </p>
            </div>
            <Button asChild variant="outline">
              <Link href="/attendance">
                <TriangleAlert className="size-4" aria-hidden />
                Take them now
              </Link>
            </Button>
          </div>
        </GlassPanel>
      )}

      <ArrangeableDashboard storageKey="attendance" widgets={widgets} saved={layout} />
    </DashField>
  );
}
