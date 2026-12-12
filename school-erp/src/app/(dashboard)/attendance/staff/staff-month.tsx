'use client';

import { CalendarRange, ChevronLeft, ChevronRight, Search, Users } from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { EmptyState } from '@/components/shared/states';
import { StatCard } from '@/components/shared/stat-card';
import { ReportExportBar } from '@/components/shared/report-export-bar';
import {
  formatSpan,
  STAFF_MARK_LABEL,
  type StaffMarkCode,
} from '@/features/attendance/staff-marks';
import type { StaffMonth, StaffMonthRow } from '@/features/attendance/staff-register';
import { cn } from '@/lib/utils';

/**
 * The staff month, as a grid.
 *
 * Marking a day and reading a month are different jobs, and the student
 * register already splits them this way: one column of names for one date to be
 * filled in fast, and this — arranged to be read across and printed.
 *
 * ── What an empty cell means, and why it is drawn as nothing ───────────────
 * A cell with nothing in it is a day nothing was recorded for, and it stays
 * genuinely blank rather than dashed or greyed. A month is mostly ordinary
 * days; a grid that draws attention to every silent one makes the days that
 * matter harder to find. Sundays are washed a shade darker and days that have
 * not happened yet are washed out entirely, because those two are the blanks
 * that are *expected* — separating them from the blanks worth asking about is
 * the entire job of this screen.
 *
 * ── Why the filtering is here and not in the URL ───────────────────────────
 * A month is one read of two tables and it is already in the browser. Pushing
 * "department = Science" through the URL would re-run that read to show a
 * subset of rows the page is holding, and the whole point of the grid is that
 * it answers follow-up questions instantly. The month itself IS in the URL,
 * because that is a different month's data and because a link to March should
 * open March.
 */

const MARK_STYLE: Record<StaffMarkCode, string> = {
  P: 'text-success-strong',
  A: 'bg-destructive-subtle font-semibold text-destructive',
  V: 'bg-info-subtle text-info-strong',
  H: 'text-muted-foreground/70',
};

const ALL = '__all__';

type Filter = 'all' | 'absences' | 'below' | 'unrecorded' | 'leave';
type Sort = 'name' | 'percent' | 'absent' | 'department';

const FILTER_LABEL: Record<Filter, string> = {
  all: 'Everyone',
  absences: 'Marked absent at least once',
  below: 'Below 75%',
  unrecorded: 'Nothing recorded all month',
  leave: 'Took leave',
};

const SORT_LABEL: Record<Sort, string> = {
  name: 'Name',
  percent: 'Attendance, worst first',
  absent: 'Absences, most first',
  department: 'Department',
};

/** IST, because the punch behind it happened at a school in India. */
function time(value: string | null): string | null {
  if (!value) return null;
  return new Date(value).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  });
}

export function StaffMonthView({
  month,
  schoolName,
  canExport,
}: {
  month: StaffMonth;
  schoolName: string;
  canExport: boolean;
}) {
  const router = useRouter();

  const [query, setQuery] = useState('');
  const [department, setDepartment] = useState(ALL);
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<Sort>('name');

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();

    const kept = month.rows.filter((row) => {
      if (needle && !`${row.name} ${row.employeeNo ?? ''}`.toLowerCase().includes(needle)) {
        return false;
      }
      if (department !== ALL && row.department !== department) return false;

      switch (filter) {
        case 'absences':
          return row.absent > 0;
        case 'below':
          return row.percent !== null && row.percent < 75;
        case 'unrecorded':
          return row.recorded === 0;
        case 'leave':
          return row.leave > 0;
        default:
          return true;
      }
    });

    const byName = (a: StaffMonthRow, b: StaffMonthRow) => a.name.localeCompare(b.name);

    return [...kept].sort((a, b) => {
      switch (sort) {
        case 'percent':
          // Nobody with a record sorts below somebody with none: an empty row
          // is not a bad attendance figure, it is an unanswered question, and
          // it belongs at the bottom of a list headed "worst first".
          if (a.percent === null || b.percent === null) {
            return (a.percent === null ? 1 : 0) - (b.percent === null ? 1 : 0) || byName(a, b);
          }
          return a.percent - b.percent || byName(a, b);
        case 'absent':
          return b.absent - a.absent || byName(a, b);
        case 'department':
          return (a.department ?? '~').localeCompare(b.department ?? '~') || byName(a, b);
        default:
          return byName(a, b);
      }
    });
  }, [month.rows, query, department, filter, sort]);

  const filtered = rows.length !== month.rows.length;

  /* ---------------------------------------------------------------------- */
  /* Export — of what is on screen, not of what was loaded                   */
  /* ---------------------------------------------------------------------- */

  const exportHeaders = [
    'Name',
    'Employee no',
    'Department',
    ...month.days.map((day) => String(day.day)),
    'Present',
    'Absent',
    'Leave',
    'Holiday',
    'Recorded',
    'Late days',
    'Part days',
    '%',
    'Avg on site',
  ];

  const exportRow = (row: StaffMonthRow) => [
    row.name,
    row.employeeNo ?? '',
    row.department ?? '',
    ...month.days.map((day) => row.marks[day.day]?.code ?? ''),
    row.present,
    row.absent,
    row.leave,
    row.holiday,
    row.recorded,
    row.lateDays,
    row.partDays,
    row.percent === null ? '' : `${row.percent}%`,
    row.avgSpanMinutes === null ? '' : formatSpan(row.avgSpanMinutes),
  ];

  const printColumns = exportHeaders.map((label, index) => ({
    key: `c${index}`,
    label,
    numeric: index > 2,
  }));

  const printRows = rows.map((row) =>
    Object.fromEntries(exportRow(row).map((value, index) => [`c${index}`, value])),
  );

  const monthHref = (value: string) => `/attendance/staff?view=month&month=${value}`;

  return (
    <div className="space-y-5">
      {/* ------------------------------------------------------------------ */}
      {/* The month being read, and the way in and out of it                  */}
      {/* ------------------------------------------------------------------ */}
      <div className="space-y-4 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-4">
        {/* Which month, and what to do with it — the two things that are not
            filters, kept on their own line so they do not shuffle position
            every time a filter above them wraps. */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="staff-month">Month</Label>
            <div className="flex items-center gap-1">
              <Button variant="outline" size="icon" className="size-9 shrink-0" asChild>
                <Link href={monthHref(month.prevMonth)} aria-label="Previous month">
                  <ChevronLeft className="size-4" />
                </Link>
              </Button>

              <Input
                id="staff-month"
                type="month"
                value={month.month}
                onChange={(event) => event.target.value && router.push(monthHref(event.target.value))}
                className="w-40"
              />

              {/*
                Absent rather than disabled in the current month: there is no
                data ahead of today, and a button that is always there but
                never works is a button somebody keeps trying.
              */}
              {month.nextMonth ? (
                <Button variant="outline" size="icon" className="size-9 shrink-0" asChild>
                  <Link href={monthHref(month.nextMonth)} aria-label="Next month">
                    <ChevronRight className="size-4" />
                  </Link>
                </Button>
              ) : (
                <span className="w-9 shrink-0" aria-hidden />
              )}
            </div>
          </div>

          {canExport && rows.length > 0 && (
            <div className="flex items-center gap-2">
              {/*
                All three carry the rows the reader is looking at, filters and
                all — a file that disagrees with the screen it was downloaded
                from is worse than no file.
              */}
              <ReportExportBar
                pageKey="staff"
                schoolName={schoolName}
                title={`Staff attendance — ${month.monthLabel}`}
                subtitle={filtered ? `${FILTER_LABEL[filter]} · filtered` : month.monthLabel}
                columns={printColumns}
                rows={printRows}
                filenameBase={`staff-attendance-${month.month}`}
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-end gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="staff-month-search">Find somebody</Label>
            <div className="relative">
              <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="staff-month-search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Name or employee no"
                className="w-52 pl-8"
              />
            </div>
          </div>

          {month.departments.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="staff-month-dept">Department</Label>
              <Select value={department} onValueChange={setDepartment}>
                <SelectTrigger id="staff-month-dept" className="w-44">
                  <SelectValue>
                    {department === ALL ? 'All departments' : department}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All departments</SelectItem>
                  {month.departments.map((name) => (
                    <SelectItem key={name} value={name}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="staff-month-filter">Show</Label>
            <Select value={filter} onValueChange={(value) => setFilter(value as Filter)}>
              <SelectTrigger id="staff-month-filter" className="w-56">
                <SelectValue>{FILTER_LABEL[filter]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(FILTER_LABEL) as Filter[]).map((key) => (
                  <SelectItem key={key} value={key}>
                    {FILTER_LABEL[key]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="staff-month-sort">Order by</Label>
            <Select value={sort} onValueChange={(value) => setSort(value as Sort)}>
              <SelectTrigger id="staff-month-sort" className="w-48">
                <SelectValue>{SORT_LABEL[sort]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(SORT_LABEL) as Sort[]).map((key) => (
                  <SelectItem key={key} value={key}>
                    {SORT_LABEL[key]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* The month as one line                                               */}
      {/* ------------------------------------------------------------------ */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard
          label="Staff"
          value={month.totals.staff}
          hint={filtered ? `${rows.length} shown` : month.monthLabel}
          icon={Users}
          tone="primary"
          index={0}
        />
        <StatCard
          label="Attendance"
          value={month.totals.percent === null ? '—' : `${month.totals.percent}%`}
          hint={`${month.totals.recorded} recorded day${month.totals.recorded === 1 ? '' : 's'}`}
          tone="success"
          index={1}
        />
        <StatCard
          label="Absent days"
          value={month.totals.absent}
          tone={month.totals.absent > 0 ? 'destructive' : 'neutral'}
          index={2}
        />
        <StatCard label="Leave days" value={month.totals.leave} tone="info" index={3} />
        <StatCard
          label="Never recorded"
          value={month.totals.unrecordedStaff}
          hint={
            month.totals.unrecordedStaff > 0
              ? 'Not one day this month'
              : 'Everybody has at least one day'
          }
          tone={month.totals.unrecordedStaff > 0 ? 'warning' : 'neutral'}
          icon={CalendarRange}
          index={4}
        />
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* The grid                                                            */}
      {/* ------------------------------------------------------------------ */}
      {month.rows.length === 0 ? (
        <EmptyState
          title="No active staff"
          description="Add staff before a month can be read for them."
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="Nobody matches"
          description="No active staff member fits the search and filters above."
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full border-collapse text-sm">
            <thead>
              {/* The weekday letters, so a column of blanks reads as a Sunday
                  rather than as a fortnight nobody recorded. */}
              <tr className="border-b border-border/60 bg-surface/60">
                <th className="sticky left-0 z-10 bg-surface px-3 pt-2 pb-0.5 text-left" />
                {month.days.map((day) => (
                  <th
                    key={day.day}
                    className={cn(
                      'w-7 px-0 pt-2 pb-0.5 text-center text-[0.6rem] font-normal text-muted-foreground/70',
                      day.isSunday && 'bg-muted/60 text-muted-foreground',
                    )}
                  >
                    {day.weekday}
                  </th>
                ))}
                <th colSpan={8} className="px-2 pt-2 pb-0.5" />
              </tr>

              <tr className="border-b border-border bg-surface/60">
                <th className="sticky left-0 z-10 bg-surface px-3 pt-0.5 pb-2 text-left font-medium">
                  Name
                </th>
                {month.days.map((day) => (
                  <th
                    key={day.day}
                    className={cn(
                      'w-7 px-0 pt-0.5 pb-2 text-center text-xs font-medium tabular-nums',
                      day.isSunday && 'bg-muted/60',
                      day.isToday
                        ? 'text-primary-strong'
                        : day.isFuture
                          ? 'text-muted-foreground/40'
                          : 'text-muted-foreground',
                    )}
                  >
                    {/* Thirty-one links, one per column — the drill-down into
                        a single date, without a link on every one of the
                        hundreds of cells below it. */}
                    <Link
                      href={`/attendance/staff?date=${day.date}`}
                      className="rounded px-1 py-0.5 hover:bg-accent hover:text-foreground"
                      title={`Open ${day.date}`}
                    >
                      {day.day}
                    </Link>
                  </th>
                ))}
                <th className="px-2 pt-0.5 pb-2 text-right font-medium" title="Present">
                  P
                </th>
                <th className="px-2 pt-0.5 pb-2 text-right font-medium" title="Absent">
                  A
                </th>
                <th className="px-2 pt-0.5 pb-2 text-right font-medium" title="Leave">
                  V
                </th>
                <th className="px-2 pt-0.5 pb-2 text-right font-medium" title="Holiday">
                  H
                </th>
                {/*
                  Late and part-days — 0382. After the mark columns, not among
                  them: these people are counted under P as well, and a reader
                  who adds the row across must still arrive at the month.
                */}
                <th
                  className="px-2 pt-0.5 pb-2 text-right font-medium"
                  title="Mornings after this person's own shift grace ran out"
                >
                  L
                </th>
                <th
                  className="px-2 pt-0.5 pb-2 text-right font-medium"
                  title="Days the shift's thresholds valued at less than a whole one"
                >
                  ½
                </th>
                <th
                  className="px-2 pt-0.5 pb-2 text-right font-medium whitespace-nowrap"
                  title="Mean first-punch-to-last-punch on the days that have one"
                >
                  On site
                </th>
                <th className="px-3 pt-0.5 pb-2 text-right font-medium">%</th>
              </tr>
            </thead>

            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.staffId}
                  className="border-b border-border last:border-0 hover:bg-accent/20"
                >
                  <td className="sticky left-0 z-10 max-w-56 truncate bg-card px-3 py-1.5">
                    <span className="font-medium text-foreground">{row.name}</span>
                    <span className="ml-1.5 text-xs text-muted-foreground">
                      {[row.employeeNo, row.department].filter(Boolean).join(' · ')}
                    </span>
                  </td>

                  {month.days.map((day) => {
                    const cell = row.marks[day.day];
                    const from = time(cell?.firstIn ?? null);
                    const to = time(cell?.lastOut ?? null);

                    return (
                      <td
                        key={day.day}
                        className={cn(
                          'px-0 py-1.5 text-center font-mono text-xs',
                          day.isSunday && !cell && 'bg-muted/40',
                          day.isToday && 'bg-primary/5',
                          cell ? MARK_STYLE[cell.code] : 'text-transparent',
                        )}
                        title={
                          cell
                            ? [
                                `${day.date} — ${STAFF_MARK_LABEL[cell.code]}`,
                                from && to && from !== to ? `${from} – ${to}` : from,
                                cell.punches > 0
                                  ? `${cell.punches} punch${cell.punches === 1 ? '' : 'es'}`
                                  : null,
                                cell.spanMinutes !== null
                                  ? `on site ${formatSpan(cell.spanMinutes)}`
                                  : null,
                                // 0382. Only when there is something to say: a
                                // nought on every punctual day would bury the
                                // three mornings somebody actually reads for.
                                cell.lateMinutes !== null && cell.lateMinutes > 0
                                  ? `${cell.lateMinutes} min late`
                                  : null,
                                cell.dayValue !== null && cell.dayValue < 1
                                  ? cell.dayValue === 0.5
                                    ? 'counted as half a day'
                                    : 'counted as no day'
                                  : null,
                              ]
                                .filter(Boolean)
                                .join(' · ')
                            : `${day.date} — ${day.isFuture ? 'Not yet' : 'Nothing recorded'}`
                        }
                      >
                        {cell?.code ?? '·'}
                      </td>
                    );
                  })}

                  <td className="px-2 py-1.5 text-right tabular-nums">{row.present}</td>
                  <td
                    className={cn(
                      'px-2 py-1.5 text-right tabular-nums',
                      row.absent > 0 && 'font-medium text-destructive',
                    )}
                  >
                    {row.absent}
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{row.leave}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums text-muted-foreground">
                    {row.holiday}
                  </td>
                  <td
                    className={cn(
                      'px-2 py-1.5 text-right tabular-nums',
                      row.lateDays > 0 ? 'font-medium text-warning-strong' : 'text-muted-foreground',
                    )}
                  >
                    {row.lateDays}
                  </td>
                  <td
                    className={cn(
                      'px-2 py-1.5 text-right tabular-nums',
                      row.partDays > 0 ? 'font-medium text-warning-strong' : 'text-muted-foreground',
                    )}
                  >
                    {row.partDays}
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap text-muted-foreground">
                    {formatSpan(row.avgSpanMinutes)}
                  </td>
                  <td className="px-3 py-1.5 text-right font-medium tabular-nums">
                    {row.percent === null ? (
                      <span
                        className="text-muted-foreground"
                        title="Nothing was recorded this month"
                      >
                        —
                      </span>
                    ) : (
                      <span
                        className={cn(
                          row.percent < 75 && 'text-destructive',
                          row.percent >= 95 && 'text-success-strong',
                        )}
                      >
                        {row.percent}%
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* ------------------------------------------------------------------ */}
      {/* What the letters mean, and what the percentage does not             */}
      {/* ------------------------------------------------------------------ */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
        {(Object.keys(STAFF_MARK_LABEL) as StaffMarkCode[]).map((code) => (
          <span key={code} className="flex items-center gap-1.5">
            <span
              className={cn(
                'flex size-5 items-center justify-center rounded font-mono text-[0.7rem] font-semibold',
                MARK_STYLE[code],
              )}
            >
              {code}
            </span>
            {STAFF_MARK_LABEL[code]}
          </span>
        ))}
        <span className="flex items-center gap-1.5">
          <span className="size-5 rounded bg-muted/60" aria-hidden />
          Sunday
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-5 rounded border border-dashed border-border" aria-hidden />
          Nothing recorded
        </span>
        {/*
          The two summary columns, explained beside the cell letters — 0382.
          They are not marks and never appear in a cell, but the header shows
          them as single characters, which is exactly the shape a reader comes
          to this legend to decode.
        */}
        <span className="flex items-center gap-1.5">
          <span className="flex size-5 items-center justify-center rounded font-mono text-[0.7rem] font-semibold text-warning-strong">
            L
          </span>
          Late past their shift&rsquo;s grace
        </span>
        <span className="flex items-center gap-1.5">
          <span className="flex size-5 items-center justify-center rounded font-mono text-[0.7rem] font-semibold text-warning-strong">
            ½
          </span>
          Counted as less than a full day
        </span>
      </div>

      <p className="text-xs text-muted-foreground">
        A percentage counts only the days this person has a record for. There is no
        calendar of working days to check against, so counting every date in
        the month would make a Sunday an absence. A day nobody recorded is a
        day nobody is marked down for. “On site” is the average first punch to
        last punch across the days that have both. It includes the lunch hour
        and is not a figure you can pay on.
      </p>
    </div>
  );
}
