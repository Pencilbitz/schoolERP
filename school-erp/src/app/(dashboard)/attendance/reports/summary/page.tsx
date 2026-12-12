import { Fingerprint, TrendingDown, Users } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { StatCard } from '@/components/shared/stat-card';
import { listClasses, listSections } from '@/features/academic-setup/queries';
import { ReportExportBar } from '@/components/shared/report-export-bar';
import { loadAttendanceReportSchedule } from '@/features/attendance/actions';
import {
  DEFAULT_THRESHOLD,
  loadAttendanceReport,
  loadAttendanceTrend,
  monthBounds,
} from '@/features/attendance/reports';
import { ReportScheduleForm } from '@/features/attendance/report-schedule-form';
import { getAcademicYear } from '@/lib/academic-year';
import { can, canExport } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { formatNumber } from '@/lib/format';
import { schoolToday } from '@/lib/school-time';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Attendance summary report' };

/** Joins a class and section into one table-row key for the trend pivot below. */
const SEP_DISPLAY = '\t';

function shiftMonth(month: string, by: number): string {
  const [year, mon] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, mon - 1 + by, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function percentTone(percent: number | null, threshold: number): string {
  if (percent === null) return 'text-muted-foreground';
  if (percent < threshold) return 'text-destructive font-semibold';
  if (percent < threshold + 10) return 'text-warning-foreground';
  return 'text-success-strong';
}

/**
 * The month at a glance: class breakdown, day-by-day and month-over-month
 * trend, staff, and the two ways to get the numbers out of the screen —
 * export now, or have them arrive by email every month.
 *
 * The Shortage and Irregular lists that used to live at the bottom of this
 * page moved to `/attendance/reports/shortage` and `/attendance/reports/irregular`
 * — a front office handed the whole page when they asked for "who's below
 * 75%" had to scroll past everything else to find it.
 */
export default async function AttendanceSummaryPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string; class?: string; section?: string }>;
}) {
  const session = await requirePage('attendance');
  const params = await searchParams;

  const access = { role: session.role, permissions: session.permissions };
  const mayExport = canExport(access, 'attendance');
  const mayEdit = can(access, 'attendance', 'edit');

  const className = params.class || null;
  const section = params.section || null;

  /*
   * The class picker reads the same year the report does. `listClasses()` is
   * every year's classes, so a school in its third year was offered "UKG"
   * three times over — one per year, with nothing to tell them apart — and
   * each class's sections, merged by name, repeated the same way. The figures
   * underneath come from the sidebar's year, so that is the only year whose
   * classes can mean anything here.
   */
  const yearId = (await getAcademicYear()).selected?.id ?? null;
  const [report, trend, scheduleResult, allClasses, sections] = await Promise.all([
    loadAttendanceReport(params.month, { threshold: DEFAULT_THRESHOLD }),
    loadAttendanceTrend(),
    mayEdit ? loadAttendanceReportSchedule() : Promise.resolve(null),
    listClasses(),
    listSections(),
  ]);
  const classes = yearId
    ? allClasses.filter((row) => row.academic_session_id === yearId)
    : allClasses;

  const classNameById = new Map(classes.map((row) => [row.id, row.name]));
  const sectionsByClass = new Map<string, string[]>();
  for (const row of sections) {
    const name = classNameById.get(row.class_id);
    if (!name) continue;
    const list = sectionsByClass.get(name) ?? [];
    if (!list.includes(row.name)) list.push(row.name);
    sectionsByClass.set(name, list);
  }

  /**
   * Narrows the "by class" table only — everything else on this page
   * (the stat cards, day-by-day, month-over-month trend, staff) is a
   * whole-school aggregate straight out of `attendance_month_facts`, which
   * has no per-class breakdown to filter without changing that RPC. A
   * class-scoped `classes` row would be misleading next to a school-wide
   * "Below 75%" count, so this stays a display filter, not a re-query.
   */
  const visibleClasses = report.classes.filter(
    (row) => (!className || row.className === className) && (!section || row.section === section),
  );

  /**
   * Staff attendance is gated on the `staff` page, and RLS enforces that
   * inside the aggregate. Without this check a clerk who may read the
   * children's register would see the staff panel rendered as four zeros and
   * a 0% — the database correctly telling them nothing, presented as though
   * the staffroom had not turned up all month.
   */
  const maySeeStaff = can(access, 'staff');

  const shortageBounds = monthBounds(report.month);

  const thisMonth = schoolToday().slice(0, 7);
  const filterQS = `&class=${encodeURIComponent(className ?? '')}&section=${encodeURIComponent(section ?? '')}`;
  const href = (month: string) => `/attendance/reports/summary?month=${month}${filterQS}`;

  const classColumns = [
    { key: 'className', label: 'Class' },
    { key: 'section', label: 'Section' },
    { key: 'strength', label: 'Strength', numeric: true },
    { key: 'workingDays', label: 'Working days', numeric: true },
    { key: 'present', label: 'Present', numeric: true },
    { key: 'late', label: 'Late', numeric: true },
    { key: 'absent', label: 'Absent', numeric: true },
    { key: 'leave', label: 'Leave', numeric: true },
    { key: 'percent', label: 'Percent', numeric: true },
  ];
  const classPrintRows = visibleClasses.map((row) => ({
    className: row.className,
    section: row.section ?? '',
    strength: row.strength,
    workingDays: row.workingDays,
    present: row.present,
    late: row.late,
    absent: row.absent,
    leave: row.leave,
    percent: row.percent ?? '',
  }));

  return (
    <>
      <PageHeader
        title="Attendance Summary Report"
        description={`${report.monthLabel} — every class, and what the platforms contributed.`}
        breadcrumbs={[
          { label: 'Attendance Register', href: '/attendance' },
          { label: 'Reports', href: '/attendance/reports' },
          { label: 'Summary' },
        ]}
        actions={
          <div className="flex items-center gap-2">
            <Link
              href={href(shiftMonth(report.month, -1))}
              className="rounded-md border border-border px-2.5 py-1 text-sm hover:bg-accent"
            >
              ←
            </Link>
            {report.month < thisMonth && (
              <Link
                href={href(shiftMonth(report.month, 1))}
                className="rounded-md border border-border px-2.5 py-1 text-sm hover:bg-accent"
              >
                →
              </Link>
            )}
            {mayExport && (
              <>
                <ReportExportBar
                  pageKey="attendance"
                  schoolName={session.school.name}
                  title="Attendance Summary Report — by class"
                  subtitle={report.monthLabel}
                  columns={classColumns}
                  rows={classPrintRows}
                  filenameBase={`attendance-summary-${report.month}`}
                />
                {/* The state return stays its own link: it is a prescribed
                    layout built by a route, not this table in another format,
                    and a school asked for it by that name. */}
                <Link
                  href={`/api/attendance/state-return?month=${report.month}`}
                  className="rounded-md border border-border px-2.5 py-1 text-sm hover:bg-accent"
                >
                  State return (.xlsx)
                </Link>
              </>
            )}
          </div>
        }
      />

      <div className="mt-6 space-y-8">
        {/* ------------------------------------------------------------- */}
        {/* The month at a glance                                          */}
        {/* ------------------------------------------------------------- */}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Student attendance"
            value={report.school.percent === null ? '—' : `${report.school.percent}%`}
            hint={`${formatNumber(report.school.marked)} marks across ${formatNumber(report.school.strength)} on the roll`}
            icon={Users}
            tone="primary"
            index={0}
          />
          {maySeeStaff && (
            <StatCard
              label="Staff attendance"
              value={report.staff.percent === null ? '—' : `${report.staff.percent}%`}
              hint={`${formatNumber(report.staff.headcount)} on strength${
                report.staff.unenrolled > 0 ? ` · ${report.staff.unenrolled} without a PIN` : ''
              }`}
              icon={Users}
              tone="info"
              index={1}
            />
          )}
          {/* The Shortage report takes a date window rather than a month, so
              the drill-down hands it this month's bounds — a bare `?month=`
              would have landed on the report's own default range instead of
              the month the reader is looking at. */}
          <Link
            href={`/attendance/reports/shortage?from=${shortageBounds.from}&to=${shortageBounds.to}&threshold=${DEFAULT_THRESHOLD}`}
            className="block"
          >
            <StatCard
              label={`Below ${DEFAULT_THRESHOLD}%`}
              value={report.defaulters.length}
              hint={report.defaulters.length > 0 ? 'Open the Shortage report' : 'Nobody'}
              icon={TrendingDown}
              tone={report.defaulters.length > 0 ? 'destructive' : 'success'}
              index={2}
            />
          </Link>
          <StatCard
            label="Recorded by platform"
            value={
              report.school.marked > 0
                ? `${Math.round((report.school.fromDevice / report.school.marked) * 100)}%`
                : '—'
            }
            hint={`${formatNumber(report.school.fromDevice)} of ${formatNumber(report.school.marked)} marks`}
            icon={Fingerprint}
            tone="neutral"
            index={3}
          />
        </div>

        {/* ------------------------------------------------------------- */}
        {/* By class                                                       */}
        {/* ------------------------------------------------------------- */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h2 className="text-sm font-semibold text-foreground">By class</h2>

            <form className="flex flex-wrap items-end gap-2 text-sm">
              <input type="hidden" name="month" value={report.month} />
              <label>
                <span className="mb-1 block text-xs text-muted-foreground">Class</span>
                <select
                  name="class"
                  defaultValue={className ?? ''}
                  className="h-8 rounded-md border border-input bg-background px-2 text-sm"
                >
                  <option value="">All classes</option>
                  {classes.map((row) => (
                    <option key={row.id} value={row.name}>
                      {row.name}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                <span className="mb-1 block text-xs text-muted-foreground">Section</span>
                <select
                  name="section"
                  defaultValue={section ?? ''}
                  className="h-8 rounded-md border border-input bg-background px-2 text-sm"
                >
                  <option value="">All sections</option>
                  {(sectionsByClass.get(className ?? '') ?? []).map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>

              <button
                type="submit"
                className="h-8 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground"
              >
                Filter
              </button>
              {(className || section) && (
                <Link
                  href={`/attendance/reports/summary?month=${report.month}`}
                  className="h-8 rounded-md border border-border px-3 text-xs leading-8 hover:bg-accent"
                >
                  Clear
                </Link>
              )}
            </form>
          </div>

          {report.classes.length === 0 ? (
            <EmptyState
              title="Nothing was marked this month"
              description="Attendance appears here once a register is filled in or a platform files its first punch."
            />
          ) : visibleClasses.length === 0 ? (
            <EmptyState
              title="No class matches this filter"
              description="Clear the filter above to see every class again."
            />
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="border-b border-border bg-surface/60 text-xs">
                    <th className="px-3 py-2 text-left font-medium">Class</th>
                    <th className="px-3 py-2 text-right font-medium">On roll</th>
                    <th className="px-3 py-2 text-right font-medium">Days marked</th>
                    <th className="px-3 py-2 text-right font-medium">Present</th>
                    <th className="px-3 py-2 text-right font-medium">Late</th>
                    <th className="px-3 py-2 text-right font-medium">Absent</th>
                    <th className="px-3 py-2 text-right font-medium">Leave</th>
                    <th className="px-3 py-2 text-right font-medium">Attendance</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleClasses.map((row) => (
                    <tr
                      key={`${row.className}-${row.section ?? ''}`}
                      className="border-b border-border last:border-0"
                    >
                      <td className="px-3 py-2 font-medium text-foreground">
                        {row.className}
                        {row.section && (
                          <span className="ml-1 text-muted-foreground">{row.section}</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{row.strength}</td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {row.workingDays === 0 ? (
                          <span
                            className="text-warning-foreground"
                            title="This class never opened its register"
                          >
                            0
                          </span>
                        ) : (
                          row.workingDays
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{row.present}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{row.late}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{row.absent}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{row.leave}</td>
                      <td
                        className={cn(
                          'px-3 py-2 text-right tabular-nums',
                          percentTone(row.percent, DEFAULT_THRESHOLD),
                        )}
                      >
                        {row.percent === null ? '—' : `${row.percent}%`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <p className="text-xs text-muted-foreground">
            Present and late count as days attended. A 50% mark counts as half a day. The rate compares days attended with days marked present, late, absent or on leave. Holidays and days with no record are left out. The printed class register uses the same rule.
          </p>
        </section>

        {/* ------------------------------------------------------------- */}
        {/* Day by day                                                     */}
        {/* ------------------------------------------------------------- */}
        {report.daily.length > 0 && (
          <section className="space-y-3">
            <div>
              <h2 className="text-sm font-semibold text-foreground">Day by day</h2>
              <p className="text-xs text-muted-foreground">
                This list shows days with an attendance record. A gap means the school has no record for that day.
              </p>
            </div>

            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="border-b border-border bg-surface/60 text-xs">
                    <th className="px-3 py-2 text-left font-medium">Date</th>
                    <th className="px-3 py-2 text-right font-medium">Present</th>
                    <th className="px-3 py-2 text-right font-medium">Absent</th>
                    <th className="px-3 py-2 text-right font-medium">Attendance</th>
                  </tr>
                </thead>
                <tbody>
                  {report.daily.map((point) => (
                    <tr key={point.date} className="border-b border-border last:border-0">
                      <td className="px-3 py-1.5 tabular-nums text-foreground">
                        {new Date(`${point.date}T00:00:00Z`).toLocaleDateString('en-IN', {
                          weekday: 'short',
                          day: '2-digit',
                          month: 'short',
                          timeZone: 'UTC',
                        })}
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{point.present}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{point.absent}</td>
                      <td
                        className={cn(
                          'px-3 py-1.5 text-right tabular-nums',
                          percentTone(point.percent, DEFAULT_THRESHOLD),
                        )}
                      >
                        {point.percent === null ? '—' : `${point.percent}%`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* ------------------------------------------------------------- */}
        {/* Trend                                                          */}
        {/* ------------------------------------------------------------- */}
        <section className="space-y-3">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Trend</h2>
            <p className="text-xs text-muted-foreground">
              Attendance percent by class, over the last {trend.length} months.
            </p>
          </div>

          {trend.every((point) => point.classes.length === 0) ? (
            <EmptyState
              title="Nothing to trend yet"
              description="This fills in once a few months have attendance marked."
            />
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="border-b border-border bg-surface/60 text-xs">
                    <th className="px-3 py-2 text-left font-medium">Class</th>
                    {trend.map((point) => (
                      <th key={point.month} className="px-3 py-2 text-right font-medium">
                        {point.monthLabel.split(' ')[0]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[
                    ...new Set(
                      trend.flatMap((point) =>
                        point.classes.map((row) => `${row.className}${SEP_DISPLAY}${row.section ?? ''}`),
                      ),
                    ),
                  ]
                    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
                    .map((key) => {
                      const [className, section] = key.split(SEP_DISPLAY);
                      return (
                        <tr key={key} className="border-b border-border last:border-0">
                          <td className="px-3 py-2 font-medium text-foreground">
                            {className}
                            {section && <span className="ml-1 text-muted-foreground">{section}</span>}
                          </td>
                          {trend.map((point) => {
                            const cell = point.classes.find(
                              (row) => row.className === className && (row.section ?? '') === section,
                            );
                            return (
                              <td
                                key={point.month}
                                className={cn(
                                  'px-3 py-2 text-right tabular-nums',
                                  percentTone(cell?.percent ?? null, DEFAULT_THRESHOLD),
                                )}
                              >
                                {cell?.percent === undefined || cell.percent === null
                                  ? '—'
                                  : `${cell.percent}%`}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* ------------------------------------------------------------- */}
        {/* Emailing it monthly                                            */}
        {/* ------------------------------------------------------------- */}
        {scheduleResult && (
          <section className="space-y-3">
            <h2 className="text-sm font-semibold text-foreground">Delivery</h2>
            {scheduleResult.ok ? (
              <ReportScheduleForm initial={scheduleResult.data} />
            ) : (
              <p className="text-xs text-destructive">{scheduleResult.error}</p>
            )}
          </section>
        )}

        {/* ------------------------------------------------------------- */}
        {/* Staff                                                          */}
        {/* ------------------------------------------------------------- */}
        {maySeeStaff && (
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-foreground">Staff</h2>
              <Link
                href="/attendance/staff?view=month"
                className="text-xs font-medium text-primary-strong hover:underline"
              >
                Open the staff register
              </Link>
            </div>

            <div className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-4">
              {[
                { label: 'On strength', value: report.staff.headcount },
                { label: 'Days present', value: report.staff.present },
                { label: 'Days absent', value: report.staff.absent },
                { label: 'Days on leave', value: report.staff.leave },
              ].map((item) => (
                <div key={item.label}>
                  <p className="text-xs text-muted-foreground">{item.label}</p>
                  <p className="text-lg font-semibold tabular-nums text-foreground">
                    {formatNumber(item.value)}
                  </p>
                </div>
              ))}
            </div>

            {report.staff.unenrolled > 0 && (
              <p className="rounded-md border border-warning/40 bg-warning-subtle px-3 py-2 text-xs text-warning-foreground">
                {report.staff.unenrolled}{' '}
                {report.staff.unenrolled === 1 ? 'staff member has' : 'staff members have'} no
                terminal PIN, so no device can ever record them.{' '}
                <Link href="/attendance/devices" className="font-medium underline">
                  Map their PINs
                </Link>
                .
              </p>
            )}
          </section>
        )}
      </div>
    </>
  );
}
