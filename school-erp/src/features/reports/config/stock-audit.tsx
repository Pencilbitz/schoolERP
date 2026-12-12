import type { ReportConfig } from '../types';
import { formatDate } from '@/lib/format';

export interface StockAuditRow {
  school_id: string;
  item_id: string;
  item_code: string;
  item_name: string;
  category_id: string;
  category_name: string;
  sub_category_id: string | null;
  store_id: string;
  store_name: string;
  available_stock: number;
  damaged: number;
  lost: number;
  donated: number;
  scrapped: number;
  audit_variance: number;
  last_audit_date: string | null;
}

export const stockAuditConfig: ReportConfig<StockAuditRow> = {
  id: 'stock-audit',
  title: 'Stock Audit Report',
  description: 'Review system vs physical stock variances, damaged items, and loss.',
  viewName: 'vw_inventory_stock_audit',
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
      id: 'has_variance',
      label: 'Show Only Variances',
      type: 'select',
      options: [
        { label: 'Yes', value: 'true' },
        { label: 'No', value: 'false' },
      ],
    },
  ],
  metrics: [
    {
      id: 'total_items_audited',
      label: 'Total Items Audited',
      calculate: (data) => data.filter(d => d.last_audit_date !== null).length,
    },
    {
      id: 'available_stock',
      label: 'Available Stock',
      calculate: (data) => data.reduce((sum, row) => sum + (Number(row.available_stock) || 0), 0),
    },
    {
      id: 'damaged',
      label: 'Damaged',
      calculate: (data) => data.reduce((sum, row) => sum + (Number(row.damaged) || 0), 0),
    },
    {
      id: 'lost',
      label: 'Lost',
      calculate: (data) => data.reduce((sum, row) => sum + (Number(row.lost) || 0), 0),
    },
    {
      id: 'variance',
      label: 'Net Variance',
      calculate: (data) => data.reduce((sum, row) => sum + (Number(row.audit_variance) || 0), 0),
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
      accessorKey: 'available_stock',
      header: 'System Stock',
      meta: 'System Stock',
      cell: ({ row }) => <span className="font-semibold">{row.original.available_stock}</span>,
    },
    {
      accessorKey: 'audit_variance',
      header: 'Audit Variance',
      meta: 'Audit Variance',
      cell: ({ row }) => {
        const variance = Number(row.original.audit_variance);
        return (
          <span className={`font-semibold ${variance < 0 ? 'text-destructive' : variance > 0 ? 'text-success' : 'text-muted-foreground'}`}>
            {variance > 0 ? '+' : ''}{variance}
          </span>
        );
      },
    },
    {
      accessorKey: 'damaged',
      header: 'Damaged',
      meta: 'Damaged',
    },
    {
      accessorKey: 'lost',
      header: 'Lost',
      meta: 'Lost',
    },
    {
      accessorKey: 'donated',
      header: 'Donated',
      meta: 'Donated',
    },
    {
      accessorKey: 'scrapped',
      header: 'Scrapped',
      meta: 'Scrapped',
    },
    {
      accessorKey: 'last_audit_date',
      header: 'Last Audit',
      meta: 'Last Audit',
      cell: ({ row }) => row.original.last_audit_date ? formatDate(row.original.last_audit_date) : '-',
    },
  ],
};
