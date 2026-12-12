'use client';

import type { ColumnDef } from '@tanstack/react-table';

import { Badge } from '@/components/ui/badge';
import { DataTable } from '@/components/shared/data-table';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { InventoryStockTransactionType } from '@/types/database';

export interface LedgerRow {
  id: string;
  created_at: string;
  item_name: string;
  item_code: string;
  store_name: string;
  transaction_type: InventoryStockTransactionType;
  quantity: number;
  reason: string | null;
  actor_name: string | null;
}

const TYPE_LABEL: Record<InventoryStockTransactionType, string> = {
  transfer_in: 'Transfer in',
  transfer_out: 'Transfer out',
  adjustment: 'Adjustment',
  grn_in: 'GRN received',
};

const TYPE_TONE: Record<InventoryStockTransactionType, 'success' | 'warning' | 'info'> = {
  transfer_in: 'success',
  transfer_out: 'warning',
  adjustment: 'info',
  grn_in: 'success',
};

/**
 * Read-only view of `inventory_stock_transactions`. Shared by Transactions,
 * My Transactions, and the recent-activity strip on Item Transfer /
 * Inventory Adjustments — one rendering of the ledger everywhere it shows up.
 */
export function StockLedgerTable({
  rows,
  emptyTitle = 'No transactions yet',
  emptyDescription = 'Item Transfer and Inventory Adjustments record every stock movement here.',
}: {
  rows: LedgerRow[];
  emptyTitle?: string;
  emptyDescription?: string;
}) {
  const columns: ColumnDef<LedgerRow, unknown>[] = [
    {
      id: 'date',
      header: 'Date',
      meta: 'Date',
      cell: ({ row }) => (
        <span className="text-sm text-nowrap text-muted-foreground">
          {formatDateTime(row.original.created_at)}
        </span>
      ),
    },
    {
      id: 'item',
      header: 'Item',
      meta: 'Item',
      cell: ({ row }) => (
        <span className="font-medium">
          {row.original.item_name} <span className="text-muted-foreground">({row.original.item_code})</span>
        </span>
      ),
    },
    {
      id: 'store',
      header: 'Store',
      meta: 'Store',
      cell: ({ row }) => <span className="text-sm text-muted-foreground">{row.original.store_name}</span>,
    },
    {
      id: 'type',
      header: 'Type',
      meta: 'Type',
      cell: ({ row }) => (
        <Badge variant={TYPE_TONE[row.original.transaction_type]}>
          {TYPE_LABEL[row.original.transaction_type]}
        </Badge>
      ),
    },
    {
      id: 'quantity',
      header: 'Quantity',
      meta: 'Quantity',
      cell: ({ row }) => (
        <span
          className={cn(
            'font-medium tabular-nums',
            row.original.quantity > 0 ? 'text-success-strong' : 'text-destructive',
          )}
        >
          {row.original.quantity > 0 ? '+' : ''}
          {row.original.quantity}
        </span>
      ),
    },
    {
      id: 'reason',
      header: 'Notes',
      meta: 'Notes',
      cell: ({ row }) => (
        <span className="text-sm text-balance text-muted-foreground">{row.original.reason ?? '—'}</span>
      ),
    },
    {
      id: 'by',
      header: 'By',
      meta: 'By',
      cell: ({ row }) => (
        <span className="text-sm text-nowrap text-muted-foreground">{row.original.actor_name ?? '—'}</span>
      ),
    },
  ];

  return (
    <DataTable
      columns={columns}
      data={rows}
      getRowId={(row) => row.id}
      searchPlaceholder="Search transactions…"
      emptyTitle={emptyTitle}
      emptyDescription={emptyDescription}
    />
  );
}
