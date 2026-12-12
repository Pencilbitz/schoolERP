import type { InventoryStockStatusRow } from '@/types/database';
import type { ReportConfig } from '../types';
import { Badge } from '@/components/ui/badge';
import { formatCurrency } from '@/lib/format';

export const stockStatusConfig: ReportConfig<InventoryStockStatusRow> = {
  id: 'stock-status',
  title: 'Stock Status Report',
  description: 'Current stock by item, store and category.',
  viewName: 'vw_inventory_stock_status',
  defaultSort: { id: 'item_name', desc: false },
  filters: [
    {
      id: 'store_id',
      label: 'Store',
      type: 'select',
      // Will be populated dynamically by the engine or we can use generic 'store' fetcher
    },
    {
      id: 'category_id',
      label: 'Category',
      type: 'select',
    },
    {
      id: 'status',
      label: 'Status',
      type: 'select',
      options: [
        { label: 'In Stock', value: 'in_stock' },
        { label: 'Low Stock', value: 'low_stock' },
        { label: 'Out of Stock', value: 'out_of_stock' },
      ],
    },
  ],
  metrics: [
    {
      id: 'total_items',
      label: 'Total Items',
      calculate: (data) => data.length,
    },
    {
      id: 'low_stock',
      label: 'Low Stock',
      calculate: (data) => data.filter((row) => row.status === 'low_stock').length,
    },
    {
      id: 'out_of_stock',
      label: 'Out of Stock',
      calculate: (data) => data.filter((row) => row.status === 'out_of_stock').length,
    },
    {
      id: 'stock_value',
      label: 'Stock Value',
      calculate: (data) => data.reduce((sum, row) => sum + (Number(row.stock_value) || 0), 0),
      format: (value) => formatCurrency(value as number),
    },
  ],
  columns: [
    {
      accessorKey: 'item_code',
      header: 'Item Code',
      meta: 'Item Code',
      cell: ({ row }) => <span className="font-mono text-sm">{row.original.item_code}</span>,
    },
    {
      accessorKey: 'item_name',
      header: 'Item Name',
      meta: 'Item Name',
    },
    {
      accessorKey: 'category_name',
      header: 'Category',
      meta: 'Category',
    },
    {
      accessorKey: 'store_name',
      header: 'Store',
      meta: 'Store',
    },
    {
      accessorKey: 'opening_stock',
      header: 'Opening',
      meta: 'Opening',
    },
    {
      accessorKey: 'purchased',
      header: 'Purchased',
      meta: 'Purchased',
    },
    {
      accessorKey: 'transferred_in',
      header: 'Transferred In',
      meta: 'Transferred In',
    },
    {
      accessorKey: 'transferred_out',
      header: 'Transferred Out',
      meta: 'Transferred Out',
    },
    {
      accessorKey: 'issued',
      header: 'Issued',
      meta: 'Issued',
    },
    {
      accessorKey: 'adjusted',
      header: 'Adjusted',
      meta: 'Adjusted',
    },
    {
      accessorKey: 'current_stock',
      header: 'Current Stock',
      meta: 'Current Stock',
      cell: ({ row }) => <span className="font-semibold">{row.original.current_stock}</span>,
    },
    {
      accessorKey: 'stock_value',
      header: 'Stock Value',
      meta: 'Stock Value',
      cell: ({ row }) => formatCurrency(row.original.stock_value),
    },
    {
      accessorKey: 'status',
      header: 'Status',
      meta: 'Status',
      cell: ({ row }) => {
        const s = row.original.status;
        return (
          <Badge variant={s === 'in_stock' ? 'success' : s === 'low_stock' ? 'warning' : 'destructive'}>
            {s === 'in_stock' ? 'In Stock' : s === 'low_stock' ? 'Low Stock' : 'Out of Stock'}
          </Badge>
        );
      },
    },
  ],
};
