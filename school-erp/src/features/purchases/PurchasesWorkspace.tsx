'use client';

import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Search, Plus, Filter } from '@/components/icon-set';
import { PurchasesTable } from './PurchasesTable';
import { PurchaseDetailDrawer } from './PurchaseDetailDrawer';
import type { VwPurchaseWorkflowRow } from '@/types/database';

interface PurchasesWorkspaceProps {
  data: VwPurchaseWorkflowRow[];
}

export function PurchasesWorkspace({ data }: PurchasesWorkspaceProps) {
  const router = useRouter();
  const searchParams = useSearchParams();

  // Local state
  const searchQ = searchParams.get('q') || '';
  const [localSearch, setLocalSearch] = useState(searchQ);
  const [selectedPurchase, setSelectedPurchase] = useState<VwPurchaseWorkflowRow | null>(null);

  const handleSearch = () => {
    const params = new URLSearchParams(searchParams.toString());
    if (localSearch) params.set('q', localSearch);
    else params.delete('q');
    router.push(`?${params.toString()}`);
  };

  return (
    <div className="space-y-4">
      {/* Toolbar - Matching Image Exactly */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-xl shadow-sm border border-slate-100">
        <div className="flex flex-wrap items-center gap-4">
          <Button variant="ghost" className="text-blue-600 font-medium px-2 hover:bg-blue-50">
            <Filter className="mr-2 h-4 w-4" />
            Filters
          </Button>
          
          <div className="relative">
            <span className="absolute -top-2 left-3 bg-white px-1 text-[10px] font-medium text-slate-500 uppercase">
              Date Range
            </span>
            <Input 
              type="date"
              className="w-48 h-10 border-slate-200 shadow-none focus-visible:ring-blue-500 text-sm"
            />
          </div>
        </div>

        <div className="flex w-full items-center gap-4 sm:w-auto">
          <div className="relative min-w-0 flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input 
              placeholder="Search" 
              className="pl-9 w-full sm:w-64 h-10 border-slate-200 rounded-full bg-slate-50 shadow-none focus-visible:ring-blue-500"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
              onBlur={handleSearch}
            />
          </div>

          <Button 
            className="h-10 shrink-0 rounded-full bg-[#0066FF] hover:bg-[#0052CC] px-6 shadow-sm"
            onClick={() => router.push('/purchases/requirements/new')}
          >
            <Plus className="mr-2 h-4 w-4" />
            Create
          </Button>
        </div>
      </div>

      {/* Table Section */}
      <div className="bg-white rounded-xl shadow-sm border border-slate-100 overflow-hidden">
        <PurchasesTable 
          data={data}
          onViewDetails={setSelectedPurchase}
        />
      </div>

      <PurchaseDetailDrawer 
        purchase={selectedPurchase}
        open={!!selectedPurchase}
        onOpenChange={(open) => !open && setSelectedPurchase(null)}
      />
    </div>
  );
}
