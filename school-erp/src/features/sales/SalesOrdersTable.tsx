'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { Eye, Download, MoreHorizontal, Ban, Printer, FileText } from '@/components/icon-set';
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

interface SalesOrdersTableProps {
  data: any[];
}

export function SalesOrdersTable({ data }: SalesOrdersTableProps) {
  const columns: ColumnDef<any>[] = [
    {
      accessorKey: 'customer',
      header: 'Customer Details',
      cell: ({ row }) => {
        return (
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 font-medium text-sm border border-slate-200">
              U
            </div>
            <div className="flex flex-col">
              <span className="text-sm font-medium">Walk-in Customer</span>
              <span className="text-[10px] text-muted-foreground leading-tight">Direct Sale</span>
            </div>
          </div>
        );
      },
    },
    {
      accessorKey: 'order_number',
      header: 'Order Number',
      cell: ({ row }) => <span className="text-sm font-medium text-slate-700">{row.original.order_number}</span>,
    },
    {
      accessorKey: 'store',
      header: 'Store',
      cell: ({ row }) => <span className="text-sm text-slate-600">{row.original.store?.name || '—'}</span>,
    },
    {
      accessorKey: 'created_at',
      header: 'Order Date',
      cell: ({ row }) => <span className="text-sm text-slate-600">{formatDate(row.original.created_at)}</span>,
    },
    {
      accessorKey: 'sales_type',
      header: 'Sales Type',
      cell: ({ row }) => (
        <span className="text-sm text-slate-600 capitalize">
          {row.original.sales_type || 'Direct'}
        </span>
      ),
    },
    {
      accessorKey: 'total_amount',
      header: () => <div className="text-right">Amount(₹)</div>,
      cell: ({ row }) => (
        <div className="text-right text-sm font-medium text-slate-900">
          {formatCurrency(row.original.total_amount)}
        </div>
      ),
    },
    {
      accessorKey: 'paid_amount',
      header: () => <div className="text-right">Paid Amount</div>,
      cell: ({ row }) => (
        <div className="text-right text-sm text-slate-600">
          {formatCurrency(row.original.paid_amount || 0)}
        </div>
      ),
    },
    {
      accessorKey: 'payment_status',
      header: 'Payment Status',
      cell: ({ row }) => {
        const s = row.original.payment_status;
        let variant: 'default' | 'destructive' | 'outline' | 'secondary' = 'secondary';
        if (s === 'paid') variant = 'default'; // Or custom emerald
        if (s === 'unpaid') variant = 'destructive';
        if (s === 'partial') variant = 'outline';
        
        return (
          <Badge variant={variant} className={s === 'paid' ? 'bg-emerald-100 text-emerald-700 hover:bg-emerald-100 border-emerald-200 shadow-none' : 'shadow-none'}>
            <span className="capitalize">{s || 'Unpaid'}</span>
          </Badge>
        );
      },
    },
    {
      accessorKey: 'delivery_status',
      header: 'Delivery Status',
      cell: ({ row }) => {
        const s = row.original.delivery_status;
        let variant: 'default' | 'destructive' | 'outline' | 'secondary' = 'secondary';
        if (s === 'delivered') variant = 'default';
        if (s === 'ordered') variant = 'outline';
        
        return (
          <Badge variant={variant} className={s === 'delivered' ? 'bg-blue-100 text-blue-700 hover:bg-blue-100 border-blue-200 shadow-none' : 'shadow-none'}>
            <span className="capitalize">{s || 'Pending'}</span>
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
                  <FileText className="mr-2 h-4 w-4 text-slate-500" />
                  Record Payment
                </DropdownMenuItem>
                <DropdownMenuItem className="cursor-pointer">
                  <Printer className="mr-2 h-4 w-4 text-slate-500" />
                  Print Invoice
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="cursor-pointer">
                  <Download className="mr-2 h-4 w-4 text-slate-500" />
                  Download
                </DropdownMenuItem>
                <DropdownMenuItem className="cursor-pointer text-red-600 focus:text-red-600">
                  <Ban className="mr-2 h-4 w-4" />
                  Cancel Order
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
          <FileText className="h-6 w-6 text-slate-400" />
        </div>
        <h3 className="text-sm font-semibold text-slate-900">No Sales Orders Found</h3>
        <p className="mt-1 text-sm text-slate-500 max-w-sm">
          Try adjusting your filters or create a new sales order to get started.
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
