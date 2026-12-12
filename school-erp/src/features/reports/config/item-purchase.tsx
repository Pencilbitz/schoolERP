import type { ReportConfig } from '../types';
import { Badge } from '@/components/ui/badge';
import { formatCurrency } from '@/lib/format';

export const itemPurchaseConfig: ReportConfig<any> = {
  id: 'item-purchase',
  title: 'Item Purchase Report',
  description: 'See purchase prices, taxes and settings for stock items.',
  // A table, not a view — this report reads inventory_items directly. `viewName`
  // is typed `keyof Database['public']['Views']`, so the honest thing is to say
  // so at the one site that does it rather than widen the type for everybody.
  viewName: 'inventory_items' as ReportConfig<unknown>['viewName'],
  defaultSort: { id: 'name', desc: false },
  filters: [
    {
      id: 'item_type',
      label: 'Item Type',
      type: 'select',
      options: [
        { label: 'General', value: 'general' },
        { label: 'Asset', value: 'asset' },
        { label: 'Service', value: 'service' },
      ],
    },
    {
      id: 'is_active',
      label: 'Status',
      type: 'select',
      options: [
        { label: 'Active', value: 'true' },
        { label: 'Inactive', value: 'false' },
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
      id: 'total_purchase_value',
      label: 'Approx Value (Per Unit)',
      calculate: (data) => data.reduce((sum, row) => sum + (Number(row.purchase_rate) || 0), 0),
      format: (value) => formatCurrency(value as number),
    },
  ],
  columns: [
    {
      accessorKey: 'code',
      header: 'Item Code',
      meta: 'Item Code',
      cell: ({ row }) => <span className="font-mono text-sm">{row.original.code}</span>,
    },
    {
      accessorKey: 'name',
      header: 'Item Name',
      meta: 'Item Name',
    },
    {
      accessorKey: 'uom',
      header: 'UOM',
      meta: 'UOM',
    },
    {
      accessorKey: 'item_type',
      header: 'Type',
      meta: 'Type',
      cell: ({ row }) => (
        <span className="capitalize">{row.original.item_type || 'General'}</span>
      ),
    },
    {
      accessorKey: 'purchase_rate',
      header: 'Purchase Rate',
      meta: 'Purchase Rate',
      cell: ({ row }) => formatCurrency(row.original.purchase_rate || 0),
    },
    {
      accessorKey: 'tax_percent',
      header: 'Tax %',
      meta: 'Tax %',
      cell: ({ row }) => <span>{row.original.tax_percent || 0}%</span>,
    },
    {
      accessorKey: 'min_stock',
      header: 'Min Stock',
      meta: 'Min Stock',
    },
    {
      accessorKey: 'max_stock',
      header: 'Max Stock',
      meta: 'Max Stock',
    },
    {
      accessorKey: 'is_active',
      header: 'Status',
      meta: 'Status',
      cell: ({ row }) => {
        const active = row.original.is_active;
        return (
          <Badge variant={active ? 'success' : 'secondary'}>
            {active ? 'Active' : 'Inactive'}
          </Badge>
        );
      },
    },
  ],
};
