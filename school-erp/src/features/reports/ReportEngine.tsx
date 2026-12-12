'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams, usePathname } from 'next/navigation';
import { ArrowLeft } from '@/components/icon-set';
import type { Table as TanStackTable } from '@tanstack/react-table';

import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/shared/data-table';
import { ReportExportBar } from '@/components/shared/report-export-bar';
import type { PageKey } from '@/lib/auth/permissions';
import type { ReportConfig } from './types';
import { ReportToolbar } from './ReportToolbar';
import { FilterDrawer } from './FilterDrawer';
import { ActiveFilterChips } from './ActiveFilterChips';
import { ReportSummary } from './ReportSummary';

interface ReportEngineProps<T> {
  config: ReportConfig<T>;
  data: T[];
  filterOptions: Record<string, { label: string; value: string }[]>;
  /**
   * The "back to the list" link, when this engine owns the page's title.
   *
   * It used to be hard-coded to `/inventory/reports`, labelled "Stock
   * Management Reports" — which is right for the module the engine was written
   * for and wrong for every other one. The examination reports render their own
   * `PageHeader` with breadcrumbs, so they pass nothing and get neither a second
   * `<h1>` nor a link into the stock module.
   */
  backTo?: { href: string; label: string };
  /** Printed at the head of the paper copy and folded into the filename. */
  schoolName?: string;
  sessionName?: string | null;
  /**
   * The module whose export grant the workbook needs.
   *
   * Required, not defaulted: this engine draws both the inventory reports and
   * the examination ones, and a default would have one module's downloads
   * checked against the other's grant — which fails open for whichever module
   * the reader happens to hold.
   */
  pageKey: PageKey;
}

export function ReportEngine<T>({
  config,
  data,
  filterOptions,
  backTo,
  schoolName,
  sessionName,
  pageKey,
}: ReportEngineProps<T>) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  // Local state for filters so we don't immediately fetch on every keystroke/selection
  const [localFilters, setLocalFilters] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    config.filters.forEach((f) => {
      init[f.id] = searchParams.get(f.id) || 'all';
    });
    return init;
  });

  const [globalSearch, setGlobalSearch] = useState('');
  const [isFilterDrawerOpen, setIsFilterDrawerOpen] = useState(false);

  const activeFilterCount = config.filters.filter(
    (f) => localFilters[f.id] && localFilters[f.id] !== 'all'
  ).length;

  const handleFilterChange = (id: string, value: string) => {
    setLocalFilters((prev) => ({ ...prev, [id]: value }));
  };

  const applyFilters = () => {
    const params = new URLSearchParams(searchParams.toString());
    Object.entries(localFilters).forEach(([key, value]) => {
      if (value === 'all' || !value) {
        params.delete(key);
      } else {
        params.set(key, value);
      }
    });
    router.push(`${pathname}?${params.toString()}`);
  };

  const resetFilters = () => {
    const reset: Record<string, string> = {};
    config.filters.forEach((f) => {
      reset[f.id] = 'all';
    });
    setLocalFilters(reset);
    router.push(pathname);
  };

  const handleRemoveFilter = (id: string) => {
    const newFilters = { ...localFilters, [id]: 'all' };
    setLocalFilters(newFilters);
    const params = new URLSearchParams(searchParams.toString());
    params.delete(id);
    router.push(`${pathname}?${params.toString()}`);
  };

  /**
   * The search stays here rather than moving to `DataTable`'s own box.
   *
   * The metrics above the table are calculated from what the search left, so
   * typing a class narrows the average as well as the rows — which is the whole
   * point of having them. `DataTable` is therefore handed the already-filtered
   * rows and no `searchPlaceholder`, so the page has one search box, not two.
   */
  const filteredData = globalSearch
    ? data.filter((row) =>
        Object.values(row as Record<string, unknown>).some((val) =>
          String(val ?? '').toLowerCase().includes(globalSearch.toLowerCase())
        )
      )
    : data;

  return (
    <div className="space-y-4">
      {backTo && (
        <div className="flex flex-col gap-1">
          <Button variant="link" asChild className="p-0 h-auto text-muted-foreground hover:text-foreground w-fit mb-1">
            <Link href={backTo.href}>
              <ArrowLeft className="mr-2 h-4 w-4" />
              {backTo.label}
            </Link>
          </Button>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">{config.title}</h1>
        </div>
      )}

      <div className="bg-surface border border-border rounded-lg p-4 shadow-sm space-y-4">
        <ReportToolbar
          searchPlaceholder={`Search ${config.title.toLowerCase()}...`}
          globalSearch={globalSearch}
          onSearchChange={setGlobalSearch}
          activeFilterCount={activeFilterCount}
          onOpenFilters={() => setIsFilterDrawerOpen(true)}
        />
        <ActiveFilterChips
          filters={config.filters}
          localFilters={localFilters}
          filterOptions={filterOptions}
          onRemoveFilter={handleRemoveFilter}
        />
      </div>

      <ReportSummary metrics={config.metrics} data={filteredData} />

      <DataTable
        columns={config.columns}
        data={filteredData}
        getRowId={(_row, index) => String(index)}
        emptyTitle="No records found"
        emptyDescription="There are no records matching your selected filters."
        emptyAction={
          <div className="flex gap-2">
            <Button variant="outline" onClick={resetFilters}>Clear Filters</Button>
            <Button onClick={() => router.refresh()}>Refresh</Button>
          </div>
        }
        toolbar={(table) => (
          <ExportBar
            table={table}
            config={config}
            schoolName={schoolName}
            sessionName={sessionName}
            pageKey={pageKey}
          />
        )}
      />

      <FilterDrawer
        open={isFilterDrawerOpen}
        onOpenChange={setIsFilterDrawerOpen}
        filters={config.filters}
        filterOptions={filterOptions}
        localFilters={localFilters}
        onFilterChange={handleFilterChange}
        onApply={applyFilters}
        onReset={resetFilters}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  The two ways a report leaves the screen                                    */
/* -------------------------------------------------------------------------- */

/**
 * All three read the TABLE, not the raw rows.
 *
 * The old export read `column.accessorKey` off the config, which is `undefined`
 * on every computed column — so "Keyed", "Results ready" and "Covers" came out
 * as empty cells in a file that otherwise looked complete. Asking the table for
 * the value instead means a column exports if it can be seen, whatever it is
 * built from, and the Columns menu, the search box and the sort order all mean
 * the same thing in the file as they do on screen.
 *
 * A `ReportConfig` column declares no format — it declares a `cell` renderer —
 * so the only thing this can tell the sheet is whether the value is a number.
 * That is enough for the alignment, and `renderSheetCell` leaves a value it was
 * given no format for exactly as it arrived, which for a config column is
 * already the figure the reader saw.
 */
export function ExportBar<T>({
  table,
  config,
  schoolName,
  sessionName,
  pageKey,
}: {
  table: TanStackTable<T>;
  config: ReportConfig<T>;
  schoolName?: string;
  sessionName?: string | null;
  pageKey: PageKey;
}) {
  // Visible, in the order the table shows them; sorted as the reader sorted it.
  const leaves = table.getVisibleLeafColumns();
  const rows = table.getSortedRowModel().rows;

  const header = (column: (typeof leaves)[number]) => {
    const meta = column.columnDef.meta;
    if (typeof meta === 'string') return meta;
    const raw = column.columnDef.header;
    return typeof raw === 'string' ? raw : column.id;
  };

  /**
   * A cell on its way into a file.
   *
   * Numbers stay Numbers so a column of marks still sums in the spreadsheet and
   * right-aligns in the printed sheet.
   */
  const value = (row: (typeof rows)[number], column: (typeof leaves)[number]) => {
    const raw = row.getValue(column.id);
    if (raw === null || raw === undefined || raw === '') return null;
    if (typeof raw === 'boolean') return raw ? 'Yes' : 'No';
    if (typeof raw === 'number') return raw;
    return String(raw);
  };

  const columns = leaves.map((column) => ({
    key: column.id,
    label: header(column),
    numeric: rows.some((row) => typeof row.getValue(column.id) === 'number'),
  }));

  const stem = [config.id, sessionName ? sessionName.replace(/\W+/g, '-') : null]
    .filter(Boolean)
    .join('-');

  return (
    <ReportExportBar
      pageKey={pageKey}
      schoolName={schoolName}
      title={config.title}
      subtitle={[
        config.description,
        sessionName ? `Session ${sessionName}` : null,
        `${rows.length} row(s)`,
      ]
        .filter(Boolean)
        .join(' · ')}
      columns={columns}
      rows={rows.map((row) =>
        Object.fromEntries(leaves.map((column) => [column.id, value(row, column)])),
      )}
      filenameBase={stem}
    />
  );
}
