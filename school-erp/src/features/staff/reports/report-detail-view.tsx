'use client';

import type { ColumnDef, Table as TanStackTable } from '@tanstack/react-table';
import { Info, RotateCcw } from '@/components/icon-set';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { DataTable } from '@/components/shared/data-table';
import { ReportExportBar } from '@/components/shared/report-export-bar';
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
  StaffFilterOption,
  StaffFilterOptions,
  StaffReportColumn,
  StaffReportResult,
  StaffReportRow,
} from './queries';

/**
 * The shell every staff report is rendered in.
 *
 * The same shell as the students' reports, deliberately: a clerk who has learnt
 * where the filters, the headline figures, the search box and the export
 * buttons are on one report module should not have to learn a second
 * arrangement for the next one.
 *
 * ── What went ──────────────────────────────────────────────────────────────
 * Five reports, five different screens. One drew its own page header inside the
 * page that already had one, and its own breadcrumb under that, in hardcoded
 * `bg-white` and `text-gray-900` — so in dark mode it was white text on white.
 * Three had Export buttons wired to nothing at all: Excel, PDF and Print were
 * `<Button>` with no `onClick`, which is worse than no button, because somebody
 * presses it and concludes the export is broken rather than absent. Two had
 * per-row action menus offering 'Send Greeting' and 'View Staff Details' that
 * also did nothing. All five paginated by hand, in three different styles.
 *
 * There is now one filter bar, one table, one pair of exports that both read
 * what is actually on screen, and one place to fix any of it.
 *
 * Filters apply as they are changed rather than behind a Submit button — the
 * query is one round trip, and a page showing a table under filter settings
 * that have not been applied yet is a page that gets misread.
 *
 * `ALL` stands in for 'no filter' because a Radix select cannot hold an empty
 * string as a value — an empty item silently becomes uncontrolled.
 */

const ALL = 'ALL';

/** Every control the staff reports between them offer. */
export type StaffFilterKey =
  | 'department'
  | 'designation'
  | 'group'
  | 'gender'
  | 'status'
  | 'bloodGroup'
  | 'religion'
  | 'maritalStatus'
  | 'employmentType'
  | 'category'
  | 'qualification'
  | 'login'
  | 'reportingHead'
  | 'month'
  | 'joinedRange'
  | 'birthdayRange'
  | 'groupBy'
  | 'session'
  | 'class'
  | 'section'
  | 'subject'
  | 'teacher'
  | 'board'
  | 'weekday';

interface Filters {
  departmentId: string;
  designationId: string;
  groupId: string;
  gender: string;
  status: string;
  bloodGroup: string;
  religion: string;
  maritalStatus: string;
  employmentType: string;
  category: string;
  qualification: string;
  loginEnabled: string;
  reportingHeadId: string;
  month: string;
  joinedFrom: string;
  joinedTo: string;
  bornFrom: string;
  bornTo: string;
  groupBy: string;
  academicSessionId: string;
  classId: string;
  sectionId: string;
  subjectId: string;
  staffId: string;
  board: string;
  weekday: string;
}

const EMPTY_FILTERS: Filters = {
  departmentId: ALL,
  designationId: ALL,
  groupId: ALL,
  gender: ALL,
  status: ALL,
  bloodGroup: ALL,
  religion: ALL,
  maritalStatus: ALL,
  employmentType: ALL,
  category: ALL,
  qualification: ALL,
  loginEnabled: ALL,
  reportingHeadId: ALL,
  month: ALL,
  joinedFrom: '',
  joinedTo: '',
  bornFrom: '',
  bornTo: '',
  groupBy: 'department',
  academicSessionId: ALL,
  classId: ALL,
  sectionId: ALL,
  subjectId: ALL,
  staffId: ALL,
  board: ALL,
  weekday: ALL,
};

/**
 * Which controls each report offers.
 *
 * A filter the query ignores is a control that silently does nothing, which is
 * worse than one that is absent — somebody sets it, the numbers do not move,
 * and they stop trusting the rest of the bar. The old birthday report offered
 * exactly two filters and the joinees report one; both had every trait in the
 * table but no way to narrow on any of it.
 */
const STAFF_TRAITS: StaffFilterKey[] = [
  'gender',
  'status',
  'employmentType',
  'bloodGroup',
  'religion',
  'maritalStatus',
  'category',
  'qualification',
];

const FILTERS_BY_REPORT: Record<string, StaffFilterKey[]> = {
  'custom-list': [
    'department',
    'designation',
    'group',
    ...STAFF_TRAITS,
    'login',
    'reportingHead',
    'joinedRange',
  ],
  'custom-report': ['department', 'designation', 'group', ...STAFF_TRAITS, 'login', 'joinedRange'],
  'custom-count': ['groupBy', 'department', 'designation', 'group', ...STAFF_TRAITS, 'joinedRange'],
  birthday: [
    'month',
    'birthdayRange',
    'department',
    'designation',
    'group',
    'gender',
    'status',
    'employmentType',
    'bloodGroup',
  ],
  joinees: [
    'joinedRange',
    'month',
    'department',
    'designation',
    'group',
    'gender',
    'status',
    'employmentType',
    'reportingHead',
  ],
  'classroom-resource-consumption': [
    'session',
    'class',
    'section',
    'subject',
    'teacher',
    'board',
    'weekday',
  ],
};

/** Older links carry the numbered code rather than the slug. */
const CODE_ALIASES: Record<string, string> = {
  '1.1': 'custom-list',
  '1.2': 'custom-report',
  '1.3': 'custom-count',
  '2.1': 'birthday',
  '2.2': 'joinees',
  '3.1': 'classroom-resource-consumption',
};

/** A report nobody has declared still gets the three everything understands. */
const DEFAULT_FILTERS: StaffFilterKey[] = ['department', 'designation', 'status'];

export function filtersFor(reportId: string): StaffFilterKey[] {
  return FILTERS_BY_REPORT[CODE_ALIASES[reportId] ?? reportId] ?? DEFAULT_FILTERS;
}

interface StaffReportDetailViewProps {
  reportId: string;
  filterOptions: StaffFilterOptions;
  /** From the catalogue, so the table is not the first thing that names it. */
  title: string;
  /** Extra controls between the filter bar and the table — the field picker. */
  aside?: React.ReactNode;
  /** Appended to every request. The builder sends its ticked columns this way. */
  extraParams?: Record<string, string>;
  /** Heads the printed sheet and the workbook. */
  schoolName?: string;
}

export function StaffReportDetailView({
  reportId,
  filterOptions,
  title,
  aside,
  extraParams,
  schoolName,
}: StaffReportDetailViewProps) {
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<StaffReportResult | null>(null);
  /** Which request the table on screen was built from — see the effect below. */
  const [builtFrom, setBuiltFrom] = useState<string | null>(null);

  const offered = useMemo(() => new Set(filtersFor(reportId)), [reportId]);
  const shows = useCallback((key: StaffFilterKey) => offered.has(key), [offered]);

  // Serialised, so a changed field selection is a new value rather than a new
  // object identity on every render — which would refetch forever.
  const extra = useMemo(() => new URLSearchParams(extraParams ?? {}).toString(), [extraParams]);

  const requestReport = useCallback(
    async (next: Filters): Promise<StaffReportResult> => {
      const params = new URLSearchParams(extra);

      // Only what this report offers. A stray `religion=` on a report with no
      // religion control would be ignored by the server anyway, but a URL
      // carrying filters the screen cannot show is a URL that cannot be trusted
      // when somebody pastes it into a message.
      const send = (key: StaffFilterKey, name: string, value: string) => {
        if (!offered.has(key)) return;
        if (!value || value === ALL) return;
        params.set(name, value);
      };

      send('department', 'departmentId', next.departmentId);
      send('designation', 'designationId', next.designationId);
      send('group', 'groupId', next.groupId);
      send('gender', 'gender', next.gender);
      send('status', 'status', next.status);
      send('bloodGroup', 'bloodGroup', next.bloodGroup);
      send('religion', 'religion', next.religion);
      send('maritalStatus', 'maritalStatus', next.maritalStatus);
      send('employmentType', 'employmentType', next.employmentType);
      send('category', 'category', next.category);
      send('qualification', 'qualification', next.qualification);
      send('login', 'loginEnabled', next.loginEnabled);
      send('reportingHead', 'reportingHeadId', next.reportingHeadId);
      send('month', 'month', next.month);
      send('joinedRange', 'joinedFrom', next.joinedFrom);
      send('joinedRange', 'joinedTo', next.joinedTo);
      send('birthdayRange', 'bornFrom', next.bornFrom);
      send('birthdayRange', 'bornTo', next.bornTo);
      send('groupBy', 'groupBy', next.groupBy);
      send('session', 'academicSessionId', next.academicSessionId);
      send('class', 'classId', next.classId);
      send('section', 'sectionId', next.sectionId);
      send('subject', 'subjectId', next.subjectId);
      send('teacher', 'staffId', next.staffId);
      send('board', 'board', next.board);
      send('weekday', 'weekday', next.weekday);

      const response = await fetch(`/api/staff/reports/${reportId}?${params.toString()}`);
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || 'Failed to load report data');
      return json.data as StaffReportResult;
    },
    [reportId, offered, extra],
  );

  /**
   * The first load, and any later one the caller caused by changing what it
   * asks for — the builder ticking a column.
   *
   * Nothing here sets state synchronously in the effect body: `loading` starts
   * true and every setState below happens in a promise callback. That is not
   * style. A synchronous setState in an effect re-renders before the browser
   * paints, and React's own lint rule refuses it.
   *
   * The spinner on a *later* load therefore cannot come from a flag set here.
   * It is derived instead: `builtFrom` records the request the table on screen
   * was built from, so the moment `extra` changes the table reads as stale
   * until the answer lands.
   *
   * `filters` is deliberately not a dependency. A filter change goes through
   * `apply`, which is an event handler and fetches with the value it just set;
   * listing it here as well would fetch the same report twice per click.
   */
  useEffect(() => {
    let alive = true;
    requestReport(filters)
      .then((data) => {
        if (!alive) return;
        setReport(data);
        setBuiltFrom(extra);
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
   * This one may flip `loading` on the spot: it runs from a click handler, not
   * from an effect, which is exactly where a synchronous setState belongs.
   */
  const fetchReport = useCallback(
    (next: Filters) => {
      setLoading(true);
      setError(null);
      requestReport(next)
        .then((data) => {
          setReport(data);
          setBuiltFrom(extra);
        })
        .catch((cause: unknown) => setError(message(cause)))
        .finally(() => setLoading(false));
    },
    [requestReport, extra],
  );

  const apply = (patch: Partial<Filters>) => {
    const next = { ...filters, ...patch };
    setFilters(next);
    fetchReport(next);
  };

  const clear = () => {
    setFilters(EMPTY_FILTERS);
    fetchReport(EMPTY_FILTERS);
  };

  const active = useMemo(
    () =>
      (Object.keys(EMPTY_FILTERS) as (keyof Filters)[]).some(
        (key) => filters[key] !== EMPTY_FILTERS[key],
      ),
    [filters],
  );

  const view = report ?? EMPTY_REPORT;

  // Stale the instant the caller asks for something else, so a ticked column
  // does not leave the old table sitting there looking settled.
  const busy = loading || builtFrom !== extra;

  const columns = useMemo<ColumnDef<StaffReportRow, unknown>[]>(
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
      <div className="flex flex-wrap items-end gap-3 rounded-none border bg-card p-4">
        {shows('groupBy') && (
          <Picker
            label="Count by"
            value={filters.groupBy}
            disabled={busy}
            onChange={(value) => apply({ groupBy: value })}
            options={filterOptions.countGroups}
            /* No 'all' here: a count report has to be grouped by something,
               and department is the answer when nobody has said otherwise. */
            allLabel={null}
          />
        )}

        {shows('department') && (
          <Picker
            label="Department"
            value={filters.departmentId}
            disabled={busy}
            onChange={(value) => apply({ departmentId: value })}
            options={filterOptions.departments}
            allLabel="Every department"
          />
        )}

        {shows('designation') && (
          <Picker
            label="Designation"
            value={filters.designationId}
            disabled={busy}
            onChange={(value) => apply({ designationId: value })}
            options={filterOptions.designations}
            allLabel="Every designation"
          />
        )}

        {shows('group') && filterOptions.groups.length > 0 && (
          <Picker
            label="Staff group"
            value={filters.groupId}
            disabled={busy}
            onChange={(value) => apply({ groupId: value })}
            options={filterOptions.groups}
            allLabel="Every group"
          />
        )}

        {shows('gender') && (
          <Picker
            label="Gender"
            value={filters.gender}
            disabled={busy}
            onChange={(value) => apply({ gender: value })}
            options={filterOptions.genders}
            allLabel="Any gender"
          />
        )}

        {shows('status') && (
          <Picker
            label="On the books"
            value={filters.status}
            disabled={busy}
            onChange={(value) => apply({ status: value })}
            options={filterOptions.statuses}
            /* Deliberately not 'Everybody': with nothing chosen these reports
               show active staff only, and leavers have to be asked for by
               name — a headcount that silently included them would be wrong
               in a way nobody would notice on the screen. */
            allLabel="Active only (default)"
          />
        )}

        {shows('employmentType') && filterOptions.employmentTypes.length > 0 && (
          <Picker
            label="Employment type"
            value={filters.employmentType}
            disabled={busy}
            onChange={(value) => apply({ employmentType: value })}
            options={asOptions(filterOptions.employmentTypes)}
            allLabel="Any type"
          />
        )}

        {shows('bloodGroup') && filterOptions.bloodGroups.length > 0 && (
          <Picker
            label="Blood group"
            value={filters.bloodGroup}
            disabled={busy}
            onChange={(value) => apply({ bloodGroup: value })}
            options={asOptions(filterOptions.bloodGroups)}
            allLabel="Any group"
          />
        )}

        {shows('religion') && filterOptions.religions.length > 0 && (
          <Picker
            label="Religion"
            value={filters.religion}
            disabled={busy}
            onChange={(value) => apply({ religion: value })}
            options={asOptions(filterOptions.religions)}
            allLabel="Any religion"
          />
        )}

        {shows('maritalStatus') && filterOptions.maritalStatuses.length > 0 && (
          <Picker
            label="Marital status"
            value={filters.maritalStatus}
            disabled={busy}
            onChange={(value) => apply({ maritalStatus: value })}
            options={asOptions(filterOptions.maritalStatuses)}
            allLabel="Any status"
          />
        )}

        {shows('category') && filterOptions.categories.length > 0 && (
          <Picker
            label="Category"
            value={filters.category}
            disabled={busy}
            onChange={(value) => apply({ category: value })}
            options={asOptions(filterOptions.categories)}
            allLabel="Any category"
          />
        )}

        {shows('qualification') && filterOptions.qualifications.length > 0 && (
          <Picker
            label="Qualification"
            value={filters.qualification}
            disabled={busy}
            onChange={(value) => apply({ qualification: value })}
            options={asOptions(filterOptions.qualifications)}
            allLabel="Any qualification"
          />
        )}

        {shows('login') && (
          <Picker
            label="Portal login"
            value={filters.loginEnabled}
            disabled={busy}
            onChange={(value) => apply({ loginEnabled: value })}
            options={filterOptions.logins}
            allLabel="Either way"
          />
        )}

        {shows('reportingHead') && filterOptions.reportingHeads.length > 0 && (
          <Picker
            label="Reports to"
            value={filters.reportingHeadId}
            disabled={busy}
            onChange={(value) => apply({ reportingHeadId: value })}
            options={filterOptions.reportingHeads}
            allLabel="Anybody"
          />
        )}

        {shows('month') && (
          <Picker
            label={reportId === 'joinees' ? 'Joining month' : 'Birth month'}
            value={filters.month}
            disabled={busy}
            onChange={(value) => apply({ month: value })}
            options={filterOptions.months}
            allLabel={reportId === 'joinees' ? 'Every month' : 'This month and next'}
          />
        )}

        {shows('session') && (
          <Picker
            label="Academic year"
            value={filters.academicSessionId}
            disabled={busy}
            onChange={(value) => apply({ academicSessionId: value })}
            options={filterOptions.academicSessions}
            allLabel="The year in the sidebar"
          />
        )}

        {shows('class') && (
          <Picker
            label="Class"
            value={filters.classId}
            disabled={busy}
            onChange={(value) => apply({ classId: value })}
            options={filterOptions.classes}
            allLabel="Every class"
          />
        )}

        {shows('section') && (
          <Picker
            label="Section"
            value={filters.sectionId}
            disabled={busy}
            onChange={(value) => apply({ sectionId: value })}
            options={filterOptions.sections}
            allLabel="Every section"
          />
        )}

        {shows('subject') && (
          <Picker
            label="Subject"
            value={filters.subjectId}
            disabled={busy}
            onChange={(value) => apply({ subjectId: value })}
            options={filterOptions.subjects}
            allLabel="Every subject"
          />
        )}

        {shows('teacher') && (
          <Picker
            label="Teacher"
            value={filters.staffId}
            disabled={busy}
            onChange={(value) => apply({ staffId: value })}
            options={filterOptions.teachers}
            allLabel="Every teacher"
          />
        )}

        {shows('board') && filterOptions.boards.length > 0 && (
          <Picker
            label="Board"
            value={filters.board}
            disabled={busy}
            onChange={(value) => apply({ board: value })}
            options={asOptions(filterOptions.boards)}
            allLabel="Every board"
          />
        )}

        {shows('weekday') && (
          <Picker
            label="Day"
            value={filters.weekday}
            disabled={busy}
            onChange={(value) => apply({ weekday: value })}
            options={filterOptions.weekdays}
            allLabel="Every day"
          />
        )}

        {shows('joinedRange') && (
          <>
            <Field label="Joined from">
              <Input
                type="date"
                value={filters.joinedFrom}
                disabled={busy}
                onChange={(event) => apply({ joinedFrom: event.target.value })}
                className="w-40"
              />
            </Field>
            <Field label="Joined to">
              <Input
                type="date"
                value={filters.joinedTo}
                disabled={busy}
                onChange={(event) => apply({ joinedTo: event.target.value })}
                className="w-40"
              />
            </Field>
          </>
        )}

        {shows('birthdayRange') && (
          <>
            <Field label="Birthdays from">
              <Input
                type="date"
                value={filters.bornFrom}
                disabled={busy}
                onChange={(event) => apply({ bornFrom: event.target.value })}
                className="w-40"
              />
            </Field>
            <Field label="Birthdays to">
              <Input
                type="date"
                value={filters.bornTo}
                disabled={busy}
                onChange={(event) => apply({ bornTo: event.target.value })}
                className="w-40"
              />
            </Field>
          </>
        )}

        {active && (
          <Button variant="ghost" size="sm" disabled={busy} onClick={clear}>
            <RotateCcw className="size-4" aria-hidden /> Clear
          </Button>
        )}
      </div>

      {aside}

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
            /* Named for what the report counts. 'No staff records matched'
               under a report built from the timetable sends the reader to
               look at the staff list, which is not where the gap is. */
            emptyDescription={
              reportId === 'classroom-resource-consumption'
                ? 'No timetable periods matched these filters. A school with no timetable entered for this academic year has nothing to show here yet.'
                : 'No staff records matched these filters.'
            }
            toolbar={(table) => (
              <ExportBar
                table={table}
                columns={view.columns}
                reportId={reportId}
                title={title}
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
                  <span className="font-medium text-foreground tabular-nums">{total.value}</span>
                </span>
              ))}
            </div>
          )}

          {/* ---- What this does not count --------------------------------- */}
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

const EMPTY_REPORT: StaffReportResult = {
  reportType: 'table',
  columns: [],
  rows: [],
  totalRecords: 0,
  highlights: [],
  totals: [],
  caveats: [],
};

const message = (cause: unknown) =>
  cause instanceof Error ? cause.message : 'An unexpected error occurred';

const display = (value: string | number | null | undefined): string =>
  value === null || value === undefined || value === '' ? '—' : String(value);

/* -------------------------------------------------------------------------- */
/*  Filter controls                                                            */
/* -------------------------------------------------------------------------- */

/** A list of bare strings — a blood group is its own key. */
const asOptions = (values: string[]): StaffFilterOption[] =>
  values.map((value) => ({ key: value, label: value }));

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
  options: StaffFilterOption[];
  /** Null on a control that must hold a value — the count report's grouping. */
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
 * These are the buttons that used to be decorative. Three of the five reports
 * rendered Export Excel, Export PDF and Print with no handler on any of them —
 * and the pair that replaced them offered a CSV where the label had said Excel.
 * All three labels now do what they say.
 */
function ExportBar({
  table,
  columns,
  reportId,
  title,
  caveats,
  schoolName,
}: {
  table: TanStackTable<StaffReportRow>;
  columns: StaffReportColumn[];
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
      pageKey="staff"
      schoolName={schoolName}
      title={title}
      columns={visible}
      rows={rows}
      caveats={caveats}
      filenameBase={reportId}
    />
  );
}
