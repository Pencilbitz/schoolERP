import type { Metadata } from 'next';
import { requirePage } from '@/lib/auth/session';
import { VerificationSummaryCards } from '@/components/fixed-assets/VerificationSummaryCards';
import { VerificationFilters } from '@/components/fixed-assets/VerificationFilters';
import { AssetVerificationTable } from '@/components/fixed-assets/AssetVerificationTable';
import { Button } from '@/components/ui/button';
import { Plus, Download, Info } from '@/components/icon-set';
import Link from 'next/link';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';

export const metadata: Metadata = { title: 'Asset Verification | Fixed Assets' };

export default async function FixedAssetVerificationPage() {
  await requirePage('inventory');

  return (
    <div className="flex flex-col gap-6 p-6">
      {/* Header */}
      <div className="flex flex-col items-start justify-between gap-4 md:flex-row md:items-center">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-3xl font-bold tracking-tight">Asset Verification</h1>
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="icon" className="w-6 h-6 rounded-full text-muted-foreground">
                    <Info className="w-4 h-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  <p className="max-w-xs">
                    Find each item on the school list. Check where it is and who uses it. Record what you find.
                  </p>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
          <p className="text-muted-foreground">
            Check where school assets are and what condition they are in. Record any differences you find.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline">
            <Download className="w-4 h-4 mr-2" />
            Export
          </Button>
          <Link href="/inventory/fixed-asset-verification/new">
            <Button>
              <Plus className="w-4 h-4 mr-2" />
              Start Verification
            </Button>
          </Link>
        </div>
      </div>

      {/* Summary Cards */}
      <VerificationSummaryCards 
        totalAssets={1248}
        pending={186}
        verified={982}
        discrepancies={42}
        progress={78.7}
      />

      {/* Main Content Area */}
      <div className="flex flex-col gap-4">
        <VerificationFilters />
        <AssetVerificationTable />
        
        {/* Pagination placeholder */}
        <div className="flex items-center justify-between px-2 text-sm text-muted-foreground">
          <div>Showing 1–25 of 186 assets</div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" disabled>Previous</Button>
            <Button variant="outline" size="sm">Next</Button>
          </div>
        </div>
      </div>
    </div>
  );
}
