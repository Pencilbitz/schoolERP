'use client';

import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Search, FilterX, Plus } from '@/components/icon-set';
import { GRNTable } from './GRNTable';

interface GRNWorkspaceProps {
  data: any[]; 
  stores: { id: string; name: string }[];
  suppliers: { id: string; name: string }[];
}

export function GRNWorkspace({ 
  data, 
  stores, 
  suppliers
}: GRNWorkspaceProps) {
  const router = useRouter();
  const searchParams = useSearchParams();

  // URL state
  const currentStore = searchParams.get('store_id') || 'all';
  const currentSupplier = searchParams.get('supplier_id') || 'all';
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
    router.push('/purchases/grn');
  };

  return (
    <div className="space-y-6">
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
                    placeholder="GRN No / PO Ref..." 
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

              <div className="space-y-1.5 w-48">
                <Label className="text-xs text-slate-500">Supplier</Label>
                <Select value={currentSupplier} onValueChange={(val) => updateFilters('supplier_id', val)}>
                  <SelectTrigger className="h-9 border-slate-200">
                    <SelectValue placeholder="All" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Suppliers</SelectItem>
                    {suppliers.map((s) => (
                      <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5 w-40">
                <Label className="text-xs text-slate-500">Status</Label>
                <Select value={currentStatus} onValueChange={(val) => updateFilters('status', val)}>
                  <SelectTrigger className="h-9 border-slate-200">
                    <SelectValue placeholder="All" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Statuses</SelectItem>
                    <SelectItem value="draft">Draft</SelectItem>
                    <SelectItem value="processed">Processed</SelectItem>
                    <SelectItem value="cancelled">Cancelled</SelectItem>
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
                onClick={() => router.push('/purchases?action=create-grn')}
              >
                <Plus className="mr-2 h-4 w-4" />
                Receive Goods
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="bg-white rounded-xl shadow-sm border border-slate-100 overflow-hidden">
        <GRNTable data={data} />
      </div>
    </div>
  );
}
