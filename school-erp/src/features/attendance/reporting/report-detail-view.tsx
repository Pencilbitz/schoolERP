'use client';

import type { ColumnDef, Table as TanStackTable } from '@tanstack/react-table';
import { CalendarRange, Info, RotateCcw } from '@/components/icon-set';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { DataTable } from '@/components/shared/data-table';
import { ReportExportBar } from '@/components/shared/report-export-bar';
import { Badge } from '@/components/ui/badge';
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
import { cn } from '@/lib/utils';
import type {
  AttendanceFilterOption,
  AttendanceFilterOptions,
  AttendanceReportColumn,
  AttendanceReportResult,
  AttendanceReportRow,
} from './queries';

/**
 * The shell every attendance report is rendered in.
 *
 * The same shell as the staff reports, deliberately: a clerk who has learnt
 * where the filters, the headline figures, the search box and the export
 * buttons are on the staff module should not have to learn a second
 * arrangement over here. Same filter card, same highlight tiles, same
 * `DataTable`, same PDF, Excel and Print buttons reading what is on screen.
 *
 * ── What this adds that the staff shell has no need of ─────────────────────
 * A period. Every attendance question is "between when and when", so the bar
 * leads with a date window and a row of presets, and the resolved window comes
 * back from the server and is printed above the table — a report that quietly
 * answered for a different fortnight than the one in the boxes is the one bug
 * this module cannot afford.
 *
 * ── What went ──────────────────────────────────────────────────────────────
 * Three hand-rolled pages, each with its own `<form>` submitting to its own
 * search params, its own `<table>` markup, its own month arrows, and its own
 * pair of export links. Two of the three refused to load anything at all until
 * a class was picked, so "what is the school's attendance this month" needed
 * thirty page loads. None of them could sort, search, hide a column, or show
 * more than one report's worth of columns.
 *
 * Filters apply as they are changed rather than behind a Submit button — the
 * query is one round trip, and a table sitting under filter settings that have
 * not been applied yet is a table that gets misread.
 *
 * `ALL` stands in for 'no filter' because a Radix select cannot hold an empty
 * string as a value — an empty item silently becomes uncontrolled.
 */

const ALL = 'ALL';

/** Every control the attendance reports between them offer. */
export type AttendanceFilterKey =
  | 'dateRange'
  | 'date'
  | 'anchorMonth'
  | 'class'
  | 'section'
  | 'gender'
  | 'studentStatus'
  | 'threshold'
  | 'minDays'
  | 'minMarked'
  | 'monthsBack'
  | 'absenteeStatus'
  | 'enrolled'
  | 'who'
  | 'deviceStatus'
  | 'department'
  | 'staff'
  | 'lateAfter';

interface Filters {
  from: string;
  to: string;
  date: string;
  className: string;
  section: string;
  gender: string;
  studentStatus: string;
  threshold: string;
  minDays: string;
  minMarked: string;
  monthsBack: string;
  status: string;
  enrolled: string;
  who: string;
  deviceStatus: string;
  departmentId: string;
  staffId: string;
  lateAfter: string;
}

/**
 * Which controls each report offers.
 *
 * A filter the query ignores is a control that silently does nothing, which is
 * worse than one that is absent — somebody sets it, the numbers hold still,
 * and they stop trusting the rest of the bar. Day-wise has no class filter for
 * exactly that reason: the aggregate behind it takes no class argument.
 */
const ROLL_FILTERS: AttendanceFilterKey[] = ['class', 'section', 'gender', 'studentStatus'];

const FILTERS_BY_REPORT: Record<string, AttendanceFilterKey[]> = {
  'class-summary': ['dateRange', ...ROLL_FILTERS],
  'day-wise': ['dateRange'],
  'student-ledger': ['dateRange', ...ROLL_FILTERS, 'threshold'],
  'monthly-trend': ['monthsBack', 'anchorMonth', 'class', 'section'],
  shortage: ['dateRange', 'threshold', ...ROLL_FILTERS],
  irregular: ['dateRange', 'minDays', 'class', 'section', 'studentStatus'],
  absentees: ['date', 'absenteeStatus', 'class', 'section', 'gender'],
  'late-comers': ['dateRange', 'class', 'section', 'gender'],
  'perfect-attendance': ['dateRange', 'minMarked', 'class', 'section', 'gender'],
  'unmarked-days': ['dateRange', 'class', 'section'],
  'source-mix': ['dateRange', 'class', 'section'],
  'enrolment-gap': ['who', 'enrolled', 'class', 'section'],
  'device-activity': ['deviceStatus'],
  'staff-summary': ['dateRange', 'department', 'staff'],
  'staff-day-wise': ['dateRange', 'department'],
  'staff-late': ['dateRange', 'lateAfter', 'department', 'staff'],
};

/** A report nobody has declared still gets the window everything understands. */
const DEFAULT_FILTERS: AttendanceFilterKey[] = ['dateRange'];

export function filtersFor(reportId: string): AttendanceFilterKey[] {
  return FILTERS_BY_REPORT[reportId] ?? DEFAULT_FILTERS;
}

/* -------------------------------------------------------------------------- */
/*  Date arithmetic for the presets                                            */
/* -------------------------------------------------------------------------- */

const iso = (date: Date) => date.toISOString().slice(0, 10);

function shiftMonths(anchor: string, by: number): { from: string; to: string } {
  const [year, month] = anchor.split('-').map(Number);
  const start = new Date(Date.UTC(year, month - 1 + by, 1));
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
  return { from: iso(start), to: iso(end) };
}

function addDays(date: string, days: number): string {
  return iso(new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000));
}

/**
 * The windows a school actually asks for.
 *
 * "This month" ends today rather than at month end: a report that padded the
 * rest of an unfinished month with dates nobody has marked would drag every
 * percentage down for no reason a reader could see.
 */
function presets(today: string): { label: string; range: { from: string; to: string } }[] {
  const month = today.slice(0, 7);
  const lastMonth = shiftMonths(`${month}-01`, -1);
  return [
    { label: 'This month', range: { from: `${month}-01`, to: today } },
    { label: 'Last month', range: lastMonth },
    { label: 'Last 30 days', range: { from: addDays(today, -29), to: today } },
    { label: 'Last 90 days', range: { from: addDays(today, -89), to: today } },
  ];
}

/* -------------------------------------------------------------------------- */
/*  The view                                                                   */
/* -------------------------------------------------------------------------- */

interface AttendanceReportDetailViewProps {
  reportId: string;
  filterOptions: AttendanceFilterOptions;
  /** From the catalogue, so the table is not the first thing that names it. */
  title: string;
  /** Hides PDF, Excel and Print for a login without the export grant. */
  mayExport: boolean;
  /** Heads the printed sheet and the workbook. */
  schoolName?: string;
}

export function AttendanceReportDetailView({
  reportId,
  filterOptions,
  title,
  mayExport,
  schoolName,
}: AttendanceReportDetailViewProps) {
  const emptyFilters = useMemo<Filters>(
    () => ({
      from: filterOptions.defaultFrom,
      to: filterOptions.defaultTo,
      date: filterOptions.today,
      className: ALL,
      section: ALL,
      gender: ALL,
      studentStatus: 'active',
      threshold: '75',
      minDays: '3',
      minMarked: '1',
      monthsBack: '6',
      status: 'absent',
      enrolled: 'no',
      who: 'both',
      deviceStatus: ALL,
      departmentId: ALL,
      staffId: ALL,
      lateAfter: '09:15',
    }),
    [filterOptions],
  );

  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<AttendanceReportResult | null>(null);

  const offered = useMemo(() => new Set(filtersFor(reportId)), [reportId]);
  const shows = useCallback((key: AttendanceFilterKey) => offered.has(key), [offered]);

  /**
   * Only what this report offers.
   *
   * A stray `gender=` on a report with no gender control would be ignored by
   * the server anyway, but a URL carrying filters the screen cannot show is a
   * URL nobody can trust once it has been pasted into a message.
   */
  const paramsFor = useCallback(
    (next: Filters) => {
      const params = new URLSearchParams();
      const send = (key: AttendanceFilterKey, name: string, value: string) => {
        if (!offered.has(key)) return;
        if (!value || value === ALL) return;
        params.set(name, value);
      };

      send('dateRange', 'from', next.from);
      send('dateRange', 'to', next.to);
      send('anchorMonth', 'to', next.to);
      send('date', 'date', next.date);
      send('class', 'className', next.className);
      send('section', 'section', next.section);
      send('gender', 'gender', next.gender);
      send('studentStatus', 'studentStatus', next.studentStatus);
      send('threshold', 'threshold', next.threshold);
      send('minDays', 'minDays', next.minDays);
      send('minMarked', 'minMarked', next.minMarked);
      send('monthsBack', 'monthsBack', next.monthsBack);
      send('absenteeStatus', 'status', next.status);
      send('enrolled', 'enrolled', next.enrolled);
      send('who', 'who', next.who);
      send('deviceStatus', 'deviceStatus', next.deviceStatus);
      send('department', 'departmentId', next.departmentId);
      send('staff', 'staffId', next.staffId);
      send('lateAfter', 'lateAfter', next.lateAfter);

      return params;
    },
    [offered],
  );

  const requestReport = useCallback(
    async (next: Filters): Promise<AttendanceReportResult> => {
      const response = await fetch(`/api/attendance/reports/${reportId}?${paramsFor(next)}`);
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || 'Failed to load report data');
      return json.data as AttendanceReportResult;
    },
    [reportId, paramsFor],
  );

  /**
   * The first load.
   *
   * Nothing here sets state synchronously in the effect body: `loading` starts
   * true and every setState below happens in a promise callback. That is not
   * style — a synchronous setState in an effect re-renders before the browser
   * paints, and React's own lint rule refuses it.
   *
   * `filters` is deliberately not a dependency. A filter change goes through
   * `apply`, which is an event handler and fetches with the value it just set;
   * listing it here as well would fetch the same report twice per click.
   */
  useEffect(() => {
    let alive = true;
    requestReport(emptyFilters)
      .then((data) => {
        if (!alive) return;
        setReport(data);
        setError(null);
      })
      .catch((cause: unknown) => {
        if (alive) setError(message(cause));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestReport]);

  /**
   * A load the reader asked for by changing a filter.
   *
   * This one may flip `loading` on the spot: it runs from a change handler,
   * not from an effect, which is exactly where a synchronous setState belongs.
   */
  const fetchReport = useCallback(
    (next: Filters) => {
      setLoading(true);
      setError(null);
      requestReport(next)
        .then((data) => {
          setReport(data);
          setError(null);
        })
        .catch((cause: unknown) => setError(message(cause)))
        .finally(() => setLoading(false));
    },
    [requestReport],
  );

  const apply = (patch: Partial<Filters>) => {
    const next = { ...filters, ...patch };
    setFilters(next);
    fetchReport(next);
  };

  const clear = () => {
    setFilters(emptyFilters);
    fetchReport(emptyFilters);
  };

  const active = useMemo(
    () =>
      (Object.keys(emptyFilters) as (keyof Filters)[]).some(
        (key) => filters[key] !== emptyFilters[key],
      ),
    [filters, emptyFilters],
  );

  const view = report ?? EMPTY_REPORT;
  const busy = loading;

  /** The section list narrows with the class, and falls back to every name. */
  const sectionOptions = useMemo<AttendanceFilterOption[]>(() => {
    if (filters.className === ALL) return filterOptions.sections;
    const names = filterOptions.sectionsByClass[filters.className] ?? [];
    return names.map((name) => ({ key: name, label: name }));
  }, [filters.className, filterOptions]);

  const columns = useMemo<ColumnDef<AttendanceReportRow, unknown>[]>(
    () =>
      view.columns.map((column) => ({
        id: column.key,
        header: column.label,
        meta: column.label,
        accessorFn: (row) => row[column.key],
        cell: ({ row }) => (
          <span className={cn('block text-sm', column.numeric && 'text-right tabular-nums')}>
            {display(row.original[column.key])}
          </span>
        ),
      })),
    [view.columns],
  );

  return (
    <div className="space-y-4">
      {/* ---- Filters ------------------------------------------------------ */}
      <div className="space-y-3 rounded-none border bg-card p-4">
        {shows('dateRange') && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs text-muted-foreground">Quick ranges</span>
            {presets(filterOptions.today).map((preset) => {
              const chosen = filters.from === preset.range.from && filters.to === preset.range.to;
              return (
                <button
                  key={preset.label}
                  type="button"
                  disabled={busy}
                  onClick={() => apply(preset.range)}
                  className={cn(
                    'rounded-md border px-2 py-1 text-xs font-medium transition-colors disabled:opacity-50',
                    chosen
                      ? 'border-primary bg-primary-subtle text-primary-subtle-foreground'
                      : 'border-border hover:bg-accent',
                  )}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap items-end gap-3">
          {shows('dateRange') && (
            <>
              <Field label="From">
                <Input
                  type="date"
                  value={filters.from}
                  max={filters.to}
                  disabled={busy}
                  onChange={(event) => apply({ from: event.target.value })}
                  className="w-40"
                />
              </Field>
              <Field label="To">
                <Input
                  type="date"
                  value={filters.to}
                  min={filters.from}
                  disabled={busy}
                  onChange={(event) => apply({ to: event.target.value })}
                  className="w-40"
                />
              </Field>
            </>
          )}

          {shows('date') && (
            <Field label="Date">
              <Input
                type="date"
                value={filters.date}
                disabled={busy}
                onChange={(event) => apply({ date: event.target.value })}
                className="w-40"
              />
            </Field>
          )}

          {shows('anchorMonth') && (
            <Field label="Ending month">
              <Input
                type="month"
                value={filters.to.slice(0, 7)}
                disabled={busy}
                onChange={(event) => apply({ to: `${event.target.value}-01` })}
                className="w-40"
              />
            </Field>
          )}

          {shows('monthsBack') && (
            <Picker
              label="Look back"
              value={filters.monthsBack}
              disabled={busy}
              onChange={(value) => apply({ monthsBack: value })}
              options={filterOptions.monthsBack}
              allLabel={null}
            />
          )}

          {shows('class') && (
            <Picker
              label="Class"
              value={filters.className}
              disabled={busy}
              /* The section is cleared with the class: "6" + "C" where 6 has
                 no C section is a filter pair that can only ever be empty. */
              onChange={(value) => apply({ className: value, section: ALL })}
              options={filterOptions.classes}
              allLabel="Every class"
            />
          )}

          {shows('section') && (
            <Picker
              label="Section"
              value={filters.section}
              disabled={busy}
              onChange={(value) => apply({ section: value })}
              options={sectionOptions}
              allLabel="Every section"
            />
          )}

          {shows('gender') && (
            <Picker
              label="Gender"
              value={filters.gender}
              disabled={busy}
              onChange={(value) => apply({ gender: value })}
              options={filterOptions.genders}
              allLabel="Any"
            />
          )}

          {shows('studentStatus') && (
            <Picker
              label="On the roll"
              value={filters.studentStatus}
              disabled={busy}
              onChange={(value) => apply({ studentStatus: value })}
              options={filterOptions.studentStatuses}
              allLabel={null}
            />
          )}

          {shows('threshold') && (
            <Picker
              label="Eligibility threshold"
              value={filters.threshold}
              disabled={busy}
              onChange={(value) => apply({ threshold: value })}
              options={filterOptions.thresholds}
              allLabel={null}
            />
          )}

          {shows('minDays') && (
            <Picker
              label="A run of"
              value={filters.minDays}
              disabled={busy}
              onChange={(value) => apply({ minDays: value })}
              options={filterOptions.minDays}
              allLabel={null}
            />
          )}

          {shows('minMarked') && (
            <Picker
              label="Measured for"
              value={filters.minMarked}
              disabled={busy}
              onChange={(value) => apply({ minMarked: value })}
              options={filterOptions.minMarked}
              allLabel={null}
            />
          )}

          {shows('absenteeStatus') && (
            <Picker
              label="Show"
              value={filters.status}
              disabled={busy}
              onChange={(value) => apply({ status: value })}
              options={filterOptions.absenteeStatuses}
              allLabel={null}
            />
          )}

          {shows('who') && (
            <Picker
              label="Who"
              value={filters.who}
              disabled={busy}
              onChange={(value) => apply({ who: value })}
              options={filterOptions.audiences}
              allLabel={null}
            />
          )}

          {shows('enrolled') && (
            <Picker
              label="Enrolment"
              value={filters.enrolled}
              disabled={busy}
              onChange={(value) => apply({ enrolled: value })}
              options={filterOptions.enrolments}
              allLabel={null}
            />
          )}

          {shows('deviceStatus') && (
            <Picker
              label="Platforms"
              value={filters.deviceStatus}
              disabled={busy}
              onChange={(value) => apply({ deviceStatus: value })}
              options={filterOptions.deviceStatuses}
              allLabel="Every platform"
            />
          )}

          {shows('department') && filterOptions.departments.length > 0 && (
            <Picker
              label="Department"
              value={filters.departmentId}
              disabled={busy}
              onChange={(value) => apply({ departmentId: value })}
              options={filterOptions.departments}
              allLabel="Every department"
            />
          )}

          {shows('staff') && filterOptions.staff.length > 0 && (
            <Picker
              label="Employee"
              value={filters.staffId}
              disabled={busy}
              onChange={(value) => apply({ staffId: value })}
              options={filterOptions.staff}
              allLabel="Everybody"
            />
          )}

          {shows('lateAfter') && (
            <Field label="Late after">
              <Input
                type="time"
                value={filters.lateAfter}
                disabled={busy}
                onChange={(event) => apply({ lateAfter: event.target.value })}
                className="w-32"
              />
            </Field>
          )}

          {active && (
            <Button variant="ghost" size="sm" disabled={busy} onClick={clear}>
              <RotateCcw className="size-4" aria-hidden /> Clear
            </Button>
          )}
        </div>
      </div>

      {error ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive-subtle p-4 text-sm text-destructive">
          {error}
        </div>
      ) : (
        <>
          {/* ---- What was actually asked for ----------------------------- */}
          {view.period && (
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <CalendarRange className="size-4" aria-hidden />
              <span>
                Covering <span className="font-medium text-foreground">{view.period.label}</span>
              </span>
              <Badge variant="secondary" className="tabular-nums">
                {view.totalRecords} row{view.totalRecords === 1 ? '' : 's'}
              </Badge>
            </div>
          )}

          {/* ---- Highlights ---------------------------------------------- */}
          {view.highlights.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-fill-4">
              {view.highlights.map((item) => (
                <div key={item.label} className="rounded-none border bg-card px-4 py-3">
                  <p className="text-xs text-muted-foreground">{item.label}</p>
                  <p className="mt-0.5 text-xl font-semibold tabular-nums">{item.value}</p>
                </div>
              ))}
            </div>
          )}

          <DataTable
            columns={columns}
            data={view.rows}
            isLoading={busy}
            searchPlaceholder="Search this report…"
            getRowId={(_row, index) => String(index)}
            pageSize={50}
            emptyTitle="Nothing to report"
            emptyDescription={EMPTY_DESCRIPTIONS[reportId] ?? 'Nothing matched these filters.'}
            toolbar={(table) =>
              mayExport ? (
                <ExportBar
                  table={table}
                  columns={view.columns}
                  reportId={reportId}
                  title={title}
                  period={view.period?.label ?? null}
                  caveats={view.caveats}
                  schoolName={schoolName}
                />
              ) : null
            }
          />

          {/* ---- Totals --------------------------------------------------- */}
          {view.totals.length > 0 && (
            <div className="flex flex-wrap gap-x-6 gap-y-1 rounded-lg border bg-surface px-4 py-3 text-sm">
              <span className="font-medium">Totals</span>
              {view.totals.map((total) => (
                <span key={total.label} className="text-muted-foreground">
                  {total.label}:{' '}
                  <span className="font-medium text-foreground tabular-nums">{total.value}</span>
                </span>
              ))}
            </div>
          )}

          {/* ---- How to read this ----------------------------------------- */}
          {view.caveats.length > 0 && (
            <div className="rounded-none border bg-card p-4 text-sm">
              <p className="flex items-center gap-1.5 font-medium">
                <Info className="size-4 text-info-strong" aria-hidden />
                How to read this
              </p>
              <ul className="mt-1.5 list-disc space-y-1 pl-5 text-muted-foreground">
                {view.caveats.map((caveat) => (
                  <li key={caveat}>{caveat}</li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Named for what each report counts.
 *
 * "No records matched" under a report built from the terminal roster sends the
 * reader to look at the register, which is not where the gap is.
 */
const EMPTY_DESCRIPTIONS: Record<string, string> = {
  'class-summary': 'No class marked a register in this window.',
  'day-wise': 'Nobody marked a register on any date in this window.',
  'student-ledger': 'No child was marked in this window, so none can be measured.',
  'monthly-trend': 'No class has a marked register in any of these months.',
  shortage: 'Nobody is below the threshold — which is the answer, not an empty screen.',
  irregular: 'Nobody was absent for that many marked days in a row.',
  absentees: 'Nobody on this list for that date. Check the Register Not Marked report if a class looks missing.',
  'late-comers': 'Nobody was marked late in this window.',
  'perfect-attendance': 'Nobody has a clean sheet over this window.',
  'unmarked-days': 'Every class-section marked every day the school ran.',
  'source-mix': 'No register rows at all in this window.',
  'enrolment-gap': 'Everybody in scope already has a device PIN.',
  'device-activity': 'No biometric platforms are registered. Add one under Biometric Platforms.',
  'staff-summary': 'No active staff match these filters.',
  'staff-day-wise': 'No staff attendance was recorded on any date in this window.',
  'staff-late': 'Nobody punched in after the cut-off.',
};

const EMPTY_REPORT: AttendanceReportResult = {
  reportType: 'table',
  columns: [],
  rows: [],
  totalRecords: 0,
  highlights: [],
  totals: [],
  caveats: [],
  period: null,
};

const message = (cause: unknown) =>
  cause instanceof Error ? cause.message : 'An unexpected error occurred';

const display = (value: string | number | null | undefined): string =>
  value === null || value === undefined || value === '' ? '—' : String(value);

/* -------------------------------------------------------------------------- */
/*  Filter controls                                                            */
/* -------------------------------------------------------------------------- */

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      {children}
    </div>
  );
}

function Picker({
  label,
  value,
  options,
  allLabel,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  options: AttendanceFilterOption[];
  /** Null on a control that must hold a value — a threshold cannot be 'any'. */
  allLabel: string | null;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <Field label={label}>
      <Select value={value} disabled={disabled} onValueChange={onChange}>
        <SelectTrigger className="w-44" aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {allLabel !== null && <SelectItem value={ALL}>{allLabel}</SelectItem>}
          {options.map((option) => (
            <SelectItem key={option.key} value={option.key}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

/* -------------------------------------------------------------------------- */
/*  The three ways a report leaves the screen                                  */
/* -------------------------------------------------------------------------- */

/**
 * All three read the table rather than the raw result, so the Columns menu and
 * the search box mean the same thing in the file as they do on screen.
 *
 * Excel used to be a server round trip to `/api/attendance/reports/<id>?format=xlsx`,
 * which deliberately carried the whole report rather than the page. It now goes
 * through the shared bar with the other two: the rows here are already every row
 * the filters returned — `getSortedRowModel` is not paginated — so nothing was
 * lost, and what was gained is that hiding a column now hides it in the file as
 * well. The route still answers for anything else that asks it.
 */
function ExportBar({
  table,
  columns,
  reportId,
  title,
  period,
  caveats,
  schoolName,
}: {
  table: TanStackTable<AttendanceReportRow>;
  columns: AttendanceReportColumn[];
  reportId: string;
  title: string;
  period: string | null;
  caveats: string[];
  schoolName?: string;
}) {
  const shown = table.getVisibleLeafColumns().map((column) => column.id);
  const visible = columns.filter((column) => shown.includes(column.key));
  const rows = table.getSortedRowModel().rows.map((row) => row.original);

  return (
    <ReportExportBar
      pageKey="attendance"
      schoolName={schoolName}
      title={title}
      subtitle={`${period ? `${period} — ` : ''}${rows.length} row(s)`}
      columns={visible}
      rows={rows}
      caveats={caveats}
      filenameBase={reportId}
    />
  );
}
