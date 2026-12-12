'use client';

import { useState } from 'react';
import { useSearchParams, useRouter, usePathname } from 'next/navigation';
import { Search, Plus } from '@/components/icon-set';

import { Card, CardContent } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { TransactionsTable } from './TransactionsTable';
import { TransactionDetailDrawer } from './TransactionDetailDrawer';
import type { MyTransactionViewRow } from '@/types/database';

interface TransactionsWorkspaceProps {
  data: MyTransactionViewRow[];
  totalTransactions: number;
  pendingCount: number;
  completedCount: number;
  returnsCount: number;
  stores: { id: string; name: string }[];
}

export function TransactionsWorkspace({
  data,
  totalTransactions,
  pendingCount,
  completedCount,
  returnsCount,
  stores,
}: TransactionsWorkspaceProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const currentTab = searchParams.get('type') || 'all';
  const currentStore = searchParams.get('store_id') || 'all';
  const currentStatus = searchParams.get('status') || 'all';
  const currentSearch = searchParams.get('q') || '';

  const [localSearch, setLocalSearch] = useState(currentSearch);
  const [selectedTransaction, setSelectedTransaction] = useState<MyTransactionViewRow | null>(null);

  const updateFilters = (key: string, value: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (value === 'all' || !value) {
      params.delete(key);
    } else {
      params.set(key, value);
    }
    router.push(`${pathname}?${params.toString()}`);
  };

  const handleSearch = () => {
    updateFilters('q', localSearch);
  };

  const resetFilters = () => {
    setLocalSearch('');
    router.push(pathname);
  };

  return (
    <div className="space-y-4">

      {/* Tabs */}
      <div className="flex justify-center border-b mb-6">
        <Tabs value={currentTab} onValueChange={(val) => updateFilters('type', val)} className="w-full max-w-md">
          <TabsList className="grid w-full grid-cols-2 bg-transparent">
            <TabsTrigger 
              value="sales_order" 
              className="data-[state=active]:bg-transparent data-[state=active]:shadow-none data-[state=active]:border-b-2 data-[state=active]:border-primary data-[state=active]:text-primary-strong rounded-none"
            >
              Sale Order
            </TabsTrigger>
            <TabsTrigger 
              value="issue"
              className="data-[state=active]:bg-transparent data-[state=active]:shadow-none data-[state=active]:border-b-2 data-[state=active]:border-primary data-[state=active]:text-primary-strong rounded-none"
            >
              ISSUE
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {/* Filters Card */}
      <Card className="shadow-sm border-border/50">
        <CardContent className="p-4">
          <div className="flex flex-col sm:flex-row items-start sm:items-end justify-between gap-4">
            <div className="flex flex-wrap items-center gap-6 flex-1">
              {/* Radio Buttons */}
              <div className="flex items-center gap-4 text-sm">
                {currentTab === 'sales_order' || currentTab === 'all' ? (
                  <>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="radio" name="orderType" className="w-4 h-4 text-primary-strong accent-primary" defaultChecked />
                      <span>My Orders</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="radio" name="orderType" className="w-4 h-4 text-primary-strong accent-primary" />
                      <span>Rejected Returns</span>
                    </label>
                  </>
                ) : (
                  <>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="radio" name="issueType" className="w-4 h-4 text-primary-strong accent-primary" defaultChecked />
                      <span>Issues</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="radio" name="issueType" className="w-4 h-4 text-primary-strong accent-primary" />
                      <span>Rejected Issue</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="radio" name="issueType" className="w-4 h-4 text-primary-strong accent-primary" />
                      <span className="flex items-center gap-1">
                        To Be Approved
                        <span className="flex h-4 w-4 items-center justify-center rounded-full bg-blue-600 text-[10px] text-white">0</span>
                      </span>
                    </label>
                  </>
                )}
              </div>
              
              <div className="space-y-1.5 w-48">
                <Label className="text-xs text-muted-foreground">Store *</Label>
                <Select value={currentStore} onValueChange={(val) => updateFilters('store_id', val)}>
                  <SelectTrigger className="h-9">
                    <SelectValue placeholder="All" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All</SelectItem>
                    {stores.map((s) => (
                      <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5 flex-1 max-w-xs">
                <Label className="text-xs text-muted-foreground">{currentTab === 'issue' ? 'Date Range' : 'Order Date Range'}</Label>
                <div className="relative">
                  <Input 
                    type="date"
                    className="h-9 w-full"
                    placeholder={currentTab === 'issue' ? 'Date Range' : 'Order Date Range'}
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <Button variant="ghost" size="icon" onClick={handleSearch} className="h-9 w-9 shrink-0">
                <Search className="h-4 w-4 text-muted-foreground" />
              </Button>
              <Button 
                className="h-9 shrink-0 rounded-full px-4 bg-blue-600 hover:bg-blue-700"
                onClick={() => router.push(currentTab === 'issue' ? '/transactions/issue/new' : '/transactions/sales-order/new')}
              >
                <Plus className="mr-2 h-4 w-4" />
                Create
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Table */}
      <Card>
        <CardContent className="p-0">
          <TransactionsTable 
            data={data} 
            currentTab={currentTab}
            onViewDetails={(txn) => setSelectedTransaction(txn)}
          />
        </CardContent>
      </Card>

      {/* Details Drawer */}
      <TransactionDetailDrawer 
        open={!!selectedTransaction}
        onOpenChange={(open) => !open && setSelectedTransaction(null)}
        transaction={selectedTransaction}
      />
    </div>
  );
}
