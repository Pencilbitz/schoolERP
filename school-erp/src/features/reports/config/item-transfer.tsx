import type { ReportConfig } from '../types';
import { Badge } from '@/components/ui/badge';
import { formatCurrency, formatDate } from '@/lib/format';

// Matches vw_inventory_item_transfers
export interface ItemTransferRow {
  id: string;
  transfer_number: string;
  transfer_date: string;
  from_store_name: string;
  to_store_name: string;
  status: string;
  requested_by_name: string;
  approved_by_name: string;
  item_code: string;
  item_name: string;
  category_name: string;
  quantity: number;
  unit: string;
  transfer_value: number;
}

export const itemTransferConfig: ReportConfig<ItemTransferRow> = {
  id: 'item-transfer',
  title: 'Item Transfer Report',
  description: 'Detailed view of stock transferred between stores.',
  viewName: 'vw_inventory_item_transfers',
  defaultSort: { id: 'transfer_date', desc: true },
  filters: [
    {
      id: 'from_store_id',
      label: 'From Store',
      type: 'select',
    },
    {
      id: 'to_store_id',
      label: 'To Store',
      type: 'select',
    },
    {
      id: 'category_id',
      label: 'Category',
      type: 'select',
    },
    {
      id: 'status',
      label: 'Transfer Status',
      type: 'select',
      options: [
        { label: 'Draft', value: 'draft' },
        { label: 'Pending Approval', value: 'pending_approval' },
        { label: 'In Transit', value: 'in_transit' },
        { label: 'Received', value: 'received' },
        { label: 'Completed', value: 'completed' },
        { label: 'Cancelled', value: 'cancelled' },
      ],
    },
  ],
  metrics: [
    {
      id: 'total_transfers',
      label: 'Total Transfers',
      calculate: (data) => new Set(data.map(d => d.transfer_number)).size,
    },
    {
      id: 'items_transferred',
      label: 'Items Transferred',
      calculate: (data) => data.length,
    },
    {
      id: 'quantity_transferred',
      label: 'Quantity Transferred',
      calculate: (data) => data.reduce((sum, row) => sum + (Number(row.quantity) || 0), 0),
    },
    {
      id: 'completed',
      label: 'Completed',
      calculate: (data) => new Set(data.filter(d => d.status === 'completed' || d.status === 'received').map(d => d.transfer_number)).size,
    },
    {
      id: 'transfer_value',
      label: 'Transfer Value',
      calculate: (data) => data.reduce((sum, row) => sum + (Number(row.transfer_value) || 0), 0),
      format: (value) => formatCurrency(value as number),
    },
  ],
  columns: [
    {
      accessorKey: 'transfer_number',
      header: 'Transfer No.',
      meta: 'Transfer No.',
      cell: ({ row }) => <span className="font-mono text-sm">{row.original.transfer_number}</span>,
    },
    {
      accessorKey: 'transfer_date',
      header: 'Date',
      meta: 'Date',
      cell: ({ row }) => formatDate(row.original.transfer_date),
    },
    {
      accessorKey: 'from_store_name',
      header: 'From Store',
      meta: 'From Store',
    },
    {
      accessorKey: 'to_store_name',
      header: 'To Store',
      meta: 'To Store',
    },
    {
      accessorKey: 'item_name',
      header: 'Item',
      meta: 'Item',
      cell: ({ row }) => (
        <div className="flex flex-col">
          <span>{row.original.item_name}</span>
          <span className="text-xs text-muted-foreground">{row.original.item_code}</span>
        </div>
      ),
    },
    {
      accessorKey: 'category_name',
      header: 'Category',
      meta: 'Category',
    },
    {
      accessorKey: 'quantity',
      header: 'Quantity',
      meta: 'Quantity',
      cell: ({ row }) => <span className="font-semibold">{row.original.quantity} {row.original.unit}</span>,
    },
    {
      accessorKey: 'transfer_value',
      header: 'Value',
      meta: 'Value',
      cell: ({ row }) => formatCurrency(row.original.transfer_value),
    },
    {
      accessorKey: 'requested_by_name',
      header: 'Requested By',
      meta: 'Requested By',
    },
    {
      accessorKey: 'status',
      header: 'Status',
      meta: 'Status',
      cell: ({ row }) => {
        const s = row.original.status;
        const variant = 
          s === 'completed' || s === 'received' ? 'success' :
          s === 'cancelled' ? 'destructive' :
          s === 'draft' ? 'secondary' : 'warning';
        return (
          <Badge variant={variant} className="capitalize">
            {s.replace('_', ' ')}
          </Badge>
        );
      },
    },
  ],
};
