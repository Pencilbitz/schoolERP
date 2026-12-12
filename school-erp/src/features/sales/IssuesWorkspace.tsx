'use client';

import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Search, FilterX, Plus } from '@/components/icon-set';
import { IssuesTable } from './IssuesTable';

interface IssuesWorkspaceProps {
  data: any[]; // Joined row type
  stores: { id: string; name: string }[];
  totalCount: number;
  pendingCount: number;
  completedCount: number;
}

export function IssuesWorkspace({ 
  data, 
  stores, 
  totalCount, 
  pendingCount, 
  completedCount 
}: IssuesWorkspaceProps) {
  const router = useRouter();
  const searchParams = useSearchParams();

  // URL state
  const currentStore = searchParams.get('store_id') || 'all';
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
    router.push('/sales/issues');
  };

  return (
    <div className="space-y-6">
      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-3 2xl:grid-fill-3">
        <Card className="bg-white shadow-sm border-slate-100">
          <CardContent className="p-4 flex flex-col justify-between h-full">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Total Issues</p>
            <div className="mt-2 text-2xl font-bold text-slate-900">{totalCount}</div>
          </CardContent>
        </Card>
        <Card className="bg-white shadow-sm border-slate-100">
          <CardContent className="p-4 flex flex-col justify-between h-full">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Pending</p>
            <div className="mt-2 text-2xl font-bold text-amber-600">{pendingCount}</div>
          </CardContent>
        </Card>
        <Card className="bg-white shadow-sm border-slate-100">
          <CardContent className="p-4 flex flex-col justify-between h-full">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Completed</p>
            <div className="mt-2 text-2xl font-bold text-emerald-600">{completedCount}</div>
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
                    placeholder="Issue No / Recipient..." 
                    className="pl-8 h-9 border-slate-200"
                    value={localSearch}
                    onChange={(e) => setLocalSearch(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
                    onBlur={handleSearch}
                  />
                </div>
              </div>

              <div className="space-y-1.5 w-48">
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

              <Button variant="ghost" size="sm" onClick={resetFilters} className="h-9 shrink-0 text-slate-500">
                <FilterX className="mr-2 h-4 w-4" />
                Reset
              </Button>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <Button 
                className="h-9 bg-[#0066FF] hover:bg-[#0052CC]"
                onClick={() => router.push('/sales/issues/new')}
              >
                <Plus className="mr-2 h-4 w-4" />
                Create Issue
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="bg-white rounded-xl shadow-sm border border-slate-100 overflow-hidden">
        <IssuesTable data={data} />
      </div>
    </div>
  );
}
