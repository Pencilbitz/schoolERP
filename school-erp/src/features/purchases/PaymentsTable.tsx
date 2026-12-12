'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { Eye, Download, MoreHorizontal, Ban, Printer, HandCoins } from '@/components/icon-set';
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

interface PaymentsTableProps {
  data: any[];
}

export function PaymentsTable({ data }: PaymentsTableProps) {
  const columns: ColumnDef<any>[] = [
    {
      accessorKey: 'receipt_number',
      header: 'Receipt Number',
      cell: ({ row }) => (
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 border border-emerald-200">
            <HandCoins className="h-4 w-4" />
          </div>
          <span className="text-sm font-medium text-slate-900">{row.original.receipt_number || 'PAY-0001'}</span>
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
      accessorKey: 'payment_date',
      header: 'Payment Date',
      cell: ({ row }) => <span className="text-sm text-slate-600">{formatDate(row.original.payment_date || row.original.created_at)}</span>,
    },
    {
      accessorKey: 'amount',
      header: () => <div className="text-right">Amount(₹)</div>,
      cell: ({ row }) => {
        return (
          <div className="text-right text-sm font-medium text-slate-900">
            {formatCurrency(row.original.amount || 0)}
          </div>
        );
      },
    },
    {
      accessorKey: 'payment_mode',
      header: 'Payment Mode',
      cell: ({ row }) => (
        <span className="text-sm text-slate-600 capitalize">
          {row.original.payment_mode || 'Bank Transfer'}
        </span>
      ),
    },
    {
      accessorKey: 'status',
      header: 'Payment Status',
      cell: ({ row }) => {
        const s = row.original.status || 'paid';
        let variant: 'default' | 'destructive' | 'outline' | 'secondary' = 'secondary';
        if (s === 'paid') variant = 'default';
        if (s === 'failed' || s === 'cancelled') variant = 'destructive';
        if (s === 'pending') variant = 'outline';
        
        return (
          <Badge variant={variant} className={s === 'paid' ? 'bg-emerald-100 text-emerald-700 hover:bg-emerald-100 border-emerald-200 shadow-none' : 'shadow-none'}>
            <span className="capitalize">{s}</span>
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
                  View Receipt
                </DropdownMenuItem>
                <DropdownMenuItem className="cursor-pointer">
                  <Printer className="mr-2 h-4 w-4 text-slate-500" />
                  Print Receipt
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="cursor-pointer">
                  <Download className="mr-2 h-4 w-4 text-slate-500" />
                  Download
                </DropdownMenuItem>
                <DropdownMenuItem className="cursor-pointer text-red-600 focus:text-red-600">
                  <Ban className="mr-2 h-4 w-4" />
                  Cancel Payment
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
          <HandCoins className="h-6 w-6 text-slate-400" />
        </div>
        <h3 className="text-sm font-semibold text-slate-900">No Payments Found</h3>
        <p className="mt-1 text-sm text-slate-500 max-w-sm">
          Try adjusting your filters or record a new supplier payment.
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
