'use client';

import type { ColumnDef, Table as TanStackTable } from '@tanstack/react-table';
import { Info, RotateCcw } from '@/components/icon-set';
import { usePathname, useRouter } from 'next/navigation';
import { useMemo } from 'react';
import { toast } from 'sonner';

import { DataTable } from '@/components/shared/data-table';
import { ReportExportBar } from '@/components/shared/report-export-bar';
import { EmptyState } from '@/components/shared/states';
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
import { notifyActionFailure } from '@/components/feedback/notice';
import type {
  FilterKey,
  ReportColumn,
  ReportDefinition,
  ReportFilters,
  ReportResult,
  ReportRow,
} from '@/features/fees/reports/definitions';
import { exportFeeReportXlsx } from '@/features/fees/reports/export';
import type { FeeFilterOptions, FilterOption } from '@/features/fees/reports/queries';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency, formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { ColumnPicker } from './column-picker';

/**
 * The shell every fee report is rendered in.
 *
 * Filters write to the URL rather than to component state, which buys three
 * things at once: the server runs the query — so the row cap, the permission
 * and the academic year are all enforced in one place — a report is a link
 * somebody can paste into a message, and the Excel export can re-run exactly
 * what is on screen without the browser posting ten thousand rows back up.
 *
 * Changing a filter is therefore a navigation, which is why the controls
 * disable while it is in flight rather than showing a stale table under new
 * settings.
 *
 * `ALL` stands in for "no filter" because a Radix select cannot hold an empty
 * string as a value — an empty item silently becomes uncontrolled.
 *
 * The three export buttons live in the TABLE's toolbar rather than in the
 * filter bar. Partly because a report with no filters would otherwise have no
 * way to export at all, and partly because the toolbar hands them the table,
 * which knows which columns are still ticked and what is in the search box — so
 * what comes out is what the reader is looking at.
 */

const ALL = '__all__';

export function ReportView({
  definition,
  filters,
  result,
  options,
  schoolName,
  sessionName,
}: {
  definition: ReportDefinition;
  filters: ReportFilters;
  result: ReportResult;
  options: FeeFilterOptions;
  schoolName: string;
  sessionName: string | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();

  const shows = (key: FilterKey) => definition.filters.includes(key);
  const active = definition.filters.some((key) => filters[key] !== null);

  /** The filters this report cannot run without and has not been given. */
  const missing = (definition.requires ?? []).filter((key) => !filters[key]);

  function apply(patch: Partial<ReportFilters>) {
    const next = new URLSearchParams();
    for (const [name, value] of Object.entries({ ...filters, ...patch })) {
      if (value) next.set(name, value);
    }
    startTransition(() => router.push(`${pathname}?${next.toString()}`));
  }

  const columns = useMemo<ColumnDef<ReportRow, unknown>[]>(
    () =>
      result.columns.map((column) => ({
        id: column.key,
        header: column.label,
        meta: column.label,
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

  const totals = useMemo(() => footerTotals(result), [result]);

  return (
    <div className="space-y-4">
      {/* ---- Filters ------------------------------------------------------- */}
      {definition.filters.length > 0 && (
        <div className="flex flex-wrap items-end gap-3 rounded-none border bg-card p-4">
          {shows('from') && (
            <Field label="From">
              <Input
                type="date"
                value={filters.from ?? ''}
                disabled={pending}
                onChange={(event) => apply({ from: event.target.value || null })}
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
                onChange={(event) => apply({ to: event.target.value || null })}
                className="w-40"
              />
            </Field>
          )}

          {shows('classId') && (
            <Picker
              label="Class"
              value={filters.classId}
              disabled={pending}
              onChange={(value) => apply({ classId: value })}
              options={options.classes}
              /* A report that cannot run without a class does not offer an
                 "every class" option — it would be a choice that produces
                 nothing, which reads as the report being broken. */
              allLabel={definition.requires?.includes('classId') ? null : 'Every class'}
            />
          )}

          {shows('categoryId') && (
            <Picker
              label="Fee category"
              value={filters.categoryId}
              disabled={pending}
              onChange={(value) => apply({ categoryId: value })}
              options={options.categories}
              allLabel="Every category"
            />
          )}

          {shows('feeTypeId') && (
            <Picker
              label="Fee head"
              value={filters.feeTypeId}
              disabled={pending}
              onChange={(value) => apply({ feeTypeId: value })}
              options={options.feeTypes}
              allLabel="Every head"
            />
          )}

          {shows('ledgerId') && (
            <Picker
              label="Ledger"
              value={filters.ledgerId}
              disabled={pending}
              onChange={(value) => apply({ ledgerId: value })}
              options={options.ledgers}
              allLabel="Every ledger"
            />
          )}

          {shows('mode') && (
            <Picker
              label="Payment mode"
              value={filters.mode}
              disabled={pending}
              onChange={(value) => apply({ mode: value })}
              options={
                definition.slug === 'instrument-register'
                  ? options.modes.filter((mode) => mode.value === 'cheque' || mode.value === 'dd')
                  : options.modes
              }
              allLabel="Every mode"
            />
          )}

          {shows('bankAccountId') && options.bankAccounts.length > 0 && (
            <Picker
              label="Bank account"
              value={filters.bankAccountId}
              disabled={pending}
              onChange={(value) => apply({ bankAccountId: value })}
              options={options.bankAccounts}
              allLabel="Every account"
            />
          )}

          {shows('collectedBy') && options.collectors.length > 0 && (
            <Picker
              label="Collected by"
              value={filters.collectedBy}
              disabled={pending}
              onChange={(value) => apply({ collectedBy: value })}
              options={options.collectors}
              allLabel="Anybody"
            />
          )}

          {shows('status') && definition.statusOptions && (
            <Picker
              label={definition.statusLabel ?? 'Status'}
              value={filters.status}
              disabled={pending}
              onChange={(value) => apply({ status: value })}
              options={definition.statusOptions.map((option) => ({
                value: option.value,
                label: option.label,
              }))}
              allLabel={definition.statusAllLabel ?? 'Every status'}
            />
          )}

          {shows('minOutstanding') && (
            <Field label="Balance at least">
              <Input
                type="number"
                min={0}
                step={100}
                inputMode="numeric"
                placeholder="0"
                value={filters.minOutstanding ?? ''}
                disabled={pending}
                onChange={(event) => apply({ minOutstanding: event.target.value || null })}
                className="w-32"
              />
            </Field>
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
      )}

      {/* ---- The custom report's column picker ------------------------------ */}
      {shows('fields') && (
        <ColumnPicker
          value={filters.fields}
          disabled={pending}
          onChange={(fields) => apply({ fields })}
        />
      )}

      {missing.length > 0 ? (
        <EmptyState
          title="Choose a class to run this report"
          description={result.caveats[0]}
        />
      ) : (
        <>
          {/* ---- Highlights ------------------------------------------------ */}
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
            isLoading={pending}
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
          />

          {/* ---- Totals ---------------------------------------------------- */}
          {totals.length > 0 && (
            <div className="flex flex-wrap gap-x-6 gap-y-1 rounded-lg border bg-surface px-4 py-3 text-sm">
              <span className="font-medium">Totals</span>
              {totals.map((total) => (
                <span key={total.label} className="text-muted-foreground">
                  {total.label}:{' '}
                  <span className="font-medium text-foreground tabular-nums">{total.value}</span>
                </span>
              ))}
            </div>
          )}
        </>
      )}

      {/* ---- What this does not count -------------------------------------- */}
      {result.caveats.length > 0 && missing.length === 0 && (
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
  value: string | null;
  options: FilterOption[];
  /** Null on a control the report cannot run without. */
  allLabel: string | null;
  disabled: boolean;
  onChange: (value: string | null) => void;
}) {
  const chosen = options.find((option) => option.value === value);

  return (
    <Field label={label}>
      <Select
        value={value ?? ALL}
        disabled={disabled}
        onValueChange={(next) => onChange(next === ALL ? null : next)}
      >
        {/*
          The label is passed as children rather than left to SelectValue's own
          lookup: this is a controlled Select whose value arrives from the URL
          on first render, and Radix renders a blank trigger when it is asked
          for a value before its items have mounted. App-wide quirk, same fix
          everywhere.
        */}
        <SelectTrigger className="w-44" aria-label={label}>
          <SelectValue>{chosen?.label ?? allLabel ?? 'Choose…'}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {allLabel !== null && <SelectItem value={ALL}>{allLabel}</SelectItem>}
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

/* -------------------------------------------------------------------------- */
/*  Cells                                                                      */
/* -------------------------------------------------------------------------- */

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

function footerTotals(result: ReportResult): { label: string; value: string }[] {
  return result.columns
    .filter((column) => column.total)
    .map((column) => {
      const sum = result.rows.reduce((running, row) => running + Number(row[column.key] ?? 0), 0);
      return {
        label: column.label,
        value: column.format === 'currency' ? formatCurrency(sum) : sum.toLocaleString('en-IN'),
      };
    });
}

/* -------------------------------------------------------------------------- */
/*  The three ways a report leaves the screen                                  */
/* -------------------------------------------------------------------------- */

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
          const response = await exportFeeReportXlsx({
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
