'use client';

import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Search, FilterX, Plus } from '@/components/icon-set';
import { SalesOrdersTable } from './SalesOrdersTable';

interface SalesOrdersWorkspaceProps {
  data: any[]; // Using any[] temporarily for the joined row type
  stores: { id: string; name: string }[];
  totalCount: number;
  pendingCount: number;
  deliveredCount: number;
}

export function SalesOrdersWorkspace({ 
  data, 
  stores, 
  totalCount, 
  pendingCount, 
  deliveredCount 
}: SalesOrdersWorkspaceProps) {
  const router = useRouter();
  const searchParams = useSearchParams();

  // URL state
  const currentStore = searchParams.get('store_id') || 'all';
  const currentType = searchParams.get('type') || 'all';
  const currentStatus = searchParams.get('status') || 'all';
  const searchQ = searchParams.get('q') || '';

  // Local state
  const [localSearch, setLocalSearch] = useState(searchQ);

  const updateFilters = (key: string, value: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (value && value !== 'all') {
      params.set(key, value);
    } else {
      params.delete(key);
    }
    params.delete('page');
    router.push(`?${params.toString()}`);
  };

  const handleSearch = () => {
    updateFilters('q', localSearch);
  };

  const resetFilters = () => {
    setLocalSearch('');
    router.push('/sales/orders');
  };

  return (
    <div className="space-y-6">
      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-3 2xl:grid-fill-3">
        <Card className="bg-white shadow-sm border-slate-100">
          <CardContent className="p-4 flex flex-col justify-between h-full">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Total Sales Orders</p>
            <div className="mt-2 text-2xl font-bold text-slate-900">{totalCount}</div>
          </CardContent>
        </Card>
        <Card className="bg-white shadow-sm border-slate-100">
          <CardContent className="p-4 flex flex-col justify-between h-full">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Pending Delivery</p>
            <div className="mt-2 text-2xl font-bold text-blue-600">{pendingCount}</div>
          </CardContent>
        </Card>
        <Card className="bg-white shadow-sm border-slate-100">
          <CardContent className="p-4 flex flex-col justify-between h-full">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Delivered</p>
            <div className="mt-2 text-2xl font-bold text-emerald-600">{deliveredCount}</div>
          </CardContent>
        </Card>
      </div>

      {/* Toolbar */}
      <Card className="shadow-sm border-slate-100 bg-white">
        <CardContent className="p-4">
          <div className="flex flex-col lg:flex-row items-start lg:items-end justify-between gap-4">
            
            <div className="flex flex-wrap items-end gap-4 flex-1">
              <div className="space-y-1.5 w-full sm:w-64 relative">
                <Label className="text-xs text-slate-500">Search</Label>
                <div className="relative">
                  <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
                  <Input 
                    placeholder="Order No / Customer..." 
                    className="pl-8 h-9 border-slate-200"
                    value={localSearch}
                    onChange={(e) => setLocalSearch(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
                    onBlur={handleSearch}
                  />
                </div>
              </div>

              <div className="space-y-1.5 w-40">
                <Label className="text-xs text-slate-500">Store</Label>
                <Select value={currentStore} onValueChange={(val) => updateFilters('store_id', val)}>
                  <SelectTrigger className="h-9 border-slate-200">
                    <SelectValue placeholder="All" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Stores</SelectItem>
                    {stores.map((s) => (
                      <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5 w-40">
                <Label className="text-xs text-slate-500">Sales Type</Label>
                <Select value={currentType} onValueChange={(val) => updateFilters('type', val)}>
                  <SelectTrigger className="h-9 border-slate-200">
                    <SelectValue placeholder="All" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Types</SelectItem>
                    <SelectItem value="direct">Direct</SelectItem>
                    <SelectItem value="online">Online</SelectItem>
                    <SelectItem value="offline">Offline</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5 w-48">
                <Label className="text-xs text-slate-500">Payment Status</Label>
                <Select value={currentStatus} onValueChange={(val) => updateFilters('status', val)}>
                  <SelectTrigger className="h-9 border-slate-200">
                    <SelectValue placeholder="All" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Statuses</SelectItem>
                    <SelectItem value="unpaid">Unpaid</SelectItem>
                    <SelectItem value="partial">Partial</SelectItem>
                    <SelectItem value="paid">Paid</SelectItem>
                    <SelectItem value="refunded">Refunded</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <Button variant="ghost" size="sm" onClick={resetFilters} className="h-9 shrink-0 text-slate-500">
                <FilterX className="mr-2 h-4 w-4" />
                Reset
              </Button>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <Button 
                className="h-9 bg-[#0066FF] hover:bg-[#0052CC]"
                onClick={() => router.push('/sales/orders/new')}
              >
                <Plus className="mr-2 h-4 w-4" />
                Create Order
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="bg-white rounded-xl shadow-sm border border-slate-100 overflow-hidden">
        <SalesOrdersTable data={data} />
      </div>
    </div>
  );
}
