'use client';

import type { ColumnDef, Table as TanStackTable } from '@tanstack/react-table';
import { FileSpreadsheet, Info, RotateCcw, TriangleAlert } from '@/components/icon-set';
import { usePathname, useRouter } from 'next/navigation';
import { useMemo } from 'react';
import { toast } from 'sonner';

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
import { DataTable } from '@/components/shared/data-table';
import { ReportExportBar } from '@/components/shared/report-export-bar';
import { TableCell, TableRow } from '@/components/ui/table';
import { notifyActionFailure } from '@/components/feedback/notice';
import {
  ADMISSION_OUTCOMES,
  ADMISSION_OUTCOME_LABELS,
  ADMISSION_STAGES,
  ADMISSION_STAGE_LABELS,
} from '@/features/admission/constants';
import type {
  FilterKey,
  ReportColumn,
  ReportDefinition,
  ReportFilters,
  ReportResult,
  ReportRow,
} from '@/features/admission/reports/definitions';
import { exportAdmissionReportXlsx } from '@/features/admission/reports/export';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency, formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * The shell every report is rendered in.
 *
 * Filters write to the URL rather than to state: the server runs the query, so
 * the row cap, the permission and the academic session are all enforced in one
 * place, and the result is a link somebody can send. Changing a filter is a
 * navigation, which is why the controls disable while it is in flight instead
 * of showing a stale table under new settings.
 *
 * `ALL` stands in for "no filter" because a Radix select cannot hold an empty
 * string as a value — an empty item silently becomes uncontrolled.
 *
 * The three export buttons live in the TABLE's toolbar rather than in the
 * filter bar above it. Two reasons, and the first is a bug: Vacancy takes no
 * filters, so the filter bar does not render, so Vacancy had no way to export
 * or print at all. The second is that the toolbar hands them the table — which
 * knows which columns are still ticked in the Columns menu and what is in the
 * search box — so what comes out is what the reader is looking at, which is
 * what the report's own caveat has been promising.
 */

const ALL = '__all__';

export function ReportView({
  definition,
  filters,
  result,
  classNames,
  sources,
  sessionName,
  schoolName,
}: {
  definition: ReportDefinition;
  filters: ReportFilters;
  result: ReportResult;
  classNames: string[];
  sources: string[];
  sessionName: string | null;
  schoolName: string;
}) {
  const columns = useMemo<ColumnDef<ReportRow, unknown>[]>(
    () =>
      result.columns.map((column) => ({
        id: column.key,
        header: column.label,
        // The label for the Columns menu, and the alignment for the header
        // above the cells — a figure right-aligned under a heading pinned left
        // is the column nobody can scan.
        meta: { label: column.label, align: isNumeric(column) ? 'right' : undefined },
        accessorFn: (row) => row[column.key],
        cell: ({ row }) => (
          <span
            className={cn(
              'block text-sm',
              isNumeric(column) && 'text-right tabular-nums',
              column.format === 'currency' && 'font-medium',
            )}
          >
            {renderCell(row.original[column.key], column)}
          </span>
        ),
      })),
    [result.columns],
  );

  const totalled = useMemo(() => result.columns.filter((column) => column.total), [result.columns]);

  return (
    <div className="space-y-4">
      <FilterBar
        definition={definition}
        filters={filters}
        classNames={classNames}
        sources={sources}
      />

      {/* ---- Highlights ---------------------------------------------------- */}
      {result.highlights.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-fill-4">
          {result.highlights.map((item) => (
            <div key={item.label} className="rounded-none border bg-card px-4 py-3">
              <p className="text-xs text-muted-foreground">{item.label}</p>
              <p className="mt-0.5 text-xl font-semibold tabular-nums">{item.value}</p>
            </div>
          ))}
        </div>
      )}

      <DataTable
        columns={columns}
        data={result.rows}
        searchPlaceholder="Search this report…"
        getRowId={(_row, index) => String(index)}
        pageSize={50}
        emptyTitle="Nothing to report"
        emptyDescription="No records matched these filters."
        toolbar={(table) => (
          <ExportBar
            table={table}
            definition={definition}
            filters={filters}
            result={result}
            schoolName={schoolName}
            sessionName={sessionName}
          />
        )}
        footer={(table) => <TotalsRow table={table} columns={result.columns} />}
      />

      {/* ---- What the totals row counted ------------------------------------ */}
      {totalled.length > 0 && (
        <p className="px-1 text-xs text-muted-foreground">
          The totals row covers every row the report found, not only this page. It also
          follows the search box, so a search narrows the figures along with
          the rows.
        </p>
      )}

      {/* ---- What this does not count -------------------------------------- */}
      {result.caveats.length > 0 && (
        <div className="rounded-none border bg-card p-4 text-sm">
          <p className="flex items-center gap-1.5 font-medium">
            <Info className="size-4 text-info-strong" aria-hidden />
            How to read this
          </p>
          <ul className="mt-1.5 list-disc space-y-1 pl-5 text-muted-foreground">
            {result.caveats.map((caveat) => (
              <li key={caveat}>{caveat}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * A report that would not fit, and the two ways out of it.
 *
 * A bare "this could not be produced" is a dead end: the reader is holding a
 * URL that does not work and has nothing to change. This keeps the filter bar
 * — narrowing to one class or one month is usually all it takes — and, when
 * the refusal was about the SCREEN rather than the data, offers the workbook,
 * which is built on the server and has a far higher ceiling. Refusing without
 * offering the thing that works is how a report gets a reputation for being
 * broken.
 */
export function ReportOversize({
  definition,
  filters,
  classNames,
  sources,
  message,
  downloadable,
  schoolName,
}: {
  definition: ReportDefinition;
  filters: ReportFilters;
  classNames: string[];
  sources: string[];
  message: string;
  /** True when the same report, as a file, would still be produced. */
  downloadable: boolean;
  schoolName: string;
}) {
  const [pending, startTransition] = useTransition();

  return (
    <div className="space-y-4">
      <FilterBar
        definition={definition}
        filters={filters}
        classNames={classNames}
        sources={sources}
      />

      <div className="rounded-lg border border-warning/40 bg-warning-subtle/40 p-5">
        <p className="flex items-center gap-2 font-medium">
          <TriangleAlert className="size-4 text-warning-strong" aria-hidden />
          {downloadable ? 'Too many lines for one screen' : 'This report could not be produced'}
        </p>
        <p className="mt-1.5 max-w-3xl text-sm text-muted-foreground">{message}</p>

        {downloadable && (
          <Button
            className="mt-4"
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                const response = await exportAdmissionReportXlsx({
                  slug: definition.slug,
                  filters,
                  // Nothing is on screen to have hidden or searched, so the
                  // file is the whole report.
                  visibleColumns: [],
                  search: '',
                  schoolName,
                });
                if (!response.ok) {
                  notifyActionFailure(response, { title: 'Could not build the workbook.' });
                  return;
                }
                saveWorkbook(response.data.base64, response.data.filename);
                toast.success(`Exported ${response.data.rows} row(s) to Excel.`);
              })
            }
          >
            <FileSpreadsheet className="size-4" aria-hidden />
            {pending ? 'Building…' : 'Download the whole report as Excel'}
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * The filter bar, on its own.
 *
 * Extracted because a report that REFUSES to render needs it just as much as
 * one that renders: "narrow the date range and run it again" is not advice a
 * reader can act on if the boxes that narrow it disappeared along with the
 * table. Same controls, same URL, whichever of the two is on screen.
 */
function FilterBar({
  definition,
  filters,
  classNames,
  sources,
}: {
  definition: ReportDefinition;
  filters: ReportFilters;
  classNames: string[];
  sources: string[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();

  const shows = (key: FilterKey) => definition.filters.includes(key);
  const active = definition.filters.some((key) => filters[key] !== null);

  function apply(key: FilterKey, value: string | null) {
    const next = new URLSearchParams();
    for (const [name, current] of Object.entries({ ...filters, [key]: value })) {
      if (current) next.set(name, current);
    }
    startTransition(() => router.push(`${pathname}?${next.toString()}`));
  }

  if (definition.filters.length === 0) return null;

  return (
    <div className="flex flex-wrap items-end gap-3 rounded-none border bg-card p-4">
      {shows('from') && (
        <Field label="From">
          <Input
            type="date"
            value={filters.from ?? ''}
            disabled={pending}
            onChange={(event) => apply('from', event.target.value || null)}
            className="w-40"
          />
        </Field>
      )}

      {shows('to') && (
        <Field label="To">
          <Input
            type="date"
            value={filters.to ?? ''}
            disabled={pending}
            onChange={(event) => apply('to', event.target.value || null)}
            className="w-40"
          />
        </Field>
      )}

      {shows('classApplied') && (
        <Picker
          label="Class"
          value={filters.classApplied}
          disabled={pending}
          onChange={(value) => apply('classApplied', value)}
          options={classNames.map((name) => ({ value: name, label: name }))}
          allLabel="Every class"
        />
      )}

      {shows('stage') && (
        <Picker
          label="Stage"
          value={filters.stage}
          disabled={pending}
          onChange={(value) => apply('stage', value)}
          options={ADMISSION_STAGES.map((stage) => ({
            value: stage,
            label: ADMISSION_STAGE_LABELS[stage],
          }))}
          allLabel="Every stage"
        />
      )}

      {shows('outcome') && (
        <Picker
          label="Outcome"
          value={filters.outcome}
          disabled={pending}
          onChange={(value) => apply('outcome', value)}
          options={ADMISSION_OUTCOMES.map((outcome) => ({
            value: outcome,
            label: ADMISSION_OUTCOME_LABELS[outcome],
          }))}
          allLabel="Any outcome"
        />
      )}

      {shows('source') && (
        <Picker
          label="Source"
          value={filters.source}
          disabled={pending}
          onChange={(value) => apply('source', value)}
          options={sources.map((name) => ({ value: name, label: name }))}
          allLabel="Every source"
        />
      )}

      {active && (
        <Button
          variant="ghost"
          size="sm"
          disabled={pending}
          onClick={() => startTransition(() => router.push(pathname))}
        >
          <RotateCcw className="size-4" aria-hidden /> Clear
        </Button>
      )}
    </div>
  );
}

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
  value: string | null;
  options: { value: string; label: string }[];
  allLabel: string;
  disabled: boolean;
  onChange: (value: string | null) => void;
}) {
  return (
    <Field label={label}>
      <Select
        value={value ?? ALL}
        disabled={disabled}
        onValueChange={(next) => onChange(next === ALL ? null : next)}
      >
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

const isNumeric = (column: ReportColumn) =>
  column.format === 'number' || column.format === 'currency' || column.format === 'percent';

function renderCell(value: unknown, column: ReportColumn): string {
  if (value === null || value === undefined || value === '') return '—';
  switch (column.format) {
    case 'date':
      return formatDate(String(value));
    case 'currency':
      return formatCurrency(Number(value));
    case 'percent':
      return `${value}%`;
    case 'number':
      return Number(value).toLocaleString('en-IN');
    default:
      return String(value);
  }
}

/** One column's total over the rows given, formatted the way its cells are. */
function totalOf(column: ReportColumn, rows: ReportRow[]): string {
  const sum = rows.reduce((running, row) => running + Number(row[column.key] ?? 0), 0);
  return column.format === 'currency' ? formatCurrency(sum) : sum.toLocaleString('en-IN');
}

/**
 * The totals, in their own columns.
 *
 * This was a strip of "Label: value" pairs under the table, which is a sentence
 * rather than a total: the reader had to carry a figure back up to the column
 * it belonged to, and with nine numeric columns on the summary report nobody
 * did. It also read the whole result, so typing in the search box left a total
 * that no longer matched the rows above it — and disagreed with the Excel file,
 * which has always totalled what was on screen.
 *
 * Both are fixed by building the row FROM the table: the visible columns in
 * their order, totalling the filtered rows.
 */
function TotalsRow({
  table,
  columns,
}: {
  table: TanStackTable<ReportRow>;
  columns: ReportColumn[];
}) {
  const byKey = new Map(columns.map((column) => [column.key, column]));
  const visible = table.getVisibleLeafColumns();
  const rows = table.getFilteredRowModel().rows.map((row) => row.original);

  if (!visible.some((column) => byKey.get(column.id)?.total)) return null;

  // The word goes in the first column that is not itself a total, so it never
  // covers a figure — the Columns menu can hide every text column there is.
  const labelColumn = visible.find((column) => !byKey.get(column.id)?.total)?.id;

  return (
    <TableRow>
      {visible.map((column) => {
        const definition = byKey.get(column.id);
        return (
          <TableCell
            key={column.id}
            className={cn('text-sm', definition && isNumeric(definition) && 'text-right')}
          >
            {definition?.total ? (
              <span className="font-semibold tabular-nums">{totalOf(definition, rows)}</span>
            ) : column.id === labelColumn ? (
              <span className="font-medium text-muted-foreground">Totals</span>
            ) : null}
          </TableCell>
        );
      })}
    </TableRow>
  );
}

/**
 * All three read the table rather than the raw result, so the Columns menu and
 * the search box mean the same thing in the file as they do on screen.
 *
 * Excel is this module's own action rather than the shared one: it re-queries
 * the report on the server, so the workbook carries every row the filters
 * match and not only the page the table is holding. PDF and Print go through
 * the shared document builder, which is the part that has to agree — the
 * attachment a trustee opens and the sheet the office prints are now the same
 * document, down to the margins.
 *
 * CSV went. It was offered beside the Excel button and did the same job worse:
 * untyped columns, amounts that do not sum, and dates that sort as text.
 */
function ExportBar({
  table,
  definition,
  filters,
  result,
  schoolName,
  sessionName,
}: {
  table: TanStackTable<ReportRow>;
  definition: ReportDefinition;
  filters: ReportFilters;
  result: ReportResult;
  schoolName: string;
  sessionName: string | null;
}) {
  const [pending, startTransition] = useTransition();

  // Visible, in the order the table shows them; the search and sort applied.
  const shown = table.getVisibleLeafColumns().map((column) => column.id);
  const columns = result.columns.filter((column) => shown.includes(column.key));
  const rows = table.getSortedRowModel().rows.map((row) => row.original);
  const search = String(table.getState().globalFilter ?? '');

  return (
    <ReportExportBar
      schoolName={schoolName}
      title={definition.title}
      subtitle={`${definition.description}${
        sessionName ? ` · Session ${sessionName}` : ''
      } · ${rows.length} row(s)`}
      columns={columns}
      rows={rows}
      caveats={result.caveats}
      filenameBase={
        sessionName ? `${definition.slug}-${sessionName.replace(/\W+/g, '-')}` : definition.slug
      }
      excelBusy={pending}
      onExcel={() =>
        startTransition(async () => {
          const response = await exportAdmissionReportXlsx({
            slug: definition.slug,
            filters,
            visibleColumns: shown,
            search,
            schoolName,
          });
          if (!response.ok) {
            notifyActionFailure(response, { title: 'Could not build the workbook.' });
            return;
          }
          saveWorkbook(response.data.base64, response.data.filename);
          toast.success(`Exported ${response.data.rows} row(s) to Excel.`);
        })
      }
    />
  );
}

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** The workbook arrives base64 over the action boundary; a Blob is what saves. */
function saveWorkbook(base64: string, filename: string) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);

  const url = URL.createObjectURL(new Blob([bytes], { type: XLSX_TYPE }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
