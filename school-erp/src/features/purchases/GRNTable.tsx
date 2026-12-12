'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { Eye, Download, MoreHorizontal, Ban, Printer, Truck } from '@/components/icon-set';
import { DataTable } from '@/components/shared/data-table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { formatCurrency, formatDate } from '@/lib/format';

interface GRNTableProps {
  data: any[];
}

export function GRNTable({ data }: GRNTableProps) {
  const columns: ColumnDef<any>[] = [
    {
      accessorKey: 'grn_number',
      header: 'GRN Number',
      cell: ({ row }) => (
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 border border-slate-200">
            <Truck className="h-4 w-4 text-slate-500" />
          </div>
          <span className="text-sm font-medium text-slate-900">{row.original.grn_number}</span>
        </div>
      ),
    },
    {
      accessorKey: 'supplier',
      header: 'Supplier',
      cell: ({ row }) => (
        <span className="text-sm text-slate-600">
          {row.original.supplier?.name || '—'}
        </span>
      ),
    },
    {
      accessorKey: 'purchase_order',
      header: 'PO Reference',
      cell: ({ row }) => (
        <span className="text-sm font-medium text-slate-700">
          {row.original.purchase_order?.order_number || '—'}
        </span>
      ),
    },
    {
      accessorKey: 'created_at',
      header: 'Received Date',
      cell: ({ row }) => <span className="text-sm text-slate-600">{formatDate(row.original.created_at)}</span>,
    },
    {
      accessorKey: 'total',
      header: () => <div className="text-right">Total Amount(₹)</div>,
      cell: ({ row }) => {
        // Fallback to PO total if GRN total is missing (for the mock/join view)
        const amount = row.original.purchase_order?.total || 0;
        return (
          <div className="text-right text-sm font-medium text-slate-900">
            {formatCurrency(amount)}
          </div>
        );
      },
    },
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ row }) => {
        const s = row.original.status;
        let variant: 'default' | 'destructive' | 'outline' | 'secondary' = 'secondary';
        if (s === 'processed') variant = 'default';
        if (s === 'cancelled') variant = 'destructive';
        
        return (
          <Badge variant={variant} className={s === 'processed' ? 'bg-blue-100 text-blue-700 hover:bg-blue-100 border-blue-200 shadow-none' : 'shadow-none'}>
            <span className="capitalize">{s || 'Draft'}</span>
          </Badge>
        );
      },
    },
    {
      id: 'actions',
      cell: ({ row }) => {
        return (
          <div className="flex items-center justify-end">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="h-8 w-8 text-slate-500">
                  <span className="sr-only">Open menu</span>
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-40">
                <DropdownMenuItem className="cursor-pointer">
                  <Eye className="mr-2 h-4 w-4 text-slate-500" />
                  View Details
                </DropdownMenuItem>
                <DropdownMenuItem className="cursor-pointer">
                  <Printer className="mr-2 h-4 w-4 text-slate-500" />
                  Print GRN
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="cursor-pointer">
                  <Download className="mr-2 h-4 w-4 text-slate-500" />
                  Download
                </DropdownMenuItem>
                <DropdownMenuItem className="cursor-pointer text-red-600 focus:text-red-600">
                  <Ban className="mr-2 h-4 w-4" />
                  Cancel GRN
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        );
      },
    },
  ];

  if (!data || data.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <div className="h-12 w-12 rounded-full bg-slate-50 flex items-center justify-center mb-4">
          <Truck className="h-6 w-6 text-slate-400" />
        </div>
        <h3 className="text-sm font-semibold text-slate-900">No Goods Receipt Notes Found</h3>
        <p className="mt-1 text-sm text-slate-500 max-w-sm">
          Try adjusting your filters or receive new goods against a purchase order.
        </p>
        <Button variant="outline" className="mt-4 border-slate-200">
          Clear Filters
        </Button>
      </div>
    );
  }

  return (
    <DataTable
      columns={columns}
      data={data}
    />
  );
}
