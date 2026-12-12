'use client';

import { ColumnDef } from '@tanstack/react-table';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/shared/data-table';
import { formatDate } from '@/lib/format';
import { Download, MoreVertical } from '@/components/icon-set';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { VwPurchaseWorkflowRow } from '@/types/database';

interface PurchasesTableProps {
  data: VwPurchaseWorkflowRow[];
  onViewDetails: (purchase: VwPurchaseWorkflowRow) => void;
}

export function PurchasesTable({ data, onViewDetails }: PurchasesTableProps) {
  const columns: ColumnDef<VwPurchaseWorkflowRow>[] = [
    {
      accessorKey: 'id', // We don't have a specific Purchase-Id field in the DB view, using a derived one
      header: 'Purchase-Id',
      cell: ({ row }) => (
        <span className="text-sm font-medium">PURCHASEFLOW{row.original.purchase_order_id.substring(0, 4).toUpperCase()}</span>
      ),
    },
    {
      accessorKey: 'requirement_number',
      header: 'Req No.',
      cell: ({ row }) => (
        <span className="text-sm">{row.original.requirement_number || '-'}</span>
      ),
    },
    {
      accessorKey: 'order_number',
      header: 'PO No.',
      cell: ({ row }) => (
        <span className="text-sm">{row.original.order_number || '-'}</span>
      ),
    },
    {
      id: 'grn_no',
      header: 'GRN No.',
      cell: ({ row }) => {
        const grns = row.original.grns;
        if (!grns || grns.length === 0) return <span className="text-sm">-</span>;
        return (
          <span className="text-sm flex items-center gap-1">
            {grns[0].number} {grns.length > 1 && <span className="text-xs text-muted-foreground">({grns.length})</span>}
          </span>
        );
      },
    },
    {
      id: 'bill_no',
      header: 'Bill No',
      cell: ({ row }) => {
        const bills = row.original.bills;
        if (!bills || bills.length === 0) return <span className="text-sm">-</span>;
        return (
          <span className="text-sm flex items-center gap-1">
            {bills[0].number} {bills.length > 1 && <span className="text-xs text-muted-foreground">({bills.length})</span>}
          </span>
        );
      },
    },
    {
      accessorKey: 'supplier_name',
      header: 'Supplier Name',
      cell: ({ row }) => (
        <span className="text-sm">{row.original.supplier_name}</span>
      ),
    },
    {
      accessorKey: 'created_at',
      header: 'Date Created',
      cell: ({ row }) => (
        <span className="text-sm">{formatDate(row.original.created_at)}</span>
      ),
    },
    {
      accessorKey: 'workflow_stage',
      header: 'Status',
      cell: ({ row }) => {
        const stage = row.original.workflow_stage;
        let label = stage;

        switch (stage) {
          case 'completed': label = 'Purchase Order Completed'; break;
          case 'in_progress': label = 'Purchase Order In Progress'; break;
          case 'approved': label = 'Requirement Approved'; break;
          case 'draft': label = 'Purchase Order Created'; break;
          case 'goods_received': label = 'Purchase Order Closed'; break;
          default: label = stage;
        }

        return <span className="text-sm text-foreground">{label}</span>;
      },
    },
    {
      id: 'next_action',
      header: 'Action',
      cell: ({ row }) => {
        const stage = row.original.workflow_stage;
        let action = '';
        if (stage === 'approved' || stage === 'draft') action = 'REQUEST QUOTE';
        else if (stage === 'in_progress') action = 'RECEIVE GOODS';
        else if (stage === 'goods_received') action = 'Create Bill';
        else if (stage === 'completed' || stage === 'cancelled') action = 'Return Items';

        if (!action) return <span className="text-sm text-muted-foreground">-</span>;

        return (
          <Button variant="link" size="sm" className="h-8 p-0 text-sm font-medium text-blue-600 hover:text-blue-800 uppercase" onClick={() => onViewDetails(row.original)}>
            {action}
          </Button>
        );
      },
    },
    {
      id: 'actions',
      cell: ({ row }) => {
        const purchase = row.original;
        
        return (
          <div className="flex items-center justify-end gap-2 pr-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="h-8 w-8">
                  <span className="sr-only">Open menu</span>
                  <MoreVertical className="h-4 w-4 text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem onClick={() => onViewDetails(purchase)}>
                  View Details
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button variant="ghost" size="icon" className="h-8 w-8">
              <Download className="h-4 w-4 text-muted-foreground" />
            </Button>
          </div>
        );
      },
    },
  ];
  return <DataTable columns={columns} data={data} searchPlaceholder="Search PO number..." />;
}
