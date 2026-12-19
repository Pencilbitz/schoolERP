'use client';

import type { ColumnDef, Table as TanStackTable } from '@tanstack/react-table';
import { ChevronDown, Info, RotateCcw } from '@/components/icon-set';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { DataTable } from '@/components/shared/data-table';
import { ReportExportBar } from '@/components/shared/report-export-bar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import type { ClassWiseCountReportResult, TableReportResult } from './queries';

/**
 * The shell every student report is rendered in.
 *
 * The same shell as Admission's, deliberately: a clerk who has learnt where the
 * filters, the headline figures, the search box and the export buttons are on
 * one report module should not have to learn a second arrangement for the next.
 * Filters apply as they are changed rather than on a Submit button — the query
 * is one round trip, and a page that shows a table under filter settings that
 * have not been applied yet is a page that gets misread.
 *
 * The export buttons live in the TABLE's toolbar rather than in the filter bar,
 * so they see what the reader sees: the Columns menu and the search box have
 * already been applied to the rows by the time they are read off the table.
 *
 * `ALL` stands in for 'no filter' because a Radix select cannot hold an empty
 * string as a value — an empty item silently becomes uncontrolled.
 */

const ALL = 'ALL';

interface Option {
  key: string;
  label: string;
}

interface FilterOptions {
  academicSessions: { id: string; name: string }[];
  classes: string[];
  sections: string[];
  incidentCategories: Option[];
  documentStatuses: Option[];
  months: Option[];
  exitReasons: string[];
  /* Added with the wider filter set; optional so an older caller still type-checks. */
  genders?: Option[];
  statuses?: Option[];
  bloodGroups?: string[];
  religions?: string[];
  houses?: Option[];
  severities?: Option[];
  incidentStatuses?: Option[];
  exitStatuses?: Option[];
}

interface Filters {
  session: string;
  className: string;
  section: string;
  startDate: string;
  endDate: string;
  month: string;
  incidentType: string;
  documentStatus: string;
  gender: string;
  studentStatus: string;
  bloodGroup: string;
  religion: string;
  house: string;
  severity: string;
  recordStatus: string;
  exitReason: string;
  admittedFrom: string;
  admittedTo: string;
}

const EMPTY_FILTERS: Filters = {
  session: ALL,
  className: ALL,
  section: ALL,
  startDate: '',
  endDate: '',
  month: ALL,
  incidentType: ALL,
  documentStatus: ALL,
  gender: ALL,
  studentStatus: ALL,
  bloodGroup: ALL,
  religion: ALL,
  house: ALL,
  severity: ALL,
  recordStatus: ALL,
  exitReason: ALL,
  admittedFrom: '',
  admittedTo: '',
};

/**
 * Which controls a report offers.
 *
 * A filter the query ignores is a control that silently does nothing, which is
 * worse than one that is absent — the reader ticks it, the numbers do not move,
 * and they stop trusting the rest of the bar. Both the report key and its
 * numbered code are listed, because a link in circulation may carry either.
 */
type FilterKey =
  | 'session'
  | 'class'
  | 'section'
  | 'month'
  | 'dateRange'
  | 'admittedRange'
  | 'gender'
  | 'studentStatus'
  | 'bloodGroup'
  | 'religion'
  | 'house'
  | 'incidentType'
  | 'severity'
  | 'incidentStatus'
  | 'exitReason'
  | 'exitStatus'
  | 'documentStatus';

const STUDENT_TRAITS: FilterKey[] = ['gender', 'studentStatus', 'bloodGroup', 'religion', 'house'];

const FILTERS_BY_REPORT: Record<string, FilterKey[]> = {
  'class-wise-count-report': ['session', 'class', 'section', ...STUDENT_TRAITS],
  'custom-student-count-report': ['session', 'class', 'section', ...STUDENT_TRAITS, 'admittedRange'],
  'student-count-tally-report': ['session', 'class', 'section', ...STUDENT_TRAITS],
  'student-count-monthly-report': ['session', 'class', 'section', 'gender', 'studentStatus', 'house'],
  'incident-penalty-report': [
    'session', 'class', 'section', 'incidentType', 'severity', 'incidentStatus', 'dateRange', 'gender', 'house',
  ],
  'student-remark-scores-report': [
    'session', 'class', 'section', 'incidentType', 'severity', 'dateRange', 'gender', 'house',
  ],
  'admission-summary-report': ['session', 'class', 'section', 'dateRange', ...STUDENT_TRAITS],
  'exit-tc-report': ['session', 'class', 'section', 'dateRange', 'exitReason', 'exitStatus', 'gender'],
  'custom-student-filter-report': [
    'session', 'class', 'section', ...STUDENT_TRAITS, 'admittedRange',
  ],
  'birthday-calendar-report': ['class', 'section', 'month', 'dateRange', 'gender', 'house', 'studentStatus'],
  'sibling-directory-report': ['class', 'section'],
  'document-compliance-report': [
    'session', 'class', 'section', 'documentStatus', 'gender', 'studentStatus', 'house',
  ],
  'portal-activity-report': ['session', 'class', 'section', 'gender', 'studentStatus', 'house'],
};

const CODE_ALIASES: Record<string, string> = {
  '1.1': 'class-wise-count-report',
  '1.2': 'custom-student-count-report',
  '1.3': 'student-count-tally-report',
  '1.4': 'student-count-monthly-report',
  '2.1': 'incident-penalty-report',
  '2.2': 'student-remark-scores-report',
  '3.1': 'admission-summary-report',
  '3.2': 'exit-tc-report',
  '4.1': 'custom-student-filter-report',
  '5.1': 'birthday-calendar-report',
  '5.2': 'sibling-directory-report',
  '6.1': 'document-compliance-report',
  '7.1': 'portal-activity-report',
};

/** A report nobody has declared still gets the three everything understands. */
const DEFAULT_FILTERS: FilterKey[] = ['session', 'class', 'section'];

function filtersFor(reportId: string): FilterKey[] {
  return FILTERS_BY_REPORT[CODE_ALIASES[reportId] ?? reportId] ?? DEFAULT_FILTERS;
}

/** A row on screen, whichever shape the report came back in. */
type Row = Record<string, string | number | null>;

interface ReportDetailViewProps {
  reportId: string;
  filterOptions: FilterOptions;
  /** From the catalogue, so the table is not the first thing that names it. */
  title?: string;
  description?: string;
  /** Heads the printed sheet and the workbook. */
  schoolName?: string;
}

export function ReportDetailView({
  reportId,
  filterOptions,
  title,
  schoolName,
}: ReportDetailViewProps) {
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [matrixData, setMatrixData] = useState<ClassWiseCountReportResult | null>(null);
  const [tableData, setTableData] = useState<TableReportResult | null>(null);

  const offered = useMemo(() => new Set(filtersFor(reportId)), [reportId]);
  const shows = useCallback((key: FilterKey) => offered.has(key), [offered]);

  /**
   * The report, fetched but not stored.
   *
   * Split from the state it lands in so the first load can run inside an
   * effect without setting state synchronously in the effect body: `loading`
   * starts true, and every setState below happens in a promise callback.
   */
  const requestReport = useCallback(
    async (next: Filters): Promise<ClassWiseCountReportResult | TableReportResult> => {
      const params = new URLSearchParams({ class: next.className, section: next.section });

      // Only what this report offers. A stray `severity=` on a report with no
      // severity control would be ignored by the server anyway, but a URL that
      // carries filters the screen cannot show is a URL that cannot be trusted
      // when it is pasted into a message.
      const send = (key: FilterKey, name: string, value: string) => {
        if (!offered.has(key)) return;
        if (!value || value === ALL) return;
        params.append(name, value);
      };

      send('session', 'academicSessionId', next.session);
      send('dateRange', 'startDate', next.startDate);
      send('dateRange', 'endDate', next.endDate);
      send('admittedRange', 'admittedFrom', next.admittedFrom);
      send('admittedRange', 'admittedTo', next.admittedTo);
      send('month', 'month', next.month);
      send('incidentType', 'incidentType', next.incidentType);
      send('severity', 'severity', next.severity);
      send('incidentStatus', 'recordStatus', next.recordStatus);
      send('exitStatus', 'recordStatus', next.recordStatus);
      send('exitReason', 'exitReason', next.exitReason);
      send('documentStatus', 'documentStatus', next.documentStatus);
      send('gender', 'gender', next.gender);
      send('studentStatus', 'studentStatus', next.studentStatus);
      send('bloodGroup', 'bloodGroup', next.bloodGroup);
      send('religion', 'religion', next.religion);
      send('house', 'house', next.house);

      const res = await fetch(`/api/student/reports/${reportId}?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load report data');
      return json.data;
    },
    [reportId, offered],
  );

  const consume = useCallback((data: ClassWiseCountReportResult | TableReportResult) => {
    if (data?.reportType === 'table') {
      setTableData(data);
      setMatrixData(null);
    } else {
      setMatrixData(data as ClassWiseCountReportResult);
      setTableData(null);
    }
  }, []);

  // The first load. Nothing here runs before the fetch resolves, and the table
  // is already in its loading state.
  useEffect(() => {
    let alive = true;
    requestReport(EMPTY_FILTERS)
      .then((data) => {
        if (alive) consume(data);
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
  }, [requestReport, consume]);

  /** Every load after the first one, from a filter the reader changed. */
  const fetchReportData = useCallback(
    (next: Filters) => {
      setLoading(true);
      setError(null);
      requestReport(next)
        .then(consume)
        .catch((cause: unknown) => setError(message(cause)))
        .finally(() => setLoading(false));
    },
    [requestReport, consume],
  );

  const apply = (patch: Partial<Filters>) => {
    const next = { ...filters, ...patch };
    setFilters(next);
    fetchReportData(next);
  };

  const clear = () => {
    setFilters(EMPTY_FILTERS);
    fetchReportData(EMPTY_FILTERS);
  };

  const active = useMemo(
    () =>
      (Object.keys(EMPTY_FILTERS) as (keyof Filters)[]).some(
        (key) => filters[key] !== EMPTY_FILTERS[key],
      ),
    [filters],
  );

  /* ---- The two shapes, flattened into one table ------------------------- */

  const view = useMemo(
    () => flatten(matrixData, tableData, reportId),
    [matrixData, tableData, reportId],
  );

  const columns = useMemo<ColumnDef<Row, unknown>[]>(
    () =>
      view.columns.map((column) => ({
        id: column.key,
        header: column.label,
        meta: { label: column.label, align: 'center' as const },
        accessorFn: (row) => row[column.key],
        cell: ({ row }) => (
          <span className={cn('block text-center text-sm', column.numeric && 'tabular-nums')}>
            {display(row.original[column.key])}
          </span>
        ),
      })),
    [view.columns],
  );

  const reportName = title ?? 'Student report';

  return (
    <div className="space-y-4">
      {/* ---- Filters ------------------------------------------------------ */}
      <div className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4">
        {shows('session') && (
          <Picker
            label="Academic year"
            value={filters.session}
            disabled={loading}
            onChange={(value) => apply({ session: value })}
            options={filterOptions.academicSessions.map((item) => ({
              value: item.id,
              label: item.name,
            }))}
            allLabel="Every year"
          />
        )}

        {shows('class') && (
          <Field label="Class">
            <ClassPicker
              classes={filterOptions.classes}
              disabled={loading}
              selected={
                filters.className === ALL
                  ? []
                  : filters.className
                      .split(',')
                      .map((name) => name.trim())
                      .filter(Boolean)
              }
              onChange={(selected) =>
                apply({ className: selected.length === 0 ? ALL : selected.join(',') })
              }
            />
          </Field>
        )}

        {shows('section') && (
          <Picker
            label="Section"
            value={filters.section}
            disabled={loading}
            onChange={(value) => apply({ section: value })}
            options={filterOptions.sections.map((name) => ({ value: name, label: name }))}
            allLabel="Every section"
          />
        )}

        {shows('gender') && (
          <Picker
            label="Gender"
            value={filters.gender}
            disabled={loading}
            onChange={(value) => apply({ gender: value })}
            options={(filterOptions.genders ?? []).map(toOption)}
            allLabel="Any gender"
          />
        )}

        {shows('studentStatus') && (
          <Picker
            label="On the roll"
            value={filters.studentStatus}
            disabled={loading}
            onChange={(value) => apply({ studentStatus: value })}
            options={(filterOptions.statuses ?? []).map(toOption)}
            allLabel="Everybody"
          />
        )}

        {shows('bloodGroup') && (filterOptions.bloodGroups ?? []).length > 0 && (
          <Picker
            label="Blood group"
            value={filters.bloodGroup}
            disabled={loading}
            onChange={(value) => apply({ bloodGroup: value })}
            options={(filterOptions.bloodGroups ?? []).map((name) => ({ value: name, label: name }))}
            allLabel="Any group"
          />
        )}

        {shows('religion') && (filterOptions.religions ?? []).length > 0 && (
          <Picker
            label="Religion"
            value={filters.religion}
            disabled={loading}
            onChange={(value) => apply({ religion: value })}
            options={(filterOptions.religions ?? []).map((name) => ({ value: name, label: name }))}
            allLabel="Any religion"
          />
        )}

        {shows('house') && (filterOptions.houses ?? []).length > 0 && (
          <Picker
            label="House"
            value={filters.house}
            disabled={loading}
            onChange={(value) => apply({ house: value })}
            options={(filterOptions.houses ?? []).map(toOption)}
            allLabel="Every house"
          />
        )}

        {shows('month') && (
          <Picker
            label="Birth month"
            value={filters.month}
            disabled={loading}
            onChange={(value) => apply({ month: value })}
            options={filterOptions.months.map(toOption)}
            /* Not 'Every month'. With no month and no dates the report lists
               the current month and the next one — which is the point of an
               upcoming-birthdays list, but it is not everybody. */
            allLabel="This month and next"
          />
        )}

        {shows('incidentType') && (
          <Picker
            label="Incident category"
            value={filters.incidentType}
            disabled={loading}
            onChange={(value) => apply({ incidentType: value })}
            options={filterOptions.incidentCategories.map(toOption)}
            allLabel="Every category"
          />
        )}

        {shows('severity') && (
          <Picker
            label="Severity"
            value={filters.severity}
            disabled={loading}
            onChange={(value) => apply({ severity: value })}
            options={(filterOptions.severities ?? []).map(toOption)}
            allLabel="Any severity"
          />
        )}

        {shows('incidentStatus') && (
          <Picker
            label="Incident status"
            value={filters.recordStatus}
            disabled={loading}
            onChange={(value) => apply({ recordStatus: value })}
            options={(filterOptions.incidentStatuses ?? []).map(toOption)}
            allLabel="Any status"
          />
        )}

        {shows('exitReason') && (
          <Picker
            label="Reason"
            value={filters.exitReason}
            disabled={loading}
            onChange={(value) => apply({ exitReason: value })}
            options={filterOptions.exitReasons.map((name) => ({ value: name, label: name }))}
            allLabel="Any reason"
          />
        )}

        {shows('exitStatus') && (
          <Picker
            label="TC status"
            value={filters.recordStatus}
            disabled={loading}
            onChange={(value) => apply({ recordStatus: value })}
            options={(filterOptions.exitStatuses ?? []).map(toOption)}
            allLabel="Any status"
          />
        )}

        {shows('documentStatus') && (
          <Picker
            label="Document status"
            value={filters.documentStatus}
            disabled={loading}
            onChange={(value) => apply({ documentStatus: value })}
            options={filterOptions.documentStatuses.map(toOption)}
            allLabel="Any status"
          />
        )}

        {shows('dateRange') && (
          <>
            <Field label="From">
              <Input
                type="date"
                value={filters.startDate}
                disabled={loading}
                onChange={(event) => apply({ startDate: event.target.value })}
                className="w-40"
              />
            </Field>
            <Field label="To">
              <Input
                type="date"
                value={filters.endDate}
                disabled={loading}
                onChange={(event) => apply({ endDate: event.target.value })}
                className="w-40"
              />
            </Field>
          </>
        )}

        {shows('admittedRange') && (
          <>
            <Field label="Admitted from">
              <Input
                type="date"
                value={filters.admittedFrom}
                disabled={loading}
                onChange={(event) => apply({ admittedFrom: event.target.value })}
                className="w-40"
              />
            </Field>
            <Field label="Admitted to">
              <Input
                type="date"
                value={filters.admittedTo}
                disabled={loading}
                onChange={(event) => apply({ admittedTo: event.target.value })}
                className="w-40"
              />
            </Field>
          </>
        )}

        {active && (
          <Button variant="ghost" size="sm" disabled={loading} onClick={clear}>
            <RotateCcw className="size-4" aria-hidden /> Clear
          </Button>
        )}
      </div>

      {error ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive-subtle p-4 text-sm text-destructive">
          {error}
        </div>
      ) : (
        <>
          {/* ---- Highlights ---------------------------------------------- */}
          {view.highlights.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-fill-4">
              {view.highlights.map((item) => (
                <div key={item.label} className="rounded-xl border bg-card px-4 py-3">
                  <p className="text-xs text-muted-foreground">{item.label}</p>
                  <p className="mt-0.5 text-xl font-semibold tabular-nums">{item.value}</p>
                </div>
              ))}
            </div>
          )}

          <DataTable
            columns={columns}
            data={view.rows}
            isLoading={loading}
            searchPlaceholder="Search this report…"
            getRowId={(_row, index) => String(index)}
            pageSize={50}
            emptyTitle="Nothing to report"
            emptyDescription="No records matched these filters."
            toolbar={(table) => (
              <ExportBar
                  table={table}
                  columns={view.columns}
                  reportId={reportId}
                  title={reportName}
                  caveats={view.caveats}
                  schoolName={schoolName}
                />
            )}
          />

          {/* ---- Totals --------------------------------------------------- */}
          {view.totals.length > 0 && (
            <div className="flex flex-wrap gap-x-6 gap-y-1 rounded-lg border bg-surface px-4 py-3 text-sm">
              <span className="font-medium">Totals</span>
              {view.totals.map((total) => (
                <span key={total.label} className="text-muted-foreground">
                  {total.label}:{' '}
                  <span className="font-medium tabular-nums text-foreground">{total.value}</span>
                </span>
              ))}
            </div>
          )}

          {/* ---- What this does not count --------------------------------- */}
          {view.caveats.length > 0 && (
            <div className="rounded-xl border bg-card p-4 text-sm">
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

/* -------------------------------------------------------------------------- */
/*  One table, whichever shape came back                                       */
/* -------------------------------------------------------------------------- */

interface ViewColumn {
  key: string;
  label: string;
  numeric?: boolean;
}

interface View {
  columns: ViewColumn[];
  rows: Row[];
  highlights: { label: string; value: string }[];
  totals: { label: string; value: string }[];
  caveats: string[];
}

const EMPTY_VIEW: View = { columns: [], rows: [], highlights: [], totals: [], caveats: [] };

/**
 * The class-strength matrix and the flat lists, rendered by the same table.
 *
 * The matrix used to have a hand-rolled table of its own with the grand total
 * welded into the last row — which meant it could not be sorted, searched or
 * column-toggled, and the total row sorted itself into the middle of the
 * classes the moment anybody tried. Its totals now sit in the strip under the
 * table, where the totals of every other report already are.
 */
function flatten(
  matrix: ClassWiseCountReportResult | null,
  table: TableReportResult | null,
  reportId: string,
): View {
  if (matrix) {
    const columns: ViewColumn[] = [
      { key: 'className', label: 'Class' },
      ...matrix.sectionsList.map((section) => ({
        key: `section:${section}`,
        label: `Section ${section}`,
        numeric: true,
      })),
      { key: 'total', label: 'Total', numeric: true },
      { key: 'male', label: 'Boys', numeric: true },
      { key: 'female', label: 'Girls', numeric: true },
    ];

    const rows: Row[] = matrix.rows.map((row) => {
      const flat: Row = {
        className: row.className,
        total: row.total,
        male: row.male ?? 0,
        female: row.female ?? 0,
      };
      for (const section of matrix.sectionsList) {
        flat[`section:${section}`] = row.sectionCounts[section] ?? 0;
      }
      return flat;
    });

    const boys = matrix.rows.reduce((running, row) => running + (row.male ?? 0), 0);
    const girls = matrix.rows.reduce((running, row) => running + (row.female ?? 0), 0);

    return {
      columns,
      rows,
      highlights: [
        { label: 'Classes', value: matrix.rows.length.toLocaleString('en-IN') },
        { label: 'Students', value: matrix.grandTotal.toLocaleString('en-IN') },
        { label: 'Boys', value: boys.toLocaleString('en-IN') },
        { label: 'Girls', value: girls.toLocaleString('en-IN') },
      ],
      totals: [
        ...matrix.sectionsList.map((section) => ({
          label: `Section ${section}`,
          value: (matrix.totals[section] ?? 0).toLocaleString('en-IN'),
        })),
        { label: 'Grand total', value: matrix.grandTotal.toLocaleString('en-IN') },
      ],
      caveats: [
        'Counts are of students on the roll in the academic session chosen in the sidebar.',
        'A class with no students in a section shows a zero, not a blank.',
      ],
    };
  }

  if (table) {
    return {
      // A column of counts is read down its right edge. The server sends the
      // label and the key; whether it is a number is visible in the rows.
      columns: table.columns.map((column) => ({
        key: column.key,
        label: column.label,
        numeric: table.rows.some((row) => typeof row[column.key] === 'number'),
      })),
      rows: table.rows,
      highlights: highlightsFor(table),
      totals: [],
      caveats: CAVEATS[reportId] ?? [],
    };
  }

  return EMPTY_VIEW;
}

/**
 * What a report does not say on its face.
 *
 * Keyed by report, and short. The birthday one exists because 'no month
 * chosen' does not mean 'every month' there, and a reader who exports the
 * list to post cards would otherwise have half a year missing without ever
 * being told.
 */
const CAVEATS: Record<string, string[]> = {
  'birthday-calendar-report': [
    'With no month and no dates chosen, this lists birthdays in the current month and the next one.',
    'Ages are the age the child reaches on this calendar year’s birthday.',
  ],
  'exit-tc-report': [
    'Students who have left are included whatever their current status on the roll.',
  ],
  'document-compliance-report': [
    'The columns are your school’s own document checklist. A document asked only of certain classes shows “Not required” for the rest and is not counted as missing.',
  ],
  'student-remark-scores-report': [
    'The score starts at 100 and comes down 20 for a serious incident, 10 for a major one and 5 for a minor one. It stops at zero.',
  ],
  'student-count-monthly-report': [
    'Total enrolled is admissions minus students who left in that month, so it can fall as well as rise.',
  ],
};

/** A headline or two, from whatever the report happens to have counted. */
function highlightsFor(table: TableReportResult): { label: string; value: string }[] {
  const highlights = [{ label: 'Rows', value: table.totalRecords.toLocaleString('en-IN') }];

  // A report that already carries its own summary line — the blood group tally
  // does — must not have that line added in again, or the headline comes out at
  // twice the school.
  const first = table.columns[0]?.key;
  const body = first
    ? table.rows.filter((row) => String(row[first] ?? '').toLowerCase() !== 'all classes')
    : table.rows;

  // Sum the columns worth summing rather than naming each report's own: a
  // 'Total' column means the same thing wherever it appears.
  for (const key of ['total', 'Total', 'admissions', 'missing']) {
    const column = table.columns.find((candidate) => candidate.key === key);
    if (!column) continue;
    const sum = body.reduce((running, row) => running + Number(row[key] ?? 0), 0);
    if (sum > 0) {
      highlights.push({ label: column.label === 'Total' ? 'Students' : column.label, value: sum.toLocaleString('en-IN') });
    }
    break;
  }

  return highlights;
}

const message = (cause: unknown) =>
  cause instanceof Error ? cause.message : 'An unexpected error occurred';

const display = (value: string | number | null | undefined): string =>
  value === null || value === undefined || value === '' ? '—' : String(value);

/* -------------------------------------------------------------------------- */
/*  Filter controls                                                            */
/* -------------------------------------------------------------------------- */

/** The server hands out `{key,label}`; the picker wants `{value,label}`. */
const toOption = (option: Option) => ({ value: option.key, label: option.label });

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
  options: { value: string; label: string }[];
  allLabel: string;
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
          <SelectItem value={ALL}>{allLabel}</SelectItem>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

/**
 * Class is the one filter that takes more than one value.
 *
 * 'Nursery and KG, but not the primary years' is a question somebody actually
 * asks, and a single-value select answers it by making them run the report
 * twice and add the columns up by hand.
 */
function ClassPicker({
  classes,
  selected,
  disabled,
  onChange,
}: {
  classes: string[];
  selected: string[];
  disabled: boolean;
  onChange: (selected: string[]) => void;
}) {
  const [open, setOpen] = useState(false);

  const allSelected = classes.length > 0 && classes.every((name) => selected.includes(name));
  const someSelected = selected.length > 0 && !allSelected;

  const label =
    selected.length === 0
      ? 'Every class'
      : selected.length === 1
        ? selected[0]
        : `${selected.length} classes`;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label="Class"
          className={cn(
            'flex h-9 w-44 items-center justify-between gap-2 rounded-md border border-input bg-background px-3 py-2 text-sm',
            'transition-colors hover:bg-accent/40 disabled:cursor-not-allowed disabled:opacity-50',
            'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            selected.length === 0 && 'text-muted-foreground',
          )}
        >
          <span className="truncate">{label}</span>
          <ChevronDown
            className={cn('size-4 shrink-0 opacity-50 transition-transform', open && 'rotate-180')}
            aria-hidden
          />
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="p-0"
        align="start"
        style={{ width: 'var(--radix-popover-trigger-width)', minWidth: '220px' }}
      >
        <button
          type="button"
          onClick={() => onChange(allSelected ? [] : [...classes])}
          className="flex w-full items-center gap-2.5 border-b px-3 py-2.5 text-left text-sm hover:bg-accent/40"
        >
          <Tick checked={allSelected} partial={someSelected} />
          <span className="font-medium">Every class</span>
          {selected.length > 0 && (
            <span className="ml-auto text-xs text-muted-foreground tabular-nums">
              {selected.length}/{classes.length}
            </span>
          )}
        </button>

        <div className="max-h-64 overflow-y-auto py-1">
          {classes.map((name) => {
            const checked = selected.includes(name);
            return (
              <button
                key={name}
                type="button"
                onClick={() =>
                  onChange(
                    checked ? selected.filter((item) => item !== name) : [...selected, name],
                  )
                }
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm hover:bg-accent/40"
              >
                <Tick checked={checked} />
                <span className="truncate">{name}</span>
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function Tick({ checked, partial = false }: { checked: boolean; partial?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors',
        checked ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-background',
      )}
    >
      {checked && (
        <svg viewBox="0 0 12 10" fill="none" className="size-3">
          <path
            d="M1.5 5L4.5 8L10.5 1.5"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
      {!checked && partial && <span className="block h-0.5 w-2 rounded-full bg-primary" />}
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/*  The two ways a report leaves the screen                                    */
/* -------------------------------------------------------------------------- */

/**
 * All three read the table rather than the raw result, so the Columns menu and
 * the search box mean the same thing in the file as they do on screen.
 */
function ExportBar({
  table,
  columns,
  reportId,
  title,
  caveats,
  schoolName,
}: {
  table: TanStackTable<Row>;
  columns: ViewColumn[];
  reportId: string;
  title: string;
  caveats: string[];
  schoolName?: string;
}) {
  const shown = table.getVisibleLeafColumns().map((column) => column.id);
  const visible = columns.filter((column) => shown.includes(column.key));
  const rows = table.getSortedRowModel().rows.map((row) => row.original);

  return (
    <ReportExportBar
      pageKey="students"
      schoolName={schoolName}
      title={title}
      columns={visible}
      rows={rows}
      caveats={caveats}
      filenameBase={reportId}
    />
  );
}
