'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';

import { ListFilter, Loader2, RotateCcw, TriangleAlert } from '@/components/icons';
import { DataTable } from '@/components/shared/data-table';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ExportBar } from '@/features/reports/ReportEngine';
import type { ReportConfig } from '@/features/reports/types';
import { EXAM_REPORTS } from '@/features/exams/report-catalog';
import { useTransition } from '@/hooks/use-transition';
import { formatDateTime } from '@/lib/format';

/**
 * The columns and metrics for §7's ten reports.
 *
 * ── Why they live behind `'use client'` ───────────────────────────────────
 * A `cell:` renderer and a `calculate:` metric are functions, and a function
 * cannot cross from a server component into a client one — it fails at render
 * with "Functions cannot be passed directly to Client Components" and leaves a
 * 200 with the component missing. So the server sends a report ID and rows;
 * this module, which is already on the client, resolves the rest.
 */

const number = (value: unknown) =>
  value === null || value === undefined ? '—' : String(value);

const percent = (value: unknown) =>
  value === null || value === undefined ? '—' : `${Number(value).toFixed(1)}%`;

/** A count metric that does not care what the rows are. */
const count = (label: string) => ({
  id: 'rows',
  label,
  calculate: (data: unknown[]) => data.length,
});

const average = (label: string, key: string) => ({
  id: `avg_${key}`,
  label,
  calculate: (data: Record<string, unknown>[]) => {
    const values = data
      .map((row) => row[key])
      .filter((value): value is number => value !== null && value !== undefined)
      .map(Number);
    if (values.length === 0) return '—';
    return `${(values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(1)}%`;
  },
});

type Row = Record<string, unknown>;

function text(key: string, header: string, extra?: Partial<ColumnDef<Row, unknown>>): ColumnDef<Row, unknown> {
  return { accessorKey: key, header, meta: header, ...extra };
}

function numeric(key: string, header: string): ColumnDef<Row, unknown> {
  return {
    accessorKey: key,
    header,
    meta: header,
    cell: ({ row }) => <span className="tabular-nums">{number(row.original[key])}</span>,
  };
}

function pct(key: string, header: string): ColumnDef<Row, unknown> {
  return {
    accessorKey: key,
    header,
    meta: header,
    cell: ({ row }) => <span className="tabular-nums">{percent(row.original[key])}</span>,
  };
}

const IDENTITY: ColumnDef<Row, unknown>[] = [
  numeric('roll_no', 'Roll'),
  text('student_name', 'Student'),
];

const GROUP: ColumnDef<Row, unknown>[] = [
  text('class_name', 'Class'),
  text('section_name', 'Section'),
];

const COLUMNS: Record<string, ColumnDef<Row, unknown>[]> = {
  'mark-sheet': [
    ...IDENTITY,
    text('subject_name', 'Subject'),
    numeric('marks_obtained', 'Marks'),
    numeric('max_marks', 'Out of'),
    pct('percent', '%'),
    {
      id: 'grade',
      header: 'Grade',
      meta: 'Grade',
      // AB rather than a nought: the child did not sit this paper. It is an
      // `accessorFn` and not an `accessorKey` so that the exported file says AB
      // too, instead of the blank the raw column holds.
      accessorFn: (row) => (row.is_absent ? 'AB' : (row.grade ?? null)),
      cell: ({ row }) =>
        row.original.is_absent ? (
          <Badge variant="outline">AB</Badge>
        ) : (
          number(row.original.grade)
        ),
    },
  ],
  'subject-performance': [
    ...GROUP,
    text('subject_name', 'Subject'),
    numeric('students', 'Students'),
    numeric('absent', 'Absent'),
    pct('average_percent', 'Average'),
    numeric('highest', 'Highest'),
    numeric('lowest', 'Lowest'),
    numeric('passed', 'Passed'),
    numeric('failed', 'Failed'),
  ],
  'activity-analysis': [
    ...GROUP,
    text('subject_name', 'Subject'),
    numeric('serial_no', '#'),
    text('activity_name', 'Activity'),
    numeric('activity_max', 'Out of'),
    numeric('entries', 'Keyed'),
    numeric('absent', 'AB'),
    numeric('exempt', 'EX'),
    pct('average_percent', 'Average'),
    numeric('highest', 'Highest'),
    numeric('lowest', 'Lowest'),
  ],
  'rank-list': [
    {
      accessorKey: 'rank',
      header: 'Rank',
      meta: 'Rank',
      cell: ({ row }) =>
        row.original.rank === null ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <span className="tabular-nums font-medium">
            {String(row.original.rank)}
            <span className="text-muted-foreground"> / {number(row.original.rank_of)}</span>
          </span>
        ),
    },
    ...IDENTITY,
    numeric('total', 'Total'),
    numeric('out_of', 'Out of'),
    pct('percent', '%'),
    text('grade', 'Grade'),
    numeric('grace_marks', 'Grace'),
    {
      accessorKey: 'result_status',
      header: 'Result',
      meta: 'Result',
      cell: ({ row }) =>
        row.original.result_status ? (
          <Badge variant="outline">{String(row.original.result_status)}</Badge>
        ) : (
          '—'
        ),
    },
  ],
  'subject-rank-list': [
    text('subject_name', 'Subject'),
    {
      accessorKey: 'rank',
      header: 'Rank',
      meta: 'Rank',
      cell: ({ row }) =>
        row.original.rank === null ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <span className="tabular-nums font-medium">
            {String(row.original.rank)}
            <span className="text-muted-foreground"> / {number(row.original.rank_of)}</span>
          </span>
        ),
    },
    ...IDENTITY,
    numeric('marks_obtained', 'Marks'),
    numeric('max_marks', 'Out of'),
    pct('percent', '%'),
  ],
  'pass-fail': [
    ...GROUP,
    text('result_status', 'Result'),
    numeric('students', 'Students'),
    pct('share_percent', 'Share'),
    pct('average_percent', 'Average'),
    numeric('given_grace', 'Given grace'),
  ],
  /**
   * The three comparisons share every column but the thing being compared, so
   * they share a spread rather than three near-identical lists that drift.
   */
  'class-comparison': [
    text('class_name', 'Class'),
    numeric('students', 'Students'),
    pct('average_percent', 'Average'),
    pct('median_percent', 'Median'),
    pct('highest_percent', 'Highest'),
    pct('lowest_percent', 'Lowest'),
    numeric('passed', 'Passed'),
    numeric('failed', 'Failed'),
    pct('pass_percent', 'Pass rate'),
  ],
  'section-comparison': [
    text('class_name', 'Class'),
    text('section_name', 'Section'),
    numeric('students', 'Students'),
    pct('average_percent', 'Average'),
    pct('highest_percent', 'Highest'),
    pct('lowest_percent', 'Lowest'),
    numeric('passed', 'Passed'),
    numeric('failed', 'Failed'),
    pct('pass_percent', 'Pass rate'),
  ],
  'stream-comparison': [
    text('stream_name', 'Stream'),
    numeric('classes', 'Classes'),
    numeric('students', 'Students'),
    pct('average_percent', 'Average'),
    pct('highest_percent', 'Highest'),
    pct('lowest_percent', 'Lowest'),
    numeric('passed', 'Passed'),
    numeric('failed', 'Failed'),
    pct('pass_percent', 'Pass rate'),
  ],
  'grade-distribution': [
    ...GROUP,
    text('subject_name', 'Subject'),
    text('grade', 'Grade'),
    numeric('students', 'Students'),
    pct('share_percent', 'Share'),
  ],
  'entry-status': [
    ...GROUP,
    text('subject_name', 'Subject'),
    numeric('activities', 'Activities'),
    {
      id: 'progress',
      header: 'Keyed',
      meta: 'Keyed',
      /**
       * Composed columns carry an `accessorFn` for the same two reasons
       * throughout this file: without one the column cannot be sorted — and a
       * "Keyed" column you cannot sort is the one column of this report anybody
       * wants sorted — and it exports as an empty cell, because the exporter has
       * no key to read.
       */
      accessorFn: (row) => `${number(row.students_with_marks)} / ${number(row.roll)}`,
      cell: ({ row }) => (
        <span className="tabular-nums">
          {number(row.original.students_with_marks)} / {number(row.original.roll)}
        </span>
      ),
    },
    {
      accessorKey: 'batch_status',
      header: 'Workflow',
      meta: 'Workflow',
      cell: ({ row }) => <Badge variant="outline">{String(row.original.batch_status)}</Badge>,
    },
  ],
  'publish-status': [
    ...GROUP,
    {
      accessorKey: 'status',
      header: 'Portal',
      meta: 'Portal',
      cell: ({ row }) => (
        <Badge variant={row.original.status === 'published' ? 'secondary' : 'outline'}>
          {String(row.original.status)}
        </Badge>
      ),
    },
    {
      id: 'ready',
      header: 'Results ready',
      meta: 'Results ready',
      accessorFn: (row) => `${number(row.with_results)} / ${number(row.roll)}`,
      cell: ({ row }) => (
        <span className="tabular-nums">
          {number(row.original.with_results)} / {number(row.original.roll)}
        </span>
      ),
    },
    {
      accessorKey: 'published_at',
      header: 'Released',
      meta: 'Released',
      cell: ({ row }) =>
        row.original.published_at ? formatDateTime(String(row.original.published_at)) : '—',
    },
    text('reason', 'Reason'),
  ],
  'term-result': [
    {
      accessorKey: 'rank',
      header: 'Rank',
      meta: 'Rank',
      cell: ({ row }) =>
        row.original.rank === null ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <span className="tabular-nums font-medium">
            {String(row.original.rank)}
            <span className="text-muted-foreground"> / {number(row.original.rank_of)}</span>
          </span>
        ),
    },
    ...IDENTITY,
    text('term_name', 'Term'),
    pct('percent', '%'),
    text('grade', 'Grade'),
    {
      id: 'covers',
      header: 'Covers',
      meta: 'Covers',
      // A term still being keyed is averaged over what has HAPPENED, so the
      // report has to say how much that is — otherwise the figure reads as
      // final when it is not. That caveat has to survive the export, which is
      // where a reader is least able to notice its absence.
      accessorFn: (row) =>
        `${number(row.assessments_counted)} of ${number(row.assessments_in_term)} · ${percent(
          row.weight_used,
        )} of the term`,
      cell: ({ row }) => (
        <span className="tabular-nums">
          {number(row.original.assessments_counted)} of{' '}
          {number(row.original.assessments_in_term)}
          <span className="text-muted-foreground">
            {' '}· {percent(row.original.weight_used)} of the term
          </span>
        </span>
      ),
    },
    {
      accessorKey: 'result_status',
      header: 'Result',
      meta: 'Result',
      cell: ({ row }) =>
        row.original.result_status ? (
          <Badge variant="outline">{String(row.original.result_status)}</Badge>
        ) : (
          '—'
        ),
    },
  ],
  /* `vw_exam_student_progress` never selected `roll_no` (0131), so the shared
     IDENTITY pair printed "—" in Roll on every row. The view does carry the
     admission number, which is also the one that identifies a child across
     years — the thing a progress report is read across. */
  'student-progress': [
    text('admission_no', 'Adm. no'),
    text('student_name', 'Student'),
    text('exam_name', 'Assessment'),
    text('term_name', 'Term'),
    pct('percent', '%'),
    {
      accessorKey: 'change_from_previous',
      header: 'Change',
      meta: 'Change',
      cell: ({ row }) => {
        const change = row.original.change_from_previous;
        if (change === null || change === undefined) return <span className="text-muted-foreground">—</span>;
        const value = Number(change);
        return (
          <span
            className={
              value > 0 ? 'tabular-nums text-success-strong'
              : value < 0 ? 'tabular-nums text-destructive'
              : 'tabular-nums text-muted-foreground'
            }
          >
            {value > 0 ? '+' : ''}
            {value.toFixed(1)}
          </span>
        );
      },
    },
    numeric('rank', 'Rank'),
    text('result_status', 'Result'),
  ],
  audit: [
    {
      accessorKey: 'created_at',
      header: 'When',
      meta: 'When',
      cell: ({ row }) => formatDateTime(String(row.original.created_at)),
    },
    text('actor_name', 'Who'),
    {
      accessorKey: 'action',
      header: 'Action',
      meta: 'Action',
      cell: ({ row }) => <Badge variant="outline">{String(row.original.action)}</Badge>,
    },
    text('entity_type', 'On'),
    text('summary', 'What happened'),
  ],
};

const METRICS: Record<string, ReportConfig<Row>['metrics']> = {
  'mark-sheet': [count('Mark rows'), average('Average', 'percent')],
  'subject-performance': [count('Subjects'), average('Average', 'average_percent')],
  'activity-analysis': [count('Activities'), average('Average', 'average_percent')],
  'rank-list': [count('Students'), average('Average', 'percent')],
  'subject-rank-list': [count('Places'), average('Average', 'percent')],
  'pass-fail': [
    count('Outcomes'),
    {
      id: 'students',
      label: 'Students',
      calculate: (data) => data.reduce((sum, row) => sum + Number(row.students ?? 0), 0),
    },
  ],
  'grade-distribution': [
    count('Grades'),
    {
      id: 'students',
      label: 'Students',
      calculate: (data) => data.reduce((sum, row) => sum + Number(row.students ?? 0), 0),
    },
  ],
  'entry-status': [
    count('Subject-sections'),
    {
      id: 'unkeyed',
      label: 'Nothing keyed',
      calculate: (data) => data.filter((row) => Number(row.students_with_marks ?? 0) === 0).length,
    },
    {
      id: 'locked',
      label: 'Approved or locked',
      calculate: (data) =>
        data.filter((row) => row.batch_status === 'approved' || row.batch_status === 'locked')
          .length,
    },
  ],
  'publish-status': [
    count('Class-sections'),
    {
      id: 'published',
      label: 'Released',
      calculate: (data) => data.filter((row) => row.status === 'published').length,
    },
  ],
  'term-result': [
    count('Students'),
    average('Term average', 'percent'),
    {
      id: 'partial',
      label: 'Still incomplete',
      calculate: (data) => data.filter((row) => Number(row.weight_used ?? 0) < 100).length,
    },
  ],
  'student-progress': [count('Results'), average('Average', 'percent')],
  audit: [count('Events')],
};

/** The sentinel a Radix select uses for "not narrowed" — it refuses ''. */
const ALL = 'all';

/**
 * One report, resolved from its id — in the shell every other module's
 * reports use.
 *
 * ── Why the filters are on the page and not in a drawer ───────────────────
 * Admission, attendance and communication reports all open on a card of
 * filters you can see, then the figures, then the table. This one hid its
 * three pickers behind a "Filters" button and a slide-out panel with an Apply
 * press, so it looked and behaved like no other report in the app — and the
 * Mark Sheet, which refuses to run without an assessment, rendered its "choose
 * an assessment" notice INSTEAD of the engine, so the control that would have
 * answered it was never drawn. There was no way to run the report at all.
 *
 * Now a picker applies on change (the URL is the filter, so a report is still
 * a link), the notice sits under the filters rather than in their place, and
 * the figures follow the table's own search box.
 */
export function ExamReport({
  reportId,
  data,
  filterOptions,
  schoolName,
  sessionName,
  blocked = null,
  failed = false,
}: {
  reportId: string;
  data: Row[];
  filterOptions: Record<string, { label: string; value: string }[]>;
  /** Both head the paper copy and name the downloaded file. */
  schoolName?: string;
  sessionName?: string | null;
  /**
   * Why there is no table yet — a required filter not chosen, or a year with
   * nothing in it. The filters still render above it, because they are how
   * the reader gets past it.
   */
  blocked?: { title: string; description: string } | null;
  /** The view refused the read. Said as a failure, never as "nothing here". */
  failed?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [navigating, startNavigation] = useTransition();

  /** What the table's search left — the figures above it are counted from this. */
  const [shown, setShown] = useState<Row[]>(data);

  const descriptor = useMemo(
    () => EXAM_REPORTS.find((report) => report.id === reportId),
    [reportId],
  );

  const config = useMemo<ReportConfig<Row> | null>(() => {
    if (!descriptor) return null;

    return {
      id: descriptor.id,
      title: descriptor.title,
      description: descriptor.description,
      viewName: descriptor.viewName,
      columns: COLUMNS[descriptor.id] ?? [],
      metrics: METRICS[descriptor.id] ?? [],
      filters: descriptor.filters.map((filter) => ({
        id: filter.id,
        label: filter.label,
        type: 'select' as const,
        options: filterOptions[filter.id] ?? [],
      })),
      defaultSort: descriptor.defaultSort
        ? { id: descriptor.defaultSort.column, desc: descriptor.defaultSort.desc }
        : undefined,
    };
  }, [descriptor, filterOptions]);

  if (!config || !descriptor) return null;

  const required = new Set(descriptor.requires ?? []);
  const valueOf = (id: string) => searchParams.get(id) || ALL;
  const active = descriptor.filters.some((filter) => valueOf(filter.id) !== ALL);

  function go(params: URLSearchParams) {
    const query = params.toString();
    startNavigation(() => router.push(query ? `${pathname}?${query}` : pathname));
  }

  function apply(id: string, value: string) {
    const params = new URLSearchParams(searchParams.toString());
    if (value === ALL) params.delete(id);
    else params.set(id, value);
    // A section belongs to a class: one chosen under 6A means nothing under 7B.
    if (id === 'class_id') params.delete('section_id');
    go(params);
  }

  function clear() {
    const params = new URLSearchParams(searchParams.toString());
    for (const filter of descriptor!.filters) params.delete(filter.id);
    go(params);
  }

  return (
    <div className="space-y-4">
      {/* ---- Filters ------------------------------------------------------ */}
      {descriptor.filters.length > 0 && (
        <div className="flex flex-wrap items-end gap-3 rounded-none border bg-card p-4">
          {descriptor.filters.map((filter) => {
            const options = filterOptions[filter.id] ?? [];
            const value = valueOf(filter.id);
            const needed = required.has(filter.id);
            return (
              <Picker
                key={filter.id}
                id={`exam-report-${filter.id}`}
                label={needed ? `${filter.label} *` : filter.label}
                value={value}
                disabled={navigating}
                allLabel={
                  needed
                    ? `Choose ${filter.label.toLowerCase()}…`
                    : `Every ${filter.label.toLowerCase()}`
                }
                options={options}
                onChange={(next) => apply(filter.id, next)}
              />
            );
          })}

          {active && (
            <Button variant="ghost" size="sm" className="h-9" disabled={navigating} onClick={clear}>
              <RotateCcw className="size-4" aria-hidden /> Clear
            </Button>
          )}

          {navigating && (
            <span className="mb-2 inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" aria-hidden />
              Updating…
            </span>
          )}
        </div>
      )}

      {failed ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive-subtle p-4 text-sm text-destructive">
          <p className="flex items-center gap-1.5 font-medium">
            <TriangleAlert className="size-4" aria-hidden />
            This report could not be read
          </p>
          <p className="mt-1">
            The database refused the request, so the figures are not shown rather than shown as
            zero. It has been logged — try again shortly, and tell whoever looks after the site if
            it keeps happening.
          </p>
        </div>
      ) : blocked ? (
        <EmptyState
          icon={ListFilter}
          title={blocked.title}
          description={blocked.description}
        />
      ) : (
        <>
          {/* ---- Highlights ---------------------------------------------- */}
          {config.metrics.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-fill-4">
              {config.metrics.map((metric) => {
                const raw = metric.calculate(shown);
                return (
                  <div key={metric.id} className="rounded-none border bg-card px-4 py-3">
                    <p className="text-xs text-muted-foreground">{metric.label}</p>
                    <p className="mt-0.5 text-xl font-semibold tabular-nums">
                      {metric.format ? metric.format(raw) : raw}
                    </p>
                  </div>
                );
              })}
            </div>
          )}

          <DataTable
            columns={config.columns}
            data={data}
            isLoading={navigating}
            searchPlaceholder="Search this report…"
            getRowId={(_row, index) => String(index)}
            pageSize={50}
            onFilteredRowsChange={setShown}
            emptyTitle="Nothing to report"
            emptyDescription={
              active
                ? 'Nothing matched these filters. Clear one, or pick another assessment.'
                : 'Nothing has been recorded for this report in the selected year yet.'
            }
            emptyAction={
              active ? (
                <Button variant="outline" onClick={clear}>
                  <RotateCcw className="size-4" aria-hidden /> Clear filters
                </Button>
              ) : undefined
            }
            toolbar={(table) => (
              <ExportBar
                table={table}
                config={config}
                schoolName={schoolName}
                sessionName={sessionName}
                pageKey="exams"
              />
            )}
          />
        </>
      )}
    </div>
  );
}

/**
 * One filter, drawn the way every report's filter bar draws it.
 *
 * The chosen label is passed as `SelectValue` CHILDREN, because Radix paints a
 * trigger blank when it is left to resolve one before its content has mounted,
 * and the caption is a sibling `<Label htmlFor>`, never a wrapping `<label>`.
 */
function Picker({
  id,
  label,
  value,
  options,
  allLabel,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  options: { label: string; value: string }[];
  allLabel: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const current = options.find((option) => option.value === value);
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </Label>
      <Select value={value} disabled={disabled} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-48">
          <SelectValue>{current?.label ?? allLabel}</SelectValue>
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
    </div>
  );
}
