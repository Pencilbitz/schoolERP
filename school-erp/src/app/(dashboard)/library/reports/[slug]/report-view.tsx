'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { Info, RotateCcw } from '@/components/icon-set';
import { usePathname, useRouter } from 'next/navigation';
import { useMemo } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DataTable } from '@/components/shared/data-table';
import { ReportExportBar } from '@/components/shared/report-export-bar';
import { notifyActionFailure } from '@/components/feedback/notice';
import type {
  FilterKey,
  ReportColumn,
  ReportDefinition,
  ReportFilters,
  ReportResult,
  ReportRow,
} from '@/features/library/reports/definitions';
import { exportLibraryReportXlsx } from '@/features/library/reports/export';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency, formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * The shell every Library report is rendered in.
 *
 * A trimmed copy of `admission/reports/[slug]/report-view.tsx` — same
 * highlights/table/totals/caveats/export-bar structure, but
 * only `from`/`to` date fields, since no report here needs Admission's
 * class/stage/outcome/source pickers. Filters write to the URL rather than
 * to state, for the same reason: a report is a link.
 */
export function ReportView({
  definition,
  filters,
  result,
  schoolName,
}: {
  definition: ReportDefinition;
  filters: ReportFilters;
  result: ReportResult;
  schoolName: string;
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
      {/* ---- Filters + export ------------------------------------------------ */}
      <div className="flex flex-wrap items-end gap-3 rounded-none border bg-card p-4">
        {definition.filters.length > 0 && (
          <>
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
          </>
        )}

          <div className="ml-auto">
            <ReportExportBar
                      schoolName={schoolName}
              title={definition.title}
              subtitle={`${definition.description} · ${result.rows.length} row(s)`}
              columns={result.columns}
              rows={result.rows}
              caveats={result.caveats}
              filenameBase={definition.slug}
              disabled={pending}
              excelBusy={pending}
              onExcel={() =>
                startTransition(async () => {
                  const res = await exportLibraryReportXlsx(definition.slug, schoolName, result);
                  if (!res.ok) {
                    notifyActionFailure(res, { title: 'Export failed.' });
                    return;
                  }
                  saveWorkbook(res.data.base64, res.data.filename);
                  toast.success(`Exported ${result.rows.length} row(s) to Excel.`);
                })
              }
            />
          </div>
      </div>

      {/* ---- Highlights ---------------------------------------------------- */}
      {result.highlights.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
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
      />

      {/* ---- Totals -------------------------------------------------------- */}
      {totals.length > 0 && (
        <div className="flex flex-wrap gap-x-6 gap-y-1 rounded-lg border bg-surface px-4 py-3 text-sm">
          <span className="font-medium">Totals</span>
          {totals.map((total) => (
            <span key={total.label} className="text-muted-foreground">
              {total.label}: <span className="font-medium tabular-nums text-foreground">{total.value}</span>
            </span>
          ))}
        </div>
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

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      {children}
    </div>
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

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** The workbook arrives base64 over the action boundary; a Blob is what saves. */
function saveWorkbook(base64: string, filename: string, mime: string = XLSX_TYPE) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
