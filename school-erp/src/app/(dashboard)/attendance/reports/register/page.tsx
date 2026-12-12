import { CalendarDays, ChevronLeft, ChevronRight, Percent, Users } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { PageHeader } from '@/components/shared/page-header';
import { StatCard } from '@/components/shared/stat-card';
import { EmptyState } from '@/components/shared/states';
import { ReportExportBar } from '@/components/shared/report-export-bar';
import {
  loadMonthlyRegister,
  MARK_LABEL,
  MAX_SPAN_DAYS,
  monthRange,
  shiftMonth,
  type MarkCode,
  type RegisterDay,
} from '@/features/attendance/register-data';
import { canExport } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { getAcademicYear } from '@/lib/academic-year';
import { schoolToday } from '@/lib/school-time';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Attendance register' };

/**
 * The register — the sheet a school files and a board asks for.
 *
 * Marking a day and reading a stretch of them are different jobs: the marking
 * screen is one column of names for one date, arranged to be filled in fast.
 * This is the grid, arranged to be read across and printed.
 *
 * ── Why the export lives inside the report and not in the filter bar ───────
 * It was next to the Show button, where it read as another control — one more
 * thing to set before asking for the register. It is not: it is what you do
 * with the register once you have it, it carries the rows on screen, and it is
 * meaningless until they exist. So it sits in the report's own header, beside
 * the range it will write into the file, and it is simply not on the page when
 * there is nothing to take away.
 */

/** Present and late read as attendance; the rest are what a parent is asked about. */
const MARK_STYLE: Record<MarkCode, string> = {
  P: 'text-success-strong',
  L: 'bg-warning-subtle font-medium text-warning-foreground',
  A: 'bg-destructive-subtle font-semibold text-destructive',
  V: 'bg-info-subtle text-info-strong',
  H: 'text-muted-foreground/70',
};

/** Monday of the week `date` falls in, so "this week" starts where a timetable does. */
function startOfWeek(date: string): string {
  const at = Date.parse(`${date}T00:00:00Z`);
  const back = (new Date(at).getUTCDay() + 6) % 7;
  return new Date(at - back * 86_400_000).toISOString().slice(0, 10);
}

function shiftDate(date: string, by: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);
}

export default async function AttendanceRegisterPage({
  searchParams,
}: {
  searchParams: Promise<{
    class?: string;
    section?: string;
    month?: string;
    from?: string;
    to?: string;
  }>;
}) {
  const session = await requirePage('attendance');
  const params = await searchParams;
  const year = await getAcademicYear();
  const supabase = await createClient();

  const active = year.selected;
  if (!active) {
    return (
      <>
        <PageHeader title="Attendance register" />
        <EmptyState
          icon={CalendarDays}
          title="Create an academic session first"
          description="A register belongs to an academic year, a class and a date range."
        />
      </>
    );
  }

  const [{ data: classes }, { data: sections }] = await Promise.all([
    supabase
      .from('classes')
      .select('id, name')
      .eq('academic_session_id', active.id)
      .order('sort_order')
      .order('name'),
    supabase.from('sections').select('class_id, name').order('sort_order').order('name'),
  ]);

  const classNameById = new Map((classes ?? []).map((row) => [row.id, row.name]));
  const sectionsFor = new Map<string, string[]>();
  for (const row of sections ?? []) {
    const name = classNameById.get(row.class_id);
    if (!name) continue;
    sectionsFor.set(name, [...(sectionsFor.get(name) ?? []), row.name]);
  }

  const className = params.class ?? null;
  const section = params.section ?? null;
  const register = await loadMonthlyRegister(
    className,
    section,
    params.from,
    params.to,
    params.month,
  );

  const mayExport = canExport({ role: session.role, permissions: session.permissions }, 'attendance');

  /* ---------------------------------------------------------------------- */
  /* The presets — a date filter nobody has to type into                     */
  /* ---------------------------------------------------------------------- */

  const today = schoolToday();
  const thisMonth = today.slice(0, 7);

  /** Keeps the class and section while moving only the dates. */
  const rangeHref = (from: string, to: string) => {
    const query = new URLSearchParams();
    if (className) query.set('class', className);
    if (section) query.set('section', section);
    query.set('from', from);
    query.set('to', to);
    return `/attendance/reports/register?${query}`;
  };

  const monthHref = (month: string) => {
    const { from, to } = monthRange(month);
    return rangeHref(from, to);
  };

  const presets: { label: string; from: string; to: string }[] = [
    { label: 'This month', ...monthRange(thisMonth) },
    { label: 'Last month', ...monthRange(shiftMonth(thisMonth, -1)) },
    { label: 'This week', from: startOfWeek(today), to: today },
    { label: 'Last 7 days', from: shiftDate(today, -6), to: today },
  ];

  const label = `${className ?? 'Register'}${section ? ` ${section}` : ''}`;

  /*
    Only a range that actually crosses a boundary gets month names over its
    grid. Inside one month the rule would sit against the 1st and the label
    would replace that day's weekday letter — a ruling-off of nothing, and one
    column whose header answers a different question from all the others.
  */
  const crossesMonths = new Set(register.days.map((day) => day.date.slice(0, 7))).size > 1;

  /* ---------------------------------------------------------------------- */
  /* The file, shaped once and handed to both the CSV and the print window   */
  /* ---------------------------------------------------------------------- */

  const exportHeaders = [
    'Roll',
    'Admission no',
    'Student',
    ...register.days.map((day) => day.date.slice(5)),
    'Present',
    'Late',
    'Leave',
    'Absent',
    'Working days',
    'Percent',
  ];

  const exportRows = register.students.map((student) => [
    student.rollNo ?? '',
    student.admissionNo ?? '',
    student.name,
    ...register.days.map((day) => student.marks[day.date] ?? ''),
    student.present,
    student.late,
    student.leave,
    student.absent,
    student.working,
    student.percent === null ? '' : Number(student.percent.toFixed(1)),
  ]);

  return (
    <>
      <PageHeader
        title="Attendance register"
        description={`${register.rangeLabel}${className ? ` — ${label}` : ''}`}
        breadcrumbs={[
          { label: 'Attendance Register', href: '/attendance' },
          { label: 'Reports', href: '/attendance/reports' },
          { label: 'Register' },
        ]}
      />

      {/* ------------------------------------------------------------------ */}
      {/* Which register — a plain GET form, so it can be bookmarked and      */}
      {/* mailed. Every control here narrows what is read; nothing here does  */}
      {/* anything with what came back.                                       */}
      {/* ------------------------------------------------------------------ */}
      <form className="mt-6 space-y-3 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-sm">
            <span className="mb-1 block text-xs font-medium text-muted-foreground">Class</span>
            <select
              name="class"
              defaultValue={className ?? ''}
              className="h-9 w-40 rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="">Pick a class…</option>
              {(classes ?? []).map((row) => (
                <option key={row.id} value={row.name}>
                  {row.name}
                </option>
              ))}
            </select>
          </label>

          <label className="text-sm">
            <span className="mb-1 block text-xs font-medium text-muted-foreground">Section</span>
            <select
              name="section"
              defaultValue={section ?? ''}
              className="h-9 w-36 rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="">All sections</option>
              {[...new Set([...sectionsFor.values()].flat())].sort().map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>

          <label className="text-sm">
            <span className="mb-1 block text-xs font-medium text-muted-foreground">From</span>
            <input
              type="date"
              name="from"
              defaultValue={register.from}
              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            />
          </label>

          <label className="text-sm">
            <span className="mb-1 block text-xs font-medium text-muted-foreground">To</span>
            <input
              type="date"
              name="to"
              defaultValue={register.to}
              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            />
          </label>

          <button
            type="submit"
            className="h-9 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
          >
            Show
          </button>
        </div>

        {/*
          The presets are links, not buttons: they are whole ranges, and a link
          is a thing that can be copied out of the address bar and mailed to
          somebody who then sees the same fortnight.
        */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-3 text-xs">
          <span className="mr-1 text-muted-foreground">Jump to</span>
          {presets.map((preset) => {
            const current = register.from === preset.from && register.to === preset.to;
            return (
              <Link
                key={preset.label}
                href={rangeHref(preset.from, preset.to)}
                className={cn(
                  'rounded-md border px-2.5 py-1 font-medium transition-colors',
                  current
                    ? 'border-primary/40 bg-primary-subtle text-primary-subtle-foreground'
                    : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                {preset.label}
              </Link>
            );
          })}

          <span className="ml-2 flex items-center gap-1">
            <Link
              href={monthHref(shiftMonth(register.month, -1))}
              aria-label="The month before"
              className="rounded-md border border-border p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <ChevronLeft className="size-3.5" />
            </Link>
            <Link
              href={monthHref(register.month)}
              className="rounded-md border border-border px-2.5 py-1 font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              All of {register.monthLabel}
            </Link>
            <Link
              href={monthHref(shiftMonth(register.month, 1))}
              aria-label="The month after"
              className="rounded-md border border-border p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <ChevronRight className="size-3.5" />
            </Link>
          </span>
        </div>

        {register.clampedFrom && (
          <p className="rounded-md bg-warning-subtle px-3 py-2 text-xs text-warning-foreground">
            A register is a column per date, so it is capped at {MAX_SPAN_DAYS} days. You asked from{' '}
            <span className="font-medium">{register.clampedFrom}</span>; this is the last{' '}
            {MAX_SPAN_DAYS} days of that range. For a longer stretch use the{' '}
            <Link href="/attendance/reports/summary" className="underline">
              summary report
            </Link>
            .
          </p>
        )}
      </form>

      {!className ? (
        <EmptyState
          icon={CalendarDays}
          title="Pick a class"
          description="A register covers one class and section over one date range."
        />
      ) : register.students.length === 0 ? (
        <EmptyState
          icon={CalendarDays}
          title="Nobody on this roll"
          description="No active student is in this class and section."
        />
      ) : register.workingDays.length === 0 ? (
        <EmptyState
          icon={CalendarDays}
          title={`Nothing was marked in ${register.rangeLabel}`}
          description="A day counts as a working day here when someone marks attendance for this class. The list skips days with no record."
          action={
            <Link href="/attendance" className="text-sm underline">
              Go and mark the register
            </Link>
          }
        />
      ) : (
        /* ---------------------------------------------------------------- */
        /* The report: its own header, its own exports, its own footnotes    */
        /* ---------------------------------------------------------------- */
        <section className="mt-6 overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface/60 px-4 py-3">
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold text-foreground">{label}</h2>
              <p className="truncate text-xs text-muted-foreground">
                {register.rangeLabel} · {register.workingDays.length} working day
                {register.workingDays.length === 1 ? '' : 's'} · {register.students.length} on the
                roll
              </p>
            </div>

            {mayExport && (
              <div className="flex items-center gap-2">
                <ReportExportBar
                  pageKey="attendance"
                  schoolName={session.school.name}
                  title={`Attendance register — ${label}`}
                  subtitle={register.rangeLabel}
                  columns={exportHeaders.map((header, index) => ({
                    key: `c${index}`,
                    label: header,
                    numeric: index > 2,
                  }))}
                  rows={exportRows.map((row) =>
                    Object.fromEntries(row.map((value, index) => [`c${index}`, value])),
                  )}
                  filenameBase={`attendance-${className}-${section ?? 'all'}-${register.from}-to-${register.to}`}
                />
              </div>
            )}
          </header>

          <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-fill-4">
            <StatCard
              label="Working days"
              value={register.workingDays.length}
              hint="Days this class was actually marked"
              icon={CalendarDays}
              tone="primary"
              index={0}
            />
            <StatCard
              label="On the roll"
              value={register.students.length}
              icon={Users}
              tone="info"
              index={1}
            />
            <StatCard
              label="Class attendance"
              value={
                register.totals.percent === null ? '—' : `${register.totals.percent.toFixed(1)}%`
              }
              hint="Present and late, over marked days"
              icon={Percent}
              tone={
                register.totals.percent !== null && register.totals.percent < 75
                  ? 'warning'
                  : 'success'
              }
              index={2}
            />
            <StatCard
              label="Absences"
              value={register.totals.absent}
              hint={
                register.holidays.length > 0
                  ? `${register.holidays.length} holiday${register.holidays.length === 1 ? '' : 's'} excluded`
                  : undefined
              }
              tone={register.totals.absent > 0 ? 'destructive' : 'neutral'}
              index={3}
            />
          </div>

          <div className="overflow-x-auto border-t border-border">
            <table className="w-full border-collapse text-sm">
              <thead>
                {/* Weekday letters, so a column of blanks reads as a Sunday
                    rather than as a week nobody marked. A range crossing a
                    month boundary gets the new month's name over its 1st. */}
                <tr className="border-b border-border/60 bg-surface/60">
                  <th className="sticky left-0 z-10 bg-surface px-3 pt-2 pb-0.5" />
                  {register.days.map((day, index) => {
                    const rules = crossesMonths && day.startsMonth && index > 0;
                    return (
                      <th
                        key={day.date}
                        className={cn(
                          'w-7 px-0 pt-2 pb-0.5 text-center text-[0.6rem] font-normal text-muted-foreground/70',
                          day.isSunday && 'bg-muted/60 text-muted-foreground',
                          rules && 'border-l border-border',
                        )}
                      >
                        {rules ? (
                          <span className="font-medium text-foreground">{day.monthLabel}</span>
                        ) : (
                          day.weekday
                        )}
                      </th>
                    );
                  })}
                  <th colSpan={5} className="px-2 pt-2 pb-0.5" />
                </tr>

                <tr className="border-b border-border bg-surface/60">
                  <th className="sticky left-0 z-10 bg-surface px-3 pt-0.5 pb-2 text-left font-medium">
                    Student
                  </th>
                  {register.days.map((day, index) => (
                    <DayHeader
                      key={day.date}
                      day={day}
                      rules={crossesMonths && day.startsMonth && index > 0}
                    />
                  ))}
                  <th className="px-2 pt-0.5 pb-2 text-right text-xs font-medium" title="Present">
                    P
                  </th>
                  <th className="px-2 pt-0.5 pb-2 text-right text-xs font-medium" title="Late">
                    L
                  </th>
                  <th className="px-2 pt-0.5 pb-2 text-right text-xs font-medium" title="Leave">
                    Lv
                  </th>
                  <th className="px-2 pt-0.5 pb-2 text-right text-xs font-medium" title="Absent">
                    A
                  </th>
                  <th className="px-3 pt-0.5 pb-2 text-right text-xs font-medium">%</th>
                </tr>
              </thead>

              <tbody>
                {register.students.map((student) => (
                  <tr
                    key={student.id}
                    className="border-b border-border last:border-0 hover:bg-accent/20"
                  >
                    <td className="sticky left-0 z-10 bg-card px-3 py-1.5 whitespace-nowrap">
                      <Link href={`/students/${student.id}`} className="hover:underline">
                        {student.rollNo !== null && (
                          <span className="mr-1.5 text-xs tabular-nums text-muted-foreground">
                            {student.rollNo}
                          </span>
                        )}
                        {student.name}
                      </Link>
                      {student.joinedMidMonth && (
                        <span
                          className="ml-1.5 rounded bg-muted px-1 py-0.5 text-[0.6rem] text-muted-foreground"
                          title="Admitted inside this range, so their working days start later than the class's"
                        >
                          joined
                        </span>
                      )}
                    </td>

                    {register.days.map((day, index) => {
                      const mark = student.marks[day.date];
                      return (
                        <td
                          key={day.date}
                          className={cn(
                            'px-0 py-1.5 text-center font-mono text-xs',
                            day.isSunday && !mark && 'bg-muted/40',
                            day.isToday && 'bg-primary/5',
                            crossesMonths &&
                              day.startsMonth &&
                              index > 0 &&
                              'border-l border-border',
                            mark ? MARK_STYLE[mark] : 'text-muted-foreground/25',
                          )}
                          title={`${day.date} — ${mark ? MARK_LABEL[mark] : 'Not marked'}`}
                        >
                          {mark ?? '·'}
                        </td>
                      );
                    })}

                    <td className="px-2 py-1.5 text-right tabular-nums">{student.present}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{student.late}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{student.leave}</td>
                    <td
                      className={cn(
                        'px-2 py-1.5 text-right tabular-nums',
                        student.absent > 0 && 'font-medium text-destructive',
                      )}
                    >
                      {student.absent}
                    </td>
                    <td
                      className={cn(
                        'px-3 py-1.5 text-right font-medium tabular-nums',
                        student.percent !== null && student.percent < 75 && 'text-destructive',
                      )}
                    >
                      {student.percent === null ? '—' : `${student.percent.toFixed(0)}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="space-y-2.5 border-t border-border px-4 py-3 text-xs text-muted-foreground">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {(Object.keys(MARK_LABEL) as MarkCode[]).map((code) => (
                <span key={code} className="flex items-center gap-1.5">
                  <span
                    className={cn(
                      'flex size-5 items-center justify-center rounded font-mono text-[0.7rem] font-semibold',
                      MARK_STYLE[code],
                    )}
                  >
                    {code}
                  </span>
                  {MARK_LABEL[code]}
                </span>
              ))}
              <span className="flex items-center gap-1.5">
                <span className="flex size-5 items-center justify-center rounded font-mono text-[0.7rem] text-muted-foreground/50">
                  ·
                </span>
                Not marked
              </span>
              <span className="flex items-center gap-1.5">
                <span className="size-5 rounded bg-muted/60" aria-hidden />
                Sunday
              </span>
            </div>

            <p>
              Attendance counts <strong className="text-foreground">present and late</strong>{' '}
              against <strong className="text-foreground">present, late, absent and leave</strong>.
              A day marked with a 50% status, such as a half day, counts as half a day attended.
              Holidays are excluded, and a day nobody marked is not a working day — so an unmarked
              Saturday costs nobody a percentage point.
            </p>
            <p>
              Attendance starts on the day the student joined. Days before that do not count against the student.
            </p>
          </div>
        </section>
      )}
    </>
  );
}

/**
 * One day-number column head.
 *
 * A date nobody marked is dimmed rather than hidden: the column has to stay,
 * because the grid is read by counting across, but it should not look like a
 * day the class was there and nobody wrote anything down.
 */
function DayHeader({ day, rules }: { day: RegisterDay; rules: boolean }) {
  return (
    <th
      className={cn(
        'w-7 px-0 pt-0.5 pb-2 text-center text-xs font-medium tabular-nums',
        day.isSunday && 'bg-muted/60',
        rules && 'border-l border-border',
        day.isToday
          ? 'text-primary-strong'
          : day.isWorking
            ? 'text-muted-foreground'
            : 'text-muted-foreground/40',
      )}
      title={
        day.isHoliday
          ? `${day.date} — marked a holiday`
          : day.isWorking
            ? `${day.date} — marked`
            : `${day.date} — nothing marked`
      }
    >
      {day.day}
    </th>
  );
}
