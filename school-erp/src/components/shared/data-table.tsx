'use client';

import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type ColumnFiltersState,
  type RowSelectionState,
  type SortingState,
  type Table as TanStackTable,
  type VisibilityState,
} from '@tanstack/react-table';
import {
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Search,
  SlidersHorizontal,
  X,
} from '@/components/icon-set';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { EmptyState, TableSkeleton } from '@/components/shared/states';
import { cn } from '@/lib/utils';

/**
 * What a column says about itself beyond its cells.
 *
 * This was a bare string — the name the Columns menu shows — and most tables in
 * the app still pass one, so a string is still read as the label. The object
 * form adds the column's alignment, which the HEADER has to know: a cell that
 * right-aligns its figure under a heading pinned to the left edge leaves the
 * two an inch apart, and a column of numbers is read down the edge its heading
 * is not on.
 */
export type DataTableColumnMeta = string | { label?: string; align?: ColumnAlign };

type ColumnAlign = 'left' | 'center' | 'right';

function metaOf(meta: unknown): { label?: string; align?: ColumnAlign } {
  if (typeof meta === 'string') return { label: meta };
  if (meta && typeof meta === 'object') return meta as { label?: string; align?: ColumnAlign };
  return {};
}

const alignClass = (align?: ColumnAlign) =>
  align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : undefined;

export interface DataTableProps<TData> {
  columns: ColumnDef<TData, unknown>[];
  data: TData[];
  isLoading?: boolean;
  /** Enables the built-in search box, filtering across all visible columns. */
  searchPlaceholder?: string;
  /** Extra controls rendered next to the search box (filters, bulk actions). */
  toolbar?: (table: TanStackTable<TData>) => ReactNode;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
  onRowClick?: (row: TData) => void;
  getRowId?: (row: TData, index: number) => string;
  rowSelection?: RowSelectionState;
  onRowSelectionChange?: (selection: RowSelectionState) => void;
  /**
   * Which rows the table is actually SHOWING, after its own search box.
   *
   * A caller that filters its own data already knows what it handed in; what it
   * cannot see is the global search, which lives in here. A bulk-action bar
   * outside this component therefore has no way to tell that thirty-seven of
   * the rows somebody ticked have since been searched off the screen — and
   * "download the ticked ones" with most of them invisible is the kind of
   * surprise that ends up in a file nobody checks.
   *
   * Every filtered row, not the current page: pagination hides rows the reader
   * still considers present, and paging through is not a decision.
   */
  onFilteredRowsChange?: (rows: TData[]) => void;
  pageSize?: number;
  /** Hide the column-visibility menu on dense, purpose-built tables. */
  hideColumnToggle?: boolean;
  /**
   * A summary row, rendered inside the table under the rows it summarises.
   *
   * Takes the table rather than the data because a total that does not agree
   * with what is on screen is a wrong number: the callback is re-run on every
   * search, sort and column change, so it can read
   * `table.getFilteredRowModel()` and total exactly the rows the reader can
   * see. Return `null` for "nothing to total" — an empty `tfoot` still paints
   * its rule.
   *
   * Build the row from `table.getVisibleLeafColumns()` so each figure lands in
   * its own column; a flat strip under the table is not a total, it is a
   * sentence.
   */
  footer?: (table: TanStackTable<TData>) => ReactNode;
  className?: string;
}

/**
 * The one table used across the ERP. Sorting, global search, pagination,
 * column visibility and optional row selection, with loading/empty states
 * built in so callers never have to reimplement them.
 */
export function DataTable<TData>({
  columns,
  data,
  isLoading = false,
  searchPlaceholder,
  toolbar,
  emptyTitle = 'Nothing here yet',
  emptyDescription,
  emptyAction,
  onRowClick,
  getRowId,
  rowSelection,
  onRowSelectionChange,
  onFilteredRowsChange,
  pageSize = 25,
  hideColumnToggle = false,
  footer,
  className,
}: DataTableProps<TData>) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>({});
  const [globalFilter, setGlobalFilter] = useState('');
  const [internalSelection, setInternalSelection] = useState<RowSelectionState>({});
  const searchInput = useRef<HTMLInputElement>(null);

  const selection = rowSelection ?? internalSelection;

  const table = useReactTable({
    data,
    columns,
    state: { sorting, columnFilters, columnVisibility, globalFilter, rowSelection: selection },
    initialState: { pagination: { pageSize } },
    enableRowSelection: Boolean(onRowSelectionChange),
    getRowId,
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onColumnVisibilityChange: setColumnVisibility,
    onGlobalFilterChange: setGlobalFilter,
    onRowSelectionChange: (updater) => {
      const next = typeof updater === 'function' ? updater(selection) : updater;
      (onRowSelectionChange ?? setInternalSelection)(next);
    },
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  const hideableColumns = useMemo(
    () => table.getAllColumns().filter((column) => column.getCanHide()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [table, columnVisibility],
  );

  const rows = table.getRowModel().rows;
  const footerRow = footer?.(table);
  const filteredRows = table.getFilteredRowModel().rows;
  const totalRows = filteredRows.length;
  const showToolbar = Boolean(searchPlaceholder || toolbar || !hideColumnToggle);

  function clearSearch() {
    setGlobalFilter('');
    searchInput.current?.focus();
  }

  /*
   * Reported after the render rather than during it: a caller that turns this
   * into state would otherwise be setting state while this component renders,
   * which React refuses. The identity of the row model is stable between
   * filter changes, so this does not fire on every keystroke of an unrelated
   * input — only when the filtered set genuinely changed.
   */
  useEffect(() => {
    onFilteredRowsChange?.(filteredRows.map((row) => row.original));
  }, [filteredRows, onFilteredRowsChange]);

  return (
    // One frame (2026-12-15): the search and filters are the frame's top band,
    // the pager its foot. They used to be a toolbar box, a gap and then the
    // table's own box — three objects for what is one instrument.
    <div
      // Its search box and filters are a toolbar, not a form: this marker keeps
      // the card around a table from being handed the form ground (globals.css).
      data-record-frame=""
      className={cn(
        'min-w-0 overflow-hidden border border-paper-border bg-paper rounded-xl shadow-[var(--paper-shadow)]',
        className,
      )}
    >
      {showToolbar && (
        <div className="flex min-w-0 flex-col gap-2.5 border-b border-border/70 px-3 py-3 sm:px-4 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            {searchPlaceholder && (
              <div className="relative w-full sm:max-w-sm">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  ref={searchInput}
                  value={globalFilter}
                  onChange={(event) => setGlobalFilter(event.target.value)}
                  placeholder={searchPlaceholder}
                  className={cn(
                    'h-11 border-transparent bg-surface pl-8.5 shadow-none focus-visible:bg-card sm:h-9',
                    globalFilter && 'pr-12',
                  )}
                  aria-label={searchPlaceholder}
                />
                {globalFilter && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="absolute inset-y-0 right-0 size-11 sm:size-9"
                    aria-label="Clear search"
                    onClick={clearSearch}
                  >
                    <X className="size-4" aria-hidden />
                  </Button>
                )}
              </div>
            )}
            {toolbar?.(table)}
          </div>

          {!hideColumnToggle && hideableColumns.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                {/* Default size, so it stands as tall as the search box (sm:h-9)
                    on the same toolbar instead of 4px shorter. */}
                <Button variant="outline" className="min-h-11 w-full sm:min-h-0 sm:w-auto">
                  <SlidersHorizontal className="size-4" aria-hidden />
                  Columns
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuLabel>Choose columns to show</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {hideableColumns.map((column) => (
                  <DropdownMenuCheckboxItem
                    key={column.id}
                    checked={column.getIsVisible()}
                    onCheckedChange={(value) => column.toggleVisibility(Boolean(value))}
                    className="capitalize"
                  >
                    {String(metaOf(column.columnDef.meta).label ?? column.id).replace(/_/g, ' ')}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      )}

      {isLoading ? (
        <TableSkeleton columns={Math.min(columns.length, 6)} className="border-0 shadow-none" />
      ) : (
        <div>
          {/* Wide tables scroll inside their own container, never the page. */}
          <div className="min-w-0">
            <Table scrollLabel="Results table">
              <TableHeader>
                {table.getHeaderGroups().map((headerGroup) => (
                  <TableRow key={headerGroup.id} className="hover:bg-transparent">
                    {headerGroup.headers.map((header) => {
                      const canSort = header.column.getCanSort();
                      const align = metaOf(header.column.columnDef.meta).align;
                      const sorted = header.column.getSortIndex() === 0 && header.column.getIsSorted();
                      return (
                        <TableHead
                          key={header.id}
                          className={cn('whitespace-nowrap', alignClass(align))}
                          aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : undefined}
                        >
                          {header.isPlaceholder ? null : canSort ? (
                            <button
                              type="button"
                              onClick={header.column.getToggleSortingHandler()}
                              className={cn(
                                '-mx-1 inline-flex items-center gap-1 rounded-sm px-1 py-0.5 transition-colors',
                                'hover:text-primary-strong focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                                // On a right-aligned column the sort arrow goes
                                // FIRST, so the heading's right edge lands over
                                // the figures' right edge rather than an icon's
                                // width away from it.
                                align === 'right' && 'flex-row-reverse',
                                header.column.getIsSorted() && 'text-primary-strong',
                              )}
                            >
                              {flexRender(header.column.columnDef.header, header.getContext())}
                              <ArrowUpDown
                                className={cn(
                                  'size-3 transition-opacity',
                                  header.column.getIsSorted() ? 'opacity-100' : 'opacity-35',
                                )}
                                aria-hidden
                              />
                            </button>
                          ) : (
                            flexRender(header.column.columnDef.header, header.getContext())
                          )}
                        </TableHead>
                      );
                    })}
                  </TableRow>
                ))}
              </TableHeader>

              <TableBody>
                {rows.length === 0 ? (
                  <TableRow className="hover:bg-transparent">
                    {/* `whitespace-normal` because `TableCell` sets nowrap for
                        the data rows, where a wrapped figure is a misread —
                        but this cell holds a sentence, and an empty state that
                        cannot wrap is one clipped at the table's right edge. */}
                    <TableCell colSpan={Math.max(table.getVisibleLeafColumns().length, 1)} className="p-0 whitespace-normal">
                      <EmptyState
                        title={globalFilter ? 'No results found' : emptyTitle}
                        description={
                          globalFilter
                            ? 'Try a different word or clear the search.'
                            : emptyDescription
                        }
                        action={globalFilter ? (
                          <Button type="button" variant="outline" onClick={clearSearch}>Clear search</Button>
                        ) : emptyAction}
                        className="rounded-none border-0 bg-transparent"
                      />
                    </TableCell>
                  </TableRow>
                ) : (
                  rows.map((row) => (
                    <TableRow
                      key={row.id}
                      data-state={row.getIsSelected() ? 'selected' : undefined}
                      onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                      className={cn(onRowClick && 'cursor-pointer')}
                    >
                      {row.getVisibleCells().map((cell) => (
                        <TableCell key={cell.id}>
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))
                )}
              </TableBody>

              {/* Under the rows and inside the same scroll box, so each figure
                  stays in its own column however wide the table gets. */}
              {footerRow && rows.length > 0 && <TableFooter>{footerRow}</TableFooter>}
            </Table>
          </div>

          {totalRows > 0 && <DataTablePagination table={table} totalRows={totalRows} />}
        </div>
      )}
    </div>
  );
}

function DataTablePagination<TData>({
  table,
  totalRows,
}: {
  table: TanStackTable<TData>;
  totalRows: number;
}) {
  const { pageIndex, pageSize } = table.getState().pagination;
  const from = totalRows === 0 ? 0 : pageIndex * pageSize + 1;
  const to = Math.min((pageIndex + 1) * pageSize, totalRows);
  const selectedCount = Object.keys(table.getState().rowSelection).length;

  return (
    <div className="flex flex-col gap-3 border-t border-border/70 bg-surface/70 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-4">
      <p className="text-xs text-muted-foreground">
        {selectedCount > 0 ? (
          <span className="font-semibold text-primary-strong">{selectedCount} selected</span>
        ) : (
          <>
            Showing <span className="font-semibold text-foreground">{from}</span>–
            <span className="font-semibold text-foreground">{to}</span> of{' '}
            <span className="font-semibold text-foreground">{totalRows}</span>
          </>
        )}
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={String(pageSize)}
          onValueChange={(value) => table.setPageSize(Number(value))}
        >
          {/* w-32 fits "100 / page" beside the chevron; at 6.5rem it showed
              "25 / pag". min-h-11, not h-11: the trigger's data-[size=sm]:h-8
              outranks a plain h-11, so phones got 32px instead of 44px. */}
          <SelectTrigger size="sm" className="min-h-11 w-32 text-sm sm:min-h-0" aria-label="Rows per page">
            <SelectValue>{pageSize} / page</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {[10, 25, 50, 100].map((size) => (
              <SelectItem key={size} value={String(size)}>
                {size} / page
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div className="flex flex-wrap items-center gap-1">
          <Button
            variant="outline"
            size="icon"
            className="size-11 sm:size-8"
            onClick={() => table.setPageIndex(0)}
            disabled={!table.getCanPreviousPage()}
            aria-label="First page"
          >
            <ChevronsLeft className="size-4" />
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="size-11 sm:size-8"
            onClick={() => table.previousPage()}
            disabled={!table.getCanPreviousPage()}
            aria-label="Previous page"
          >
            <ChevronLeft className="size-4" />
          </Button>
          <span className="mx-1 border border-border bg-paper px-2.5 py-1 text-xs font-semibold tabular-nums text-primary-strong">
            Page {pageIndex + 1} of {Math.max(table.getPageCount(), 1)}
          </span>
          <Button
            variant="outline"
            size="icon"
            className="size-11 sm:size-8"
            onClick={() => table.nextPage()}
            disabled={!table.getCanNextPage()}
            aria-label="Next page"
          >
            <ChevronRight className="size-4" />
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="size-11 sm:size-8"
            onClick={() => table.setPageIndex(table.getPageCount() - 1)}
            disabled={!table.getCanNextPage()}
            aria-label="Last page"
          >
            <ChevronsRight className="size-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
