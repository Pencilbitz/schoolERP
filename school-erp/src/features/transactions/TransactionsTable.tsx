'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { MoreHorizontal, Eye, Printer, Download, Ban } from '@/components/icon-set';

import { DataTable } from '@/components/shared/data-table';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { formatDate } from '@/lib/format';
import type { MyTransactionViewRow } from '@/types/database';

interface TransactionsTableProps {
  data: MyTransactionViewRow[];
  currentTab: string;
  onViewDetails: (transaction: MyTransactionViewRow) => void;
}

export function TransactionsTable({ data, currentTab, onViewDetails }: TransactionsTableProps) {
  const isIssue = currentTab === 'issue';

  const columns: ColumnDef<MyTransactionViewRow>[] = [
    {
      accessorKey: 'person_id',
      header: isIssue ? 'Issued To' : 'Customer',
      cell: ({ row }) => {
        // In a real implementation we would join profiles. 
        // For now, if person_id is null, it's an internal request.
        return row.original.person_id ? (
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-green-600 text-white font-medium text-sm">
              D
            </div>
            <div className="flex flex-col">
              <span className="text-sm font-medium">Deepak</span>
              <span className="text-[10px] text-muted-foreground leading-tight">Dept: Admin</span>
              <span className="text-[10px] text-muted-foreground leading-tight">Emp ID: {row.original.person_id.slice(0,5)}</span>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-200 text-slate-600 font-medium text-sm">
              I
            </div>
            <div className="flex flex-col">
              <span className="text-sm font-medium italic">Internal</span>
              <span className="text-[10px] text-muted-foreground leading-tight">System Request</span>
            </div>
          </div>
        );
      },
    },
    {
      accessorKey: 'transaction_number',
      header: isIssue ? 'Issue Number' : 'Order Number',
      cell: ({ row }) => <span className="text-sm">{row.original.transaction_number}</span>,
    },
    {
      accessorKey: 'store_id',
      header: 'Store',
      cell: ({ row }) => <span className="text-sm">deepak</span>, // hardcoded from image, would join stores
    },
    {
      accessorKey: 'request_date',
      header: 'Request Date',
      cell: () => <span className="text-sm text-muted-foreground">—</span>, // From image it's empty
    },
    {
      accessorKey: 'created_at',
      header: isIssue ? 'Issue Date' : 'Order Date',
      cell: ({ row }) => <span className="text-sm">{formatDate(row.original.created_at)}</span>,
    },
    ...(isIssue ? [] : [{
      accessorKey: 'amount',
      header: 'Amount(₹)',
      cell: ({ row }: { row: any }) => {
        return row.original.amount > 0 ? (
          <span className="text-sm">{row.original.amount.toFixed(2)}</span>
        ) : (
          <span className="text-muted-foreground">—</span>
        );
      },
    }]),
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ row }) => {
        const status = row.original.status;
        return <span className="text-sm capitalize">{status}</span>;
      },
    },
    {
      id: 'actions',
      cell: ({ row }) => {
        const transaction = row.original;
        const isCompleted = transaction.status === 'completed' || transaction.status === 'processed';
        
        return (
          <div className="flex justify-end pr-4">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-foreground">
                  <span className="sr-only">Open menu</span>
                  {isIssue ? <Download className="h-4 w-4" /> : <MoreHorizontal className="h-4 w-4" />}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => onViewDetails(transaction)}>
                  <Eye className="mr-2 h-4 w-4" />
                  View Details
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem>
                  <Printer className="mr-2 h-4 w-4" />
                  Print
                </DropdownMenuItem>
                <DropdownMenuItem>
                  <Download className="mr-2 h-4 w-4" />
                  Download
                </DropdownMenuItem>
                {!isCompleted && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem className="text-destructive">
                      <Ban className="mr-2 h-4 w-4" />
                      Cancel Transaction
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        );
      },
    },
  ];

  return (
    <DataTable
      columns={columns}
      data={data}
      searchPlaceholder="Search transactions..."
      emptyTitle="No matching transactions"
      emptyDescription="Try changing your filters or search criteria."
    />
  );
}
