'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DataTable } from '@/components/shared/data-table';
import { Badge } from '@/components/ui/badge';
import { formatCurrency } from '@/lib/format';
import type { ColumnDef } from '@tanstack/react-table';
import { ShoppingCart, ClipboardList } from '@/components/icon-set';

interface SalesOrder {
  id: string;
  number: string;
  storeName: string;
  status: string;
  totalAmount: number;
  createdAt: string;
}

interface Issue {
  id: string;
  number: string;
  storeName: string;
  status: string;
  createdAt: string;
}

interface Props {
  defaultTab: string;
  salesOrders: SalesOrder[];
  issues: Issue[];
}

const STATUS_COLORS: Record<string, string> = {
  paid: 'bg-emerald-100 text-emerald-700 border-emerald-200',
  partial: 'bg-amber-100 text-amber-700 border-amber-200',
  unpaid: 'bg-red-100 text-red-700 border-red-200',
  pending: 'bg-amber-100 text-amber-700 border-amber-200',
  approved: 'bg-blue-100 text-blue-700 border-blue-200',
  completed: 'bg-emerald-100 text-emerald-700 border-emerald-200',
  draft: 'bg-slate-100 text-slate-600 border-slate-200',
};

const salesColumns: ColumnDef<SalesOrder, unknown>[] = [
  { accessorKey: 'number', header: 'Order No.', cell: ({ row }) => <span className="font-medium">{row.original.number}</span> },
  { accessorKey: 'storeName', header: 'Store' },
  { accessorKey: 'createdAt', header: 'Date', cell: ({ row }) => new Date(row.original.createdAt).toLocaleDateString('en-IN') },
  { accessorKey: 'totalAmount', header: () => <div className="text-right">Amount</div>, cell: ({ row }) => <div className="text-right">{formatCurrency(row.original.totalAmount)}</div> },
  { accessorKey: 'status', header: 'Status', cell: ({ row }) => (
      <Badge variant="outline" className={`shadow-none capitalize text-xs ${STATUS_COLORS[row.original.status] ?? ''}`}>
        {row.original.status}
      </Badge>
    )
  },
];

const issuesColumns: ColumnDef<Issue, unknown>[] = [
  { accessorKey: 'number', header: 'Issue No.', cell: ({ row }) => <span className="font-medium">{row.original.number}</span> },
  { accessorKey: 'storeName', header: 'Store' },
  { accessorKey: 'createdAt', header: 'Date', cell: ({ row }) => new Date(row.original.createdAt).toLocaleDateString('en-IN') },
  { accessorKey: 'status', header: 'Status', cell: ({ row }) => (
      <Badge variant="outline" className={`shadow-none capitalize text-xs ${STATUS_COLORS[row.original.status] ?? ''}`}>
        {row.original.status}
      </Badge>
    )
  },
];

export function MyTransactionsView({ defaultTab, salesOrders, issues }: Props) {
  const router = useRouter();
  const sp = useSearchParams();

  const handleTabChange = (val: string) => {
    const params = new URLSearchParams(sp.toString());
    params.set('tab', val);
    router.push(`?${params.toString()}`);
  };

  return (
    <Tabs defaultValue={defaultTab} onValueChange={handleTabChange} className="w-full">
      <TabsList className="mb-4">
        <TabsTrigger value="sales" className="flex gap-2">
          <ShoppingCart className="h-4 w-4" />
          My Sales Orders
        </TabsTrigger>
        <TabsTrigger value="issues" className="flex gap-2">
          <ClipboardList className="h-4 w-4" />
          My Issues
        </TabsTrigger>
      </TabsList>
      
      <TabsContent value="sales">
        <DataTable
          columns={salesColumns}
          data={salesOrders}
          searchPlaceholder="Search orders..."
          emptyTitle="No sales orders"
          emptyDescription="You haven't created any sales orders yet."
        />
      </TabsContent>
      
      <TabsContent value="issues">
        <DataTable
          columns={issuesColumns}
          data={issues}
          searchPlaceholder="Search issues..."
          emptyTitle="No issues"
          emptyDescription="You haven't requested any issues yet."
        />
      </TabsContent>
    </Tabs>
  );
}
