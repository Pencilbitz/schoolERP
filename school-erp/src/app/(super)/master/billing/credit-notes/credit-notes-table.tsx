'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { useRouter } from 'next/navigation';
import { useMemo } from 'react';

import { Building2, Undo2 } from '@/components/icons';
import { FilterBar, type FilterDef } from '@/components/console/list-filters';
import { StatusPill } from '@/components/console/status-pill';
import { DataTable } from '@/components/shared/data-table';
import {
  CREDIT_NOTE_REASON_LABELS,
  type CreditNoteReason,
  type CreditNoteRow,
} from '@/features/platform/billing/types';
import { formatDate, formatRupees } from '@/lib/format';

interface CreditNotesTableProps {
  rows: CreditNoteRow[];
  reasonOptions: { value: string; label: string; count: number }[];
}

export function CreditNotesTable({ rows, reasonOptions }: CreditNotesTableProps) {
  const router = useRouter();

  const filters: FilterDef[] = [
    {
      key: 'status',
      label: 'Status',
      allLabel: 'Any status',
      options: [
        { value: 'issued', label: 'Issued' },
        { value: 'applied', label: 'Applied' },
        { value: 'void', label: 'Cancelled' },
      ],
    },
    { key: 'reason', label: 'Reason', allLabel: 'Any reason', options: reasonOptions },
  ];

  const columns = useMemo<ColumnDef<CreditNoteRow, unknown>[]>(
    () => [
      {
        accessorKey: 'number',
        header: 'Credit note',
        meta: 'Credit note',
        cell: ({ row }) => (
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <Undo2 className="size-4" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="truncate font-medium tabular-nums">{row.original.number ?? 'Draft'}</p>
              <p className="truncate text-xs text-muted-foreground">
                {CREDIT_NOTE_REASON_LABELS[row.original.reasonCode as CreditNoteReason]}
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
            <span className="truncate text-sm">{row.original.schoolName}</span>
          </div>
        ),
      },
      {
        id: 'invoice',
        header: 'Against invoice',
        meta: 'Against invoice',
        accessorFn: (row) => row.invoiceNumber ?? '',
        cell: ({ row }) =>
          row.original.invoiceNumber ? (
            <span className="tabular-nums text-sm text-muted-foreground">
              {row.original.invoiceNumber}
            </span>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        accessorKey: 'total',
        header: 'Amount',
        meta: 'Amount',
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums text-success-strong">
            − {formatRupees(row.original.total)}
          </span>
        ),
      },
      {
        id: 'date',
        header: 'Issued',
        meta: 'Issued',
        accessorFn: (row) => row.issuedAt ?? row.createdAt,
        cell: ({ row }) => (
          <span className="whitespace-nowrap text-sm text-muted-foreground">
            {formatDate(row.original.issuedAt ?? row.original.createdAt)}
          </span>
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

  return (
    <div className="space-y-4">
      <FilterBar filters={filters} searchPlaceholder="Search credit note, school or invoice…" />

      <DataTable
        columns={columns}
        data={rows}
        getRowId={(row) => row.id}
        onRowClick={(row) =>
          row.invoiceId && router.push(`/master/billing/invoices/${row.invoiceId}`)
        }
        emptyTitle="No credit notes yet"
        emptyDescription="A credit note is raised from an invoice — open one and choose “Credit note”."
      />
    </div>
  );
}
