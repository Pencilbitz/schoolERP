'use client';

import type { ColumnDef } from '@tanstack/react-table';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { ArrowRight, Building2, FileText, Paperclip, Plus, ReceiptText } from '@/components/icons';
import {
  FilterBar,
  ResultCount,
  SavedViews,
  type FilterDef,
  type SavedView,
} from '@/components/console/list-filters';
import { ConsoleEmpty } from '@/components/console/console-page';
import { StatusPill } from '@/components/console/status-pill';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { DataTable } from '@/components/shared/data-table';
import {
  CYCLE_LABELS,
  PURCHASE_ORDER_STATUSES,
  PURCHASE_ORDER_STATUS_LABELS,
  type PurchaseOrderRow,
} from '@/features/platform/onboarding/types';
import { formatCurrency, formatDate, formatNumber, formatRupees } from '@/lib/format';

const SAVED_VIEWS: SavedView[] = [
  { key: 'all', label: 'All', params: {} },
  {
    key: 'submitted',
    label: 'Awaiting approval',
    params: { status: 'submitted' },
    description: 'Signed, submitted, waiting on a decision',
  },
  { key: 'approved', label: 'Approved', params: { status: 'approved' } },
  { key: 'draft', label: 'Drafts', params: { status: 'draft' } },
  {
    key: 'closed',
    label: 'Closed',
    params: { status: 'closed' },
    description: 'Billing stopped and the school code switched off',
  },
];

export interface AwaitingOrder {
  id: string;
  reference: string | null;
  schoolName: string;
  proposedCode: string | null;
  city: string | null;
  expectedStudents: number | null;
  /** Its last order was refused, so this is a second attempt rather than a first. */
  hasRejectedOrder: boolean;
}

export function PurchaseOrdersTable({
  rows,
  totalCount,
  awaitingOrder,
  canCreate,
}: {
  rows: PurchaseOrderRow[];
  totalCount: number;
  /** Approved applications with no live order — the only things one can be raised against. */
  awaitingOrder: AwaitingOrder[];
  canCreate: boolean;
}) {
  const router = useRouter();
  const [picking, setPicking] = useState(false);

  const filters: FilterDef[] = [
    {
      key: 'status',
      label: 'Status',
      allLabel: 'Any status',
      options: PURCHASE_ORDER_STATUSES.map((status) => ({
        value: status,
        label: PURCHASE_ORDER_STATUS_LABELS[status],
      })),
    },
  ];

  const columns = useMemo<ColumnDef<PurchaseOrderRow, unknown>[]>(
    () => [
      {
        accessorKey: 'poNumber',
        header: 'Order',
        meta: 'Order',
        cell: ({ row }) => (
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <ReceiptText className="size-4" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="truncate font-medium tabular-nums">
                {row.original.poNumber ?? 'Draft'}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {row.original.applicationReference ?? 'No reference'}
              </p>
            </div>
          </div>
        ),
      },
      {
        id: 'school',
        header: 'School',
        meta: 'School',
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate font-medium">{row.original.schoolName}</p>
            <p className="truncate text-xs text-muted-foreground">
              {row.original.schoolCode ?? 'No code yet'}
            </p>
          </div>
        ),
      },
      {
        id: 'terms',
        header: 'Terms',
        meta: 'Terms',
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate font-medium tabular-nums">
              {formatRupees(row.original.ratePerStudent)}
              <span className="font-normal text-muted-foreground"> / student</span>
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {CYCLE_LABELS[row.original.billingCycle]}
              {row.original.minimumStudents > 0
                ? ` · minimum ${formatNumber(row.original.minimumStudents)}`
                : ' · no minimum'}
            </p>
          </div>
        ),
      },
      {
        accessorKey: 'firstInvoiceOn',
        header: 'Invoicing from',
        meta: 'Invoicing from',
        cell: ({ row }) => (
          <span className="tabular-nums">{formatDate(row.original.firstInvoiceOn)}</span>
        ),
      },
      {
        accessorKey: 'invoicedTotal',
        header: 'Invoiced',
        meta: 'Invoiced',
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate tabular-nums">{formatCurrency(row.original.invoicedTotal)}</p>
            <p className="truncate text-xs text-muted-foreground tabular-nums">
              {formatNumber(row.original.invoiceCount)} invoice
              {row.original.invoiceCount === 1 ? '' : 's'}
            </p>
          </div>
        ),
      },
      {
        accessorKey: 'documentCount',
        header: 'Docs',
        meta: 'Docs',
        cell: ({ row }) => (
          <span className="inline-flex items-center gap-1 tabular-nums">
            <Paperclip className="size-3.5" aria-hidden />
            {row.original.documentCount}
          </span>
        ),
      },
      {
        accessorKey: 'status',
        header: 'Status',
        meta: 'Status',
        cell: ({ row }) => (
          <StatusPill
            status={row.original.status}
            label={PURCHASE_ORDER_STATUS_LABELS[row.original.status]}
            size="sm"
          />
        ),
      },
    ],
    [],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SavedViews views={SAVED_VIEWS} />
        {/*
          This screen had no way to raise an order at all.

          The only route to the form was a link inside one application, which
          is fine on the day you are working that application and useless on
          the day you open Purchase orders meaning to raise one. The button
          cannot simply go to a blank form — an order hangs off ONE approved
          application and the database refuses otherwise — so it opens the list
          of applications that are waiting for one.
        */}
        {canCreate && (
          <Button size="sm" onClick={() => setPicking(true)}>
            <Plus className="size-4" aria-hidden />
            New purchase order
          </Button>
        )}
      </div>

      <FilterBar filters={filters} searchPlaceholder="Search order, school or reference…" />

      <DataTable
        toolbar={() => <ResultCount shown={rows.length} total={totalCount} noun="orders" />}
        columns={columns}
        data={rows}
        getRowId={(row) => row.id}
        onRowClick={(row) => router.push(`/master/onboarding/purchase-orders/${row.id}`)}
        emptyTitle={totalCount === 0 ? 'No purchase orders yet' : 'Nothing matches these filters'}
        emptyDescription={
          totalCount === 0
            ? 'An order is raised against an approved school application.'
            : 'Try clearing a filter or widening the search.'
        }
        emptyAction={
          totalCount === 0 && canCreate ? (
            <Button size="sm" onClick={() => setPicking(true)}>
              <Plus className="size-4" aria-hidden />
              New purchase order
            </Button>
          ) : undefined
        }
      />

      <PickApplicationDialog
        open={picking}
        applications={awaitingOrder}
        onOpenChange={setPicking}
        onPick={(applicationId) =>
          router.push(`/master/onboarding/purchase-orders/new?application=${applicationId}`)
        }
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * Which school is this order for?
 *
 * Only applications whose next step IS raising an order appear. One that has
 * not been approved yet is not offered at all rather than offered and then
 * refused on submit — the form behind this would redirect such a choice
 * straight back, which reads as a broken button.
 */
function PickApplicationDialog({
  open,
  applications,
  onOpenChange,
  onPick,
}: {
  open: boolean;
  applications: AwaitingOrder[];
  onOpenChange: (open: boolean) => void;
  onPick: (applicationId: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[80dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Which school is this order for?</DialogTitle>
          <DialogDescription>
            An order is always raised against one approved application. These are the applications
            waiting for theirs.
          </DialogDescription>
        </DialogHeader>

        {applications.length === 0 ? (
          <ConsoleEmpty
            icon={FileText}
            title="No application is waiting for an order"
            description="Every approved application already has one. A school has to be applied for and approved before its price can be agreed."
            action={
              <Button asChild size="sm" variant="outline">
                <Link href="/master/onboarding">Open applications</Link>
              </Button>
            }
          />
        ) : (
          <ul className="divide-y divide-border">
            {applications.map((application) => (
              <li key={application.id}>
                <button
                  type="button"
                  onClick={() => onPick(application.id)}
                  className="flex w-full items-center gap-3 rounded-md px-2 py-2.5 text-left transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                    <Building2 className="size-4" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {application.schoolName}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {[
                        application.reference,
                        application.proposedCode,
                        application.city,
                        application.expectedStudents
                          ? `${formatNumber(application.expectedStudents)} students`
                          : null,
                        application.hasRejectedOrder ? 'last order refused' : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                  <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
