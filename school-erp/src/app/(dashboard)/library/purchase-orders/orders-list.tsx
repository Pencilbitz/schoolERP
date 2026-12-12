'use client';

import type { ColumnDef } from '@tanstack/react-table';
import Link from 'next/link';

import { Badge } from '@/components/ui/badge';
import { DataTable } from '@/components/shared/data-table';
import { formatCurrency, formatDate } from '@/lib/format';
import type { LibraryPurchaseOrderStatus, LibraryPurchaseWorkflowRow } from '@/types/database';

const STATUS_TONE: Record<LibraryPurchaseOrderStatus, 'success' | 'destructive' | 'warning' | 'secondary'> = {
  ordered: 'warning',
  partially_received: 'secondary',
  completed: 'success',
  cancelled: 'destructive',
};

const STATUS_LABEL: Record<LibraryPurchaseOrderStatus, string> = {
  ordered: 'Ordered',
  partially_received: 'Partially received',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export function OrdersList({ orders }: { orders: LibraryPurchaseWorkflowRow[] }) {
  const columns: ColumnDef<LibraryPurchaseWorkflowRow, unknown>[] = [
    {
      id: 'order_no',
      header: 'Order no.',
      meta: 'Order no.',
      cell: ({ row }) => (
        <Link href={`/library/purchase-orders/${row.original.id}`} className="font-mono text-sm hover:underline">
          {row.original.order_no}
        </Link>
      ),
    },
    { accessorKey: 'supplier_name', header: 'Supplier', meta: 'Supplier' },
    { accessorKey: 'library_name', header: 'Library', meta: 'Library' },
    {
      id: 'progress',
      header: 'Received',
      meta: 'Received',
      cell: ({ row }) => (
        <span className="tabular-nums">
          {row.original.received_quantity} / {row.original.ordered_quantity}
        </span>
      ),
    },
    {
      accessorKey: 'total',
      header: 'Total',
      meta: 'Total',
      cell: ({ row }) => <span className="tabular-nums">{formatCurrency(row.original.total)}</span>,
    },
    {
      id: 'status',
      header: 'Status',
      meta: 'Status',
      cell: ({ row }) => (
        <Badge variant={STATUS_TONE[row.original.status]}>{STATUS_LABEL[row.original.status]}</Badge>
      ),
    },
    {
      accessorKey: 'created_at',
      header: 'Ordered',
      meta: 'Ordered',
      cell: ({ row }) => formatDate(row.original.created_at),
    },
  ];

  return (
    <DataTable
      columns={columns}
      data={orders}
      getRowId={(row) => row.id}
      searchPlaceholder="Search by order no. or supplier…"
      emptyTitle="No purchase orders"
      emptyDescription="Create one to order books from a supplier."
    />
  );
}
