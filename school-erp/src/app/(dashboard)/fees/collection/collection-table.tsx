'use client';

import { FeeHelp } from '@/features/fees/ui/fee-help';
import type { ColumnDef, RowSelectionState } from '@tanstack/react-table';

import { CancelReceiptDialog } from '@/features/fees/cancel-receipt-dialog';
import { ExportCsvButton } from '@/features/fees/export-csv-button';
import { ReceiptActions } from '@/features/fees/receipt-actions-button';
import { ReceiptStackBar } from '@/features/fees/receipt-stack-bar';
import { ReceiptDetailDialog } from '@/features/fees/receipt-detail-dialog';
import { useCallback, useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { DataTable } from '@/components/shared/data-table';
import { PAYMENT_MODES } from '@/features/admission/constants';
import { formatCurrency, formatDate, titleCase } from '@/lib/format';
import type { PaymentMode } from '@/types/database';

export interface ReceiptListItem {
  id: string;
  receipt_no: string | null;
  fee_for: string;
  amount: number;
  payment_mode: PaymentMode;
  reference_no: string | null;
  created_at: string;
  /** The day the money arrived — what this register means by "Collected" (0277). */
  paid_on: string;
  cancelled: boolean;
  /**
   * Approved refunds against this receipt (0067).
   *
   * On the register because this IS the fee collection history, and a register
   * that shows ₹12,000 collected on a payment the school has since given
   * ₹4,000 of back is a figure nobody can reconcile against a bank statement.
   * The gross stays the headline — it is what the paper in the parent's hand
   * says — and the refund is stated under it.
   */
  refunded: number;
  /** Raised and not yet decided. Nothing has left the school for these. */
  refundPending: number;
  payer_name: string;
  class_name: string | null;
  source: 'admission' | 'student';
}

const ALL = '__all__';

export function CollectionTable({
  receipts,
  canPrint,
  canCancel,
  canExport,
  bundleLimit,
}: {
  receipts: ReceiptListItem[];
  canPrint: boolean;
  canCancel: boolean;
  canExport: boolean;
  /** How many receipts fit in one PDF. The server refuses past it (see `RECEIPT_BUNDLE_LIMIT`). */
  bundleLimit: number;
}) {
  /*
   * Which rows are ticked, for the bundle.
   *
   * Held here rather than inside `DataTable` because the bar above the table
   * needs to read it, and because it must survive a filter change: a clerk who
   * ticks four September receipts, switches the class filter and ticks three
   * more wants seven in the file, not three. What a tick can never do is reach
   * past this register — the ids are re-read under the clerk's own session on
   * the way to the document.
   */
  const [picked, setPicked] = useState<RowSelectionState>({});
  const [modeFilter, setModeFilter] = useState<string>(ALL);
  const [statusFilter, setStatusFilter] = useState<'all' | 'live' | 'cancelled'>('live');
  const [classFilter, setClassFilter] = useState<string>(ALL);
  /*
   * A date range, which this register had no way to express.
   *
   * The only date control here was the free-text search, which matches the
   * formatted string — so "September" found nothing and "12 Sep 2026" found one
   * day if you spelled it exactly as the column did. Anybody asked "what came
   * in last week" had to leave for the day book and lose the mode and status
   * they had already set. Bounding by `paid_on`, which is the day the money
   * arrived and the day every other fee screen counts a receipt under (0277) —
   * not `created_at`, which is merely when somebody keyed it.
   */
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  /** Every class present, so the filter offers what is actually there. */
  const classes = useMemo(
    () =>
      [...new Set(receipts.map((receipt) => receipt.class_name).filter(Boolean))].sort() as string[],
    [receipts],
  );

  const filtered = useMemo(
    () =>
      receipts.filter((receipt) => {
        if (modeFilter !== ALL && receipt.payment_mode !== modeFilter) return false;
        if (statusFilter === 'live' && receipt.cancelled) return false;
        if (statusFilter === 'cancelled' && !receipt.cancelled) return false;
        if (classFilter !== ALL && (receipt.class_name ?? '') !== classFilter) return false;
        // Compared as `yyyy-MM-dd` strings, which sort correctly and — unlike a
        // Date — cannot drift a day when IST turns local midnight into the
        // previous afternoon in UTC.
        const day = receipt.paid_on.slice(0, 10);
        if (from && day < from) return false;
        if (to && day > to) return false;
        return true;
      }),
    [receipts, modeFilter, statusFilter, classFilter, from, to],
  );

  /*
   * The ticked receipts, resolved against the rows this register actually
   * holds and in the order it holds them.
   *
   * Derived rather than stored: a tick is an id, and an id whose row has since
   * left the register — the page reloaded, the receipt was cancelled and the
   * status filter excluded it — must not travel to the server as though it were
   * still on screen. `receipts`, not `filtered`, so narrowing the view does not
   * quietly drop receipts somebody has already ticked.
   */
  const pickedIds = useMemo(
    () => receipts.filter((receipt) => picked[receipt.id]).map((receipt) => receipt.id),
    [receipts, picked],
  );

  /*
   * What the table is showing after ITS filters — the search box, which lives
   * inside `DataTable` and which this component's own `filtered` cannot see.
   *
   * Without it the bar could say "nothing is hidden" while a search had taken
   * thirty-seven of the thirty-eight ticked rows off the screen, and the file
   * would come out holding receipts nobody could point at.
   */
  const [onScreen, setOnScreen] = useState<ReceiptListItem[]>([]);
  // Stable, or the effect that reports rows would re-run on every render.
  const noteOnScreen = useCallback((rows: ReceiptListItem[]) => setOnScreen(rows), []);

  /** Ticked, but not among the rows the reader can currently see. */
  const hiddenPicks = pickedIds.filter(
    (id) => !onScreen.some((receipt) => receipt.id === id),
  ).length;

  /** Whether anything is narrowing the list — drives the Clear control. */
  const narrowed =
    modeFilter !== ALL || statusFilter !== 'live' || classFilter !== ALL || from !== '' || to !== '';

  const filteredTotal = filtered
    .filter((receipt) => !receipt.cancelled)
    .reduce((sum, receipt) => sum + receipt.amount, 0);

  const columns = useMemo<ColumnDef<ReceiptListItem, unknown>[]>(
    () => [
      /*
       * The tick column, and only where it leads somewhere.
       *
       * Bundling receipts is the `print` grant — the same one the per-row
       * Download sits behind — so a reader who may not produce paper gets no
       * checkboxes rather than checkboxes that end at a refusal.
       *
       * The header ticks everything the FILTERS match, not everything on this
       * page. "Every cheque receipt for LKG" is one filter and one press; the
       * page boundary is an artefact of the table and not something a clerk
       * means. Over the bundle limit the bar says so and the buttons refuse.
       */
      ...(canPrint
        ? [
            {
              id: 'select',
              header: ({ table }) => (
                <Checkbox
                  checked={
                    table.getIsAllRowsSelected()
                      ? true
                      : table.getIsSomeRowsSelected()
                        ? 'indeterminate'
                        : false
                  }
                  onCheckedChange={(next) => table.toggleAllRowsSelected(next === true)}
                  aria-label="Select every receipt matching these filters"
                  disabled={table.getFilteredRowModel().rows.length === 0}
                />
              ),
              cell: ({ row }) => (
                <Checkbox
                  checked={row.getIsSelected()}
                  onCheckedChange={(next) => row.toggleSelected(next === true)}
                  aria-label={`Select receipt ${row.original.receipt_no ?? ''}`}
                />
              ),
              enableSorting: false,
              enableHiding: false,
              meta: 'Select',
              size: 36,
            } satisfies ColumnDef<ReceiptListItem, unknown>,
          ]
        : []),
      {
        accessorKey: 'receipt_no',
        header: 'Receipt',
        meta: 'Receipt',
        /*
         * The number is the way into the receipt.
         *
         * A register row states five facts and stops; the question anybody
         * actually arrives with is what the money paid for, and until now the
         * only way to find out was to PRINT the receipt. The number is the
         * right trigger because it is what a parent quotes down the telephone,
         * so it is already the thing the clerk's eye is on — and it is a
         * button, not a link, so the register keeps its filters and its place.
         */
        cell: ({ row }) => (
          <div className="min-w-0">
            <ReceiptDetailDialog
              receiptId={row.original.id}
              receiptNo={row.original.receipt_no}
              canPrint={canPrint}
            >
              <button
                type="button"
                className="truncate font-medium text-primary-strong underline-offset-4 hover:underline"
                title="Open this receipt to see what it settled, how it was paid, and what has happened since"
              >
                {row.original.receipt_no ?? 'No number'}
              </button>
            </ReceiptDetailDialog>
            <p className="truncate text-xs text-muted-foreground">{row.original.fee_for}</p>
          </div>
        ),
      },
      {
        id: 'payer',
        header: 'Paid by',
        meta: 'Paid by',
        accessorFn: (row) => `${row.payer_name} ${row.class_name ?? ''}`,
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate text-sm">{row.original.payer_name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {[row.original.class_name, row.original.source === 'admission' ? 'Applicant' : 'Student']
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
        ),
      },
      {
        accessorKey: 'payment_mode',
        header: 'Mode',
        meta: 'Mode',
        cell: ({ row }) => (
          <div className="min-w-0">
            <Badge variant="outline">{titleCase(row.original.payment_mode)}</Badge>
            {row.original.reference_no && (
              <p className="truncate text-xs text-muted-foreground">{row.original.reference_no}</p>
            )}
          </div>
        ),
      },
      {
        accessorKey: 'paid_on',
        header: 'Collected',
        meta: 'Collected',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">
            {formatDate(row.original.paid_on)}
          </span>
        ),
      },
      {
        accessorKey: 'amount',
        header: 'Amount',
        meta: 'Amount',
        cell: ({ row }) => (
          <div className="text-right">
            <span
              className={
                row.original.cancelled ? 'tabular-nums line-through opacity-60' : 'tabular-nums font-medium'
              }
            >
              {formatCurrency(row.original.amount)}
            </span>
            {row.original.cancelled && (
              <Badge variant="destructive" className="ml-2">
                Cancelled
              </Badge>
            )}
            {!row.original.cancelled && row.original.refunded > 0 && (
              <p className="text-xs text-muted-foreground tabular-nums">
                less {formatCurrency(row.original.refunded)} refunded —{' '}
                <span className="font-medium text-foreground">
                  {formatCurrency(row.original.amount - row.original.refunded)}
                </span>{' '}
                kept
              </p>
            )}
            {!row.original.cancelled && row.original.refundPending > 0 && (
              <p className="text-xs text-warning-strong tabular-nums">
                {formatCurrency(row.original.refundPending)} refund waiting
              </p>
            )}
          </div>
        ),
      },
      // Printing is its own grant, so the column is not there at all rather
      // than there and refusing.
      ...(canPrint || canCancel
        ? [
            {
              id: 'actions',
              header: '',
              meta: 'Actions',
              cell: ({ row }) => (
                /* Icons, not words. Spelled out, these three ran to 279px and
                   pushed the table 20px past its own container — so the buttons
                   a clerk reaches for were the part clipped at the right edge,
                   on every row, with no scrollbar in sight to explain it. The
                   words are still the accessible name and the hover title. */
                <div className="flex justify-end gap-1">
                  {canPrint && (
                    <ReceiptActions
                      receiptId={row.original.id}
                      receiptNo={row.original.receipt_no}
                    />
                  )}
                  {/* Absent on a cancelled receipt rather than disabled: there
                      is nothing to cancel, and a greyed control invites a
                      second look at something already done. */}
                  {canCancel && !row.original.cancelled && (
                    <CancelReceiptDialog
                      receiptId={row.original.id}
                      receiptNo={row.original.receipt_no}
                      amount={row.original.amount}
                      // Only a cheque can come back from a bank. Offering it on
                      // a cash receipt would be a button that always refuses.
                      canBounce={row.original.payment_mode === 'cheque'}
                      iconOnly
                    />
                  )}
                </div>
              ),
            } satisfies ColumnDef<ReceiptListItem, unknown>,
          ]
        : []),
    ],
    [canPrint, canCancel],
  );

  return (
    <>
      {/* The bulk bar, only once there is something in it. Always-on it would
          restate the count the toolbar already carries and push the table down
          on every load for the sake of a press that happens once a week. */}
      {canPrint && pickedIds.length > 0 && (
        <ReceiptStackBar
          ids={pickedIds}
          hidden={hiddenPicks}
          limit={bundleLimit}
          onClear={() => setPicked({})}
        />
      )}

      <DataTable
        columns={columns}
        data={filtered}
        searchPlaceholder="Search by receipt no or name…"
        getRowId={(row) => row.id}
        rowSelection={picked}
        onRowSelectionChange={setPicked}
        onFilteredRowsChange={noteOnScreen}
        pageSize={50}
        emptyTitle="No receipts"
        emptyDescription="Fees collected against applicants and students appear here."
        toolbar={() => (
          <div className="flex flex-wrap items-center gap-2">
            <FeeHelp iconOnly title="Receipt filters">
              Filter receipts by payment method, status, class, or collection date. Use From and To
              together to show receipts collected within a date range.
            </FeeHelp>
            <Select value={modeFilter} onValueChange={setModeFilter}>
              <SelectTrigger size="sm" className="min-h-10 w-36 max-w-full" aria-label="Filter by payment mode">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All modes</SelectItem>
                {PAYMENT_MODES.map((mode) => (
                  <SelectItem key={mode} value={mode}>
                    {titleCase(mode)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={statusFilter}
              onValueChange={(value) => setStatusFilter(value as typeof statusFilter)}
            >
              <SelectTrigger size="sm" className="min-h-10 w-36 max-w-full" aria-label="Filter by status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="live">Active only</SelectItem>
                <SelectItem value="cancelled">Cancelled only</SelectItem>
                <SelectItem value="all">All receipts</SelectItem>
              </SelectContent>
            </Select>

            {/* Only where there is more than one class to choose between. On an
                admission-only register the control would be a dropdown with a
                single entry, which is furniture. */}
            {classes.length > 1 && (
              <Select value={classFilter} onValueChange={setClassFilter}>
                <SelectTrigger size="sm" className="min-h-10 w-36 max-w-full" aria-label="Filter by class">
                  {/* The label is passed as children: a bare `SelectValue` renders
                      blank against a non-empty value app-wide. */}
                  <SelectValue>{classFilter === ALL ? 'All classes' : classFilter}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All classes</SelectItem>
                  {classes.map((name) => (
                    <SelectItem key={name} value={name}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              From
              <input
                type="date"
                value={from}
                max={to || undefined}
                onChange={(event) => setFrom(event.target.value)}
                className="rounded-md border border-input bg-background px-2 py-1 text-sm"
                aria-label="Collected on or after"
              />
            </label>
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              To
              <input
                type="date"
                value={to}
                min={from || undefined}
                onChange={(event) => setTo(event.target.value)}
                className="rounded-md border border-input bg-background px-2 py-1 text-sm"
                aria-label="Collected on or before"
              />
            </label>

            {/* One control to undo all of them. Four filters deep, "why is this
                list empty" is a question about a control that scrolled out of
                sight, and hunting each one back to its default is the work. */}
            {narrowed && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setModeFilter(ALL);
                  setStatusFilter('live');
                  setClassFilter(ALL);
                  setFrom('');
                  setTo('');
                }}
              >
                Clear filters
              </Button>
            )}

            {/* What is on screen, and what it adds up to. The count is stated
                beside the money because the two answer different questions and a
                figure with no denominator behind it is the one people misquote. */}
            <span className="text-sm text-muted-foreground">
              <span className="font-medium text-foreground tabular-nums">{filtered.length}</span> of{' '}
              <span className="tabular-nums">{receipts.length}</span> ·{' '}
              <span className="font-medium text-foreground">{formatCurrency(filteredTotal)}</span>{' '}
              collected
            </span>

            {/* The export follows the filters, not the page load. Somebody who
                has narrowed this to cancelled cheques wants those in the file —
                handing them all five hundred rows instead is a download they
                have to redo the work on. */}
            {canExport && (
              <ExportCsvButton
                filename="fee-receipts"
                label={`Export ${filtered.length}`}
                headers={[
                  'Receipt no',
                  'Date',
                  'Paid by',
                  'Class',
                  'Towards',
                  'Mode',
                  'Reference',
                  'Amount',
                  'Refunded',
                  'Kept',
                  'Status',
                  'Source',
                ]}
                rows={filtered.map((receipt) => [
                  receipt.receipt_no,
                  formatDate(receipt.paid_on),
                  receipt.payer_name,
                  receipt.class_name,
                  receipt.fee_for,
                  titleCase(receipt.payment_mode),
                  receipt.reference_no,
                  receipt.amount,
                  receipt.refunded,
                  receipt.cancelled ? 0 : receipt.amount - receipt.refunded,
                  receipt.cancelled ? 'Cancelled' : 'Live',
                  receipt.source === 'admission' ? 'Applicant' : 'Student',
                ])}
              />
            )}
          </div>
        )}
      />
    </>
  );
}
