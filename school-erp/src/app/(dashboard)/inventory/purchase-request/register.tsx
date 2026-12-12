'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { DataTable } from '@/components/shared/data-table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Eye, MoreHorizontal, CheckCircle2, XCircle, Trash2 } from '@/components/icon-set';
import type { ColumnDef } from '@tanstack/react-table';

export interface PurchaseRequestRow {
  id: string;
  code: string;
  storeName: string;
  storeId: string;
  status: string;
  requestedBy: string;
  decidedBy: string | null;
  itemCount: number;
  totalQty: number;
  createdAt: string;
}

const STATUS_COLORS: Record<string, string> = {
  pending: 'bg-amber-100 text-amber-700 border-amber-200',
  approved: 'bg-emerald-100 text-emerald-700 border-emerald-200',
  rejected: 'bg-red-100 text-red-700 border-red-200',
};

const columns: ColumnDef<PurchaseRequestRow, unknown>[] = [
  {
    accessorKey: 'code',
    header: 'Request No.',
    cell: ({ row }) => <span className="font-medium">{row.original.code}</span>,
  },
  {
    accessorKey: 'storeName',
    header: 'Store',
  },
  {
    accessorKey: 'requestedBy',
    header: 'Requester',
  },
  {
    accessorKey: 'createdAt',
    header: 'Date',
    cell: ({ row }) => new Date(row.original.createdAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
  },
  {
    accessorKey: 'itemCount',
    header: 'Items',
    cell: ({ row }) => <span>{row.original.itemCount} items ({row.original.totalQty} qty)</span>,
  },
  {
    accessorKey: 'status',
    header: 'Status',
    cell: ({ row }) => (
      <Badge variant="outline" className={`shadow-none capitalize text-xs ${STATUS_COLORS[row.original.status] ?? ''}`}>
        {row.original.status}
      </Badge>
    ),
  },
  {
    id: 'actions',
    cell: ({ row }) => (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="h-8 w-8"><MoreHorizontal className="h-4 w-4" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem><Eye className="mr-2 h-4 w-4" />View Details</DropdownMenuItem>
          {row.original.status === 'pending' && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem><CheckCircle2 className="mr-2 h-4 w-4 text-emerald-600" />Approve</DropdownMenuItem>
              <DropdownMenuItem><XCircle className="mr-2 h-4 w-4 text-red-500" />Reject</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-red-600 focus:text-red-600"><Trash2 className="mr-2 h-4 w-4" />Delete</DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    ),
  },
];

interface Props {
  requests: PurchaseRequestRow[];
  stores: { id: string; name: string }[];
}

export function PurchaseRequestRegister({ requests, stores }: Props) {
  const router = useRouter();
  const sp = useSearchParams();

  const updateFilter = (key: string, value: string) => {
    const params = new URLSearchParams(sp.toString());
    if (value && value !== 'all') params.set(key, value);
    else params.delete(key);
    params.delete('page');
    router.push(`?${params.toString()}`);
  };

  return (
    <DataTable
      columns={columns}
      data={requests}
      searchPlaceholder="Search request number..."
      emptyTitle="No purchase requests"
      emptyDescription="Create your first purchase request to get started."
      toolbar={() => (
        <div className="flex flex-wrap items-center gap-2">
          <Select value={sp.get('store_id') ?? 'all'} onValueChange={v => updateFilter('store_id', v)}>
            <SelectTrigger className="h-8 w-[160px]"><SelectValue placeholder="Store" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Stores</SelectItem>
              {stores.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={sp.get('status') ?? 'all'} onValueChange={v => updateFilter('status', v)}>
            <SelectTrigger className="h-8 w-[140px]"><SelectValue placeholder="Status" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Statuses</SelectItem>
              <SelectItem value="pending">Pending</SelectItem>
              <SelectItem value="approved">Approved</SelectItem>
              <SelectItem value="rejected">Rejected</SelectItem>
            </SelectContent>
          </Select>
          {(sp.get('store_id') || sp.get('status')) && (
            <Button variant="ghost" size="sm" className="h-8" onClick={() => router.push('/inventory/purchase-request')}>
              Clear
            </Button>
          )}
        </div>
      )}
    />
  );
}
