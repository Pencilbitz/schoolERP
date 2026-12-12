'use client';

import type { ColumnDef } from '@tanstack/react-table';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { DataTable } from '@/components/shared/data-table';
import { cancelLibraryReservation } from '@/features/library/actions';
import { toastResult } from '@/lib/forms';
import type { LibraryReservationCatalogueRow } from '@/types/database';

const STATUS_TONE: Record<string, 'info' | 'success' | 'secondary' | 'destructive'> = {
  active: 'info',
  available: 'success',
  collected: 'secondary',
  expired: 'destructive',
  cancelled: 'secondary',
};

export function ReservationsList({ reservations }: { reservations: LibraryReservationCatalogueRow[] }) {
  const router = useRouter();
  const columns = useMemo<ColumnDef<LibraryReservationCatalogueRow, unknown>[]>(
    () => [
      {
        accessorKey: 'book_title',
        header: 'Book',
        meta: 'Book',
        cell: ({ row }) => (
          <Link href={`/library/books/${row.original.book_id}`} className="hover:underline">
            {row.original.book_title}
          </Link>
        ),
      },
      {
        accessorKey: 'member_name',
        header: 'Member',
        meta: 'Member',
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate">{row.original.member_name ?? 'Unknown'}</p>
            <p className="truncate text-xs text-muted-foreground">{row.original.member_identifier ?? '—'}</p>
          </div>
        ),
      },
      {
        accessorKey: 'queue_number',
        header: 'Queue #',
        meta: 'Queue #',
        cell: ({ row }) => row.original.queue_number,
      },
      {
        accessorKey: 'expiry_date',
        header: 'Held until',
        meta: 'Held until',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">
            {row.original.expiry_date ? new Date(row.original.expiry_date).toLocaleString() : '—'}
          </span>
        ),
      },
      {
        id: 'status',
        header: 'Status',
        meta: 'Status',
        enableSorting: false,
        cell: ({ row }) => (
          <Badge variant={STATUS_TONE[row.original.status] ?? 'secondary'}>{row.original.status}</Badge>
        ),
      },
      {
        id: 'actions',
        header: '',
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) =>
          row.original.status === 'active' || row.original.status === 'available' ? (
            <ConfirmDialog
              trigger={
                <Button size="sm" variant="ghost" className="text-destructive">
                  Cancel
                </Button>
              }
              title={`Cancel this reservation?`}
              description={`${row.original.member_name ?? 'This member'}'s place in the queue for "${row.original.book_title}" will be given up.`}
              confirmLabel="Cancel reservation"
              destructive
              onConfirm={async () => {
                toastResult(await cancelLibraryReservation(row.original.id), 'Reservation cancelled.');
                router.refresh();
              }}
            />
          ) : null,
      },
    ],
    [router],
  );

  return (
    <DataTable
      columns={columns}
      data={reservations}
      getRowId={(row) => row.id}
      searchPlaceholder="Search by book or member…"
      emptyTitle="No reservations"
      emptyDescription="Reserve a book from its detail page when no copy is available."
    />
  );
}
