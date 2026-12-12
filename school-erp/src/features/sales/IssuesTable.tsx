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
import { formatDate } from '@/lib/format';

interface IssuesTableProps {
  data: any[];
}

export function IssuesTable({ data }: IssuesTableProps) {
  const columns: ColumnDef<any>[] = [
    {
      accessorKey: 'requester',
      header: 'Issued To',
      cell: ({ row }) => {
        return (
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 font-medium text-sm border border-slate-200">
              I
            </div>
            <div className="flex flex-col">
              <span className="text-sm font-medium">Internal Staff</span>
              <span className="text-[10px] text-muted-foreground leading-tight">Dept: Admin</span>
            </div>
          </div>
        );
      },
    },
    {
      accessorKey: 'issue_number',
      header: 'Issue Number',
      cell: ({ row }) => <span className="text-sm font-medium text-slate-700">{row.original.issue_number}</span>,
    },
    {
      accessorKey: 'store',
      header: 'Store Name',
      cell: ({ row }) => <span className="text-sm text-slate-600">{row.original.store?.name || '—'}</span>,
    },
    {
      accessorKey: 'created_at',
      header: 'Issued Date',
      cell: ({ row }) => <span className="text-sm text-slate-600">{formatDate(row.original.created_at)}</span>,
    },
    {
      accessorKey: 'status',
      header: 'Issue Status',
      cell: ({ row }) => {
        const s = row.original.status;
        let variant: 'default' | 'destructive' | 'outline' | 'secondary' = 'secondary';
        if (s === 'completed') variant = 'default';
        if (s === 'cancelled') variant = 'destructive';
        if (s === 'pending') variant = 'outline';
        
        return (
          <Badge variant={variant} className={s === 'completed' ? 'bg-blue-100 text-blue-700 hover:bg-blue-100 border-blue-200 shadow-none' : 'shadow-none'}>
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
                  Print Issue Note
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="cursor-pointer">
                  <Download className="mr-2 h-4 w-4 text-slate-500" />
                  Download
                </DropdownMenuItem>
                <DropdownMenuItem className="cursor-pointer text-red-600 focus:text-red-600">
                  <Ban className="mr-2 h-4 w-4" />
                  Cancel Issue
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
        <h3 className="text-sm font-semibold text-slate-900">No Issues Found</h3>
        <p className="mt-1 text-sm text-slate-500 max-w-sm">
          Try adjusting your filters or create a new issue to get started.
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
