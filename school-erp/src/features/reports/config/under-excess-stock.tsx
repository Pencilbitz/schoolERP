import type { InventoryStockStatusRow } from '@/types/database';
import type { ReportConfig } from '../types';
import { Badge } from '@/components/ui/badge';

export const underExcessStockConfig: ReportConfig<InventoryStockStatusRow> = {
  id: 'under-excess-stock',
  title: 'Understock & Excess Stock Report',
  description: 'Identify items that are below minimum stock or above maximum stock levels.',
  viewName: 'vw_inventory_stock_status',
  defaultSort: { id: 'item_name', desc: false },
  filters: [
    {
      id: 'store_id',
      label: 'Store',
      type: 'select',
    },
    {
      id: 'category_id',
      label: 'Category',
      type: 'select',
    },
    {
      id: 'stock_type',
      label: 'Stock Type',
      type: 'select',
      options: [
        { label: 'Understock', value: 'understock' },
        { label: 'Excess Stock', value: 'excess' },
      ],
    },
  ],
  metrics: [
    {
      id: 'total_items',
      label: 'Total Flagged Items',
      calculate: (data) => data.filter(row => 
        (row.minimum_stock !== null && row.current_stock < row.minimum_stock) || 
        (row.maximum_stock !== null && row.current_stock > row.maximum_stock)
      ).length,
    },
    {
      id: 'understock',
      label: 'Understock Items',
      calculate: (data) => data.filter(row => row.minimum_stock !== null && row.current_stock < row.minimum_stock).length,
    },
    {
      id: 'excess_stock',
      label: 'Excess Stock Items',
      calculate: (data) => data.filter(row => row.maximum_stock !== null && row.current_stock > row.maximum_stock).length,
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
      accessorKey: 'minimum_stock',
      header: 'Minimum Stock',
      meta: 'Minimum Stock',
    },
    {
      accessorKey: 'maximum_stock',
      header: 'Maximum Stock',
      meta: 'Maximum Stock',
    },
    {
      accessorKey: 'current_stock',
      header: 'Current Stock',
      meta: 'Current Stock',
      cell: ({ row }) => {
        const isUnder = row.original.minimum_stock !== null && row.original.current_stock < row.original.minimum_stock;
        const isExcess = row.original.maximum_stock !== null && row.original.current_stock > row.original.maximum_stock;
        return (
          <span className={`font-semibold ${isUnder ? 'text-destructive' : isExcess ? 'text-warning' : ''}`}>
            {row.original.current_stock}
          </span>
        );
      },
    },
    {
      accessorKey: 'status',
      header: 'Status',
      meta: 'Status',
      cell: ({ row }) => {
        const isUnder = row.original.minimum_stock !== null && row.original.current_stock < row.original.minimum_stock;
        const isExcess = row.original.maximum_stock !== null && row.original.current_stock > row.original.maximum_stock;
        return (
          <Badge variant={isUnder ? 'destructive' : isExcess ? 'warning' : 'secondary'}>
            {isUnder ? 'Understock' : isExcess ? 'Excess Stock' : 'Normal'}
          </Badge>
        );
      },
    },
  ],
};
