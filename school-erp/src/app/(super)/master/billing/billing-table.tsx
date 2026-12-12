'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Building2, Loader2, ReceiptText, Sparkles } from '@/components/icons';
import { NotBuiltYet } from '@/components/console/console-page';
import {
  FilterBar,
  ResultCount,
  SavedViews,
  SortSelect,
  useListQuery,
  type FilterDef,
  type SavedView,
} from '@/components/console/list-filters';
import { StatusPill } from '@/components/console/status-pill';
import { DataTable } from '@/components/shared/data-table';
import { Button } from '@/components/ui/button';
import { generateInvoicesFromOrders } from '@/features/platform/onboarding/actions';
import { PLANNED_MODULES } from '@/features/platform/planned-modules';
import {
  BILLING_CYCLE_LABELS,
  describeDays,
  type InvoiceRow,
} from '@/features/platform/billing/types';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { formatDate, formatNumber, formatRupees } from '@/lib/format';
import { cn } from '@/lib/utils';

interface BillingTableProps {
  rows: InvoiceRow[];
  totalCount: number;
  dueCount: number;
  statusOptions: { value: string; label: string; count: number }[];
  canCreate: boolean;
}

const SORT_OPTIONS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'amount', label: 'Largest amount' },
  { value: 'balance', label: 'Most unpaid' },
  { value: 'due', label: 'Due soonest' },
];

const SAVED_VIEWS: SavedView[] = [
  { key: 'all', label: 'All', params: {} },
  {
    key: 'pending',
    label: 'Awaiting approval',
    params: { status: 'pending_approval' },
    description: 'Worked out from a purchase order. The school cannot see it yet',
  },
  { key: 'open', label: 'Open', params: { status: 'open' } },
  {
    key: 'overdue',
    label: 'Overdue',
    params: { window: 'overdue' },
    description: 'An amount is unpaid and the due date has passed',
  },
  {
    key: 'due_soon',
    label: 'Due soon',
    params: { window: 'due_soon' },
    description: 'Unpaid, due within 14 days',
  },
  { key: 'paid', label: 'Paid', params: { status: 'paid' } },
  { key: 'void', label: 'Cancelled', params: { status: 'void' } },
];

export function BillingTable({
  rows,
  totalCount,
  dueCount,
  statusOptions,
  canCreate,
}: BillingTableProps) {
  const router = useRouter();
  const { get, set } = useListQuery();
  const [pending, startTransition] = useTransition();
  const [generated, setGenerated] = useState<number | null>(null);

  function onGenerate() {
    startTransition(async () => {
      const result = await generateInvoicesFromOrders({});
      const message =
        result?.ok && result.data.created > 0
          ? `${result.data.created} invoice${result.data.created === 1 ? '' : 's'} generated.`
          : 'Every school is already billed up to today.';
      const data = toastResult(result, message);
      if (data) {
        setGenerated(data.created);
        router.refresh();
      }
    });
  }

  const filters: FilterDef[] = [
    { key: 'status', label: 'Status', allLabel: 'Any status', options: statusOptions },
    {
      key: 'cycle',
      label: 'Billing cycle',
      chipLabel: 'Cycle',
      allLabel: 'Any billing cycle',
      options: (['monthly', 'half_yearly', 'yearly'] as const).map((c) => ({
        value: c,
        label: BILLING_CYCLE_LABELS[c],
      })),
    },
  ];

  const columns = useMemo<ColumnDef<InvoiceRow, unknown>[]>(
    () => [
      {
        accessorKey: 'number',
        header: 'Invoice',
        meta: 'Invoice',
        cell: ({ row }) => (
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <ReceiptText className="size-4" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="truncate font-medium tabular-nums">
                {/*
                  A number is minted at APPROVAL, so a row awaiting one — and a
                  row withdrawn before it got one — has none.

                  This cell used to print the row's STATUS in the number's
                  place, in the number's own weight and tabular figures, so a
                  column of invoice numbers read "Awaiting approval, INV/2026-27/00001,
                  Withdrawn" — and the same word then appeared again in the
                  Status column two cells along. The status is kept there,
                  where it belongs; here the row says plainly that it has no
                  number yet.
                */}
                {/* Not italic: the `truncate` on the paragraph above is
                    `overflow: hidden`, and an italic's last glyph leans past
                    its own advance width — so "Not numbered" rendered with its
                    final letter sheared off, reading "Not numberea". */}
                {row.original.number ?? (
                  <span className="font-normal text-muted-foreground">Not numbered</span>
                )}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {row.original.cycle ? BILLING_CYCLE_LABELS[row.original.cycle] : row.original.kind}
              </p>
            </div>
          </div>
        ),
      },
      {
        id: 'school',
        header: 'School',
        meta: 'School',
        accessorFn: (row) => row.schoolName,
        cell: ({ row }) => (
          <div className="flex min-w-0 items-center gap-2">
            <Building2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <div className="min-w-0">
              <p className="truncate text-sm">{row.original.schoolName}</p>
              {row.original.schoolCode && (
                <p className="truncate text-xs text-muted-foreground">{row.original.schoolCode}</p>
              )}
            </div>
          </div>
        ),
      },
      {
        id: 'period',
        header: 'Period billed',
        meta: 'Period billed',
        accessorFn: (row) => row.periodStart ?? '',
        cell: ({ row }) =>
          row.original.periodStart ? (
            <span className="whitespace-nowrap text-sm text-muted-foreground">
              {formatDate(row.original.periodStart)} – {formatDate(row.original.periodEnd)}
            </span>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        id: 'due',
        header: 'Due',
        meta: 'Due',
        accessorFn: (row) => row.dueDate ?? '',
        cell: ({ row }) => {
          const overdue = row.original.balance > 0 && (row.original.daysToDue ?? 1) < 0;
          return row.original.dueDate ? (
            <div className="whitespace-nowrap">
              <p className="text-sm">{formatDate(row.original.dueDate)}</p>
              <p className={cn('text-xs', overdue ? 'text-destructive' : 'text-muted-foreground')}>
                {describeDays(row.original.daysToDue)}
              </p>
            </div>
          ) : (
            <span className="text-muted-foreground">—</span>
          );
        },
      },
      {
        accessorKey: 'total',
        header: 'Total',
        meta: 'Total',
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums">{formatRupees(row.original.total)}</span>
        ),
      },
      {
        accessorKey: 'balance',
        header: 'Still due',
        meta: 'Still due',
        cell: ({ row }) =>
          row.original.balance > 0 ? (
            <span className="whitespace-nowrap tabular-nums text-warning-strong">
              {formatRupees(row.original.balance)}
            </span>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        accessorKey: 'status',
        header: 'Status',
        meta: 'Status',
        cell: ({ row }) => <StatusPill status={row.original.status} size="sm" />,
      },
    ],
    [],
  );

  const deferred = PLANNED_MODULES.billing;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SavedViews views={SAVED_VIEWS} />
        {canCreate && (
          <div className="flex items-center gap-3">
            {dueCount > 0 && generated === null && (
              <span className="text-xs text-muted-foreground">
                {formatNumber(dueCount)} school{dueCount === 1 ? '' : 's'} due
              </span>
            )}
            <Button size="sm" onClick={onGenerate} disabled={pending}>
              {pending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Sparkles className="size-4" aria-hidden />
              )}
              Raise invoices now
            </Button>
          </div>
        )}
      </div>

      <FilterBar filters={filters} searchPlaceholder="Search invoice number, school or code…" />

      <DataTable
        toolbar={() => (
          <>
            <ResultCount shown={rows.length} total={totalCount} noun="invoices" />
            <SortSelect
              value={get('sort') || 'newest'}
              onChange={(value) => set('sort', value)}
              options={SORT_OPTIONS}
            />
          </>
        )}
        columns={columns}
        data={rows}
        getRowId={(row) => row.id}
        onRowClick={(row) => router.push(`/master/billing/invoices/${row.id}`)}
        emptyTitle={totalCount === 0 ? 'No invoices yet' : 'No invoices match these filters'}
        emptyDescription={
          totalCount === 0
            ? 'Raise invoices now to bill every school that is due, or wait for tonight\'s automatic run.'
            : 'Try clearing a filter or widening the search.'
        }
      />

      {deferred && (
        <NotBuiltYet
          summary="Not in billing yet"
          items={deferred.capabilities}
          spec={deferred.spec}
        />
      )}
    </div>
  );
}
