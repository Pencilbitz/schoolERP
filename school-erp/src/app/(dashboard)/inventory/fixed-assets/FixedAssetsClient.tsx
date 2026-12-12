'use client';

import { useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/shared/data-table';
import { Badge } from '@/components/ui/badge';
import { formatCurrency, formatDate } from '@/lib/format';
import { PageHeader } from '@/components/shared/page-header';
import { ReportExportBar } from '@/components/shared/report-export-bar';
import type { ReportSheetColumn } from '@/features/reports/report-sheet';
import { ReportToolbar } from '@/features/reports/ReportToolbar';
import { FilterDrawer } from '@/features/reports/FilterDrawer';
import { ActiveFilterChips } from '@/features/reports/ActiveFilterChips';

import { useFixedAssets, type FixedAsset } from '@/features/fixed-assets/useFixedAssets';
import { AssetActionMenu } from '@/features/fixed-assets/components/AssetActionMenu';
import { AssetDetailsDrawer } from '@/features/fixed-assets/components/AssetDetailsDrawer';

interface FixedAssetsClientProps {
  /** Heads the printed register and the workbook. */
  schoolName?: string;
  initialCategories: { id: string; name: string }[];
  initialLocations: { id: string; name: string }[];
}

export default function FixedAssetsClient({
  schoolName,
  initialCategories,
  initialLocations,
}: FixedAssetsClientProps) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [globalSearch, setGlobalSearch] = useState('');
  const [localFilters, setLocalFilters] = useState<Record<string, string>>({
    category_id: 'all',
    location_id: 'all',
    status: 'all',
  });
  const [appliedFilters, setAppliedFilters] = useState<Record<string, string>>(localFilters);
  const [isFilterDrawerOpen, setIsFilterDrawerOpen] = useState(false);

  // Asset Details Drawer state
  const [selectedAsset, setSelectedAsset] = useState<FixedAsset | null>(null);
  const [isDetailsOpen, setIsDetailsOpen] = useState(false);

  const { data, totalCount, isLoading, error } = useFixedAssets({
    page,
    pageSize,
    globalSearch,
    filters: appliedFilters,
  });

  const filterConfigs = [
    {
      id: 'category_id',
      label: 'Item Category',
      type: 'select' as const,
      options: initialCategories.map((c) => ({ label: c.name, value: c.id })),
    },
    {
      id: 'location_id',
      label: 'Store / Location',
      type: 'select' as const,
      options: initialLocations.map((l) => ({ label: l.name, value: l.id })),
    },
    {
      id: 'status',
      label: 'Asset Status',
      type: 'select' as const,
      options: [
        { label: 'Active', value: 'active' },
        { label: 'Under Repair', value: 'under_repair' },
        { label: 'Disposed', value: 'disposed' },
        { label: 'Lost', value: 'lost' },
      ],
    },
  ];

  const handleApplyFilters = () => {
    setAppliedFilters({ ...localFilters });
    setPage(1);
  };

  const handleResetFilters = () => {
    const reset = { category_id: 'all', location_id: 'all', status: 'all' };
    setLocalFilters(reset);
    setAppliedFilters(reset);
    setPage(1);
  };

  const handleRemoveFilter = (id: string) => {
    const updated = { ...appliedFilters, [id]: 'all' };
    setLocalFilters(updated);
    setAppliedFilters(updated);
    setPage(1);
  };

  const handleViewDetails = (asset: FixedAsset) => {
    setSelectedAsset(asset);
    setIsDetailsOpen(true);
  };

  const handleActionStub = (actionName: string) => {
    toast.info(`${actionName} functionality will be implemented in the next module update.`);
  };

  /**
   * What the register comes out as, declared once for all three files.
   *
   * Separate from the `columns` below, which carry `cell` renderers — a badge,
   * a row menu — that have no meaning on paper. Same labels, same order.
   */
  const EXPORT_COLUMNS: ReportSheetColumn[] = [
    { key: 'asset_code', label: 'Asset Code' },
    { key: 'asset_name', label: 'Asset Name' },
    { key: 'category', label: 'Category' },
    { key: 'location', label: 'Store/Location' },
    { key: 'custodian', label: 'Issued To' },
    { key: 'purchase_date', label: 'Purchased Date', format: 'date' },
    { key: 'purchase_cost', label: 'Purchase Price', format: 'currency', total: true },
    { key: 'status', label: 'Status' },
  ];

  const exportRows = data.map((asset) => ({
    asset_code: asset.asset_code,
    asset_name: asset.asset_name,
    category: asset.category?.name ?? null,
    location: asset.location?.name ?? null,
    custodian: asset.custodian?.full_name ?? null,
    purchase_date: asset.purchase_date ?? null,
    purchase_cost: asset.purchase_cost ?? null,
    status: asset.status ? asset.status.replace('_', ' ') : null,
  }));

  const columns = [
    {
      accessorKey: 'asset_code',
      header: 'Asset Code',
      cell: ({ row }: any) => <span className="font-mono text-sm">{row.original.asset_code}</span>,
    },
    {
      accessorKey: 'asset_name',
      header: 'Asset Name',
    },
    {
      accessorKey: 'category.name',
      header: 'Category',
      cell: ({ row }: any) => row.original.category?.name || '-',
    },
    {
      accessorKey: 'location.name',
      header: 'Store/Location',
      cell: ({ row }: any) => row.original.location?.name || '-',
    },
    {
      accessorKey: 'custodian.full_name',
      header: 'Issued To',
      cell: ({ row }: any) => row.original.custodian?.full_name || '-',
    },
    {
      accessorKey: 'purchase_date',
      header: 'Purchased Date',
      cell: ({ row }: any) => row.original.purchase_date ? formatDate(row.original.purchase_date) : '-',
    },
    {
      accessorKey: 'purchase_cost',
      header: 'Purchase Price',
      cell: ({ row }: any) => row.original.purchase_cost ? formatCurrency(row.original.purchase_cost) : '-',
    },
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ row }: any) => {
        const s = row.original.status;
        return (
          <Badge variant={s === 'active' ? 'success' : s === 'under_repair' ? 'warning' : 'secondary'} className="capitalize">
            {s.replace('_', ' ')}
          </Badge>
        );
      },
    },
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }: any) => (
        <AssetActionMenu
          asset={row.original}
          onViewDetails={handleViewDetails}
          onEdit={() => handleActionStub('Edit Asset')}
          onIssue={() => handleActionStub('Issue Asset')}
          onReturn={() => handleActionStub('Return Asset')}
          onTransfer={() => handleActionStub('Transfer Asset')}
          onViewHistory={() => handleActionStub('View History')}
        />
      ),
    },
  ];

  const activeFilterCount = Object.values(appliedFilters).filter((v) => v !== 'all').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-1">
        <PageHeader
          title="Fixed Assets Register"
          description="Manage and track fixed assets across the organisation."
          breadcrumbs={[{ label: 'Inventory Store', href: '/inventory' }, { label: 'Fixed Assets' }]}
        />
      </div>

      <div className="bg-surface border border-border rounded-lg p-4 shadow-sm space-y-4">
        <ReportToolbar
          searchPlaceholder="Search asset name, code, tag..."
          globalSearch={globalSearch}
          onSearchChange={(v) => { setGlobalSearch(v); setPage(1); }}
          activeFilterCount={activeFilterCount}
          onOpenFilters={() => setIsFilterDrawerOpen(true)}
          exports={
            /* Was a stub toast for CSV and a bare `window.print()`, which
               printed the sidebar and the filter bar along with whichever
               25 rows the table was showing. All three now build the register
               as a document, from every row the filters matched. */
            <ReportExportBar
              pageKey="inventory"
              schoolName={schoolName}
              title="Fixed Assets Register"
              subtitle={`${data.length} asset(s)`}
              columns={EXPORT_COLUMNS}
              rows={exportRows}
              filenameBase="fixed-assets-register"
            />
          }
        />
        <ActiveFilterChips
          filters={filterConfigs}
          localFilters={appliedFilters}
          filterOptions={{}}
          onRemoveFilter={handleRemoveFilter}
        />
      </div>

      <div className="bg-surface border border-border rounded-lg shadow-sm overflow-hidden">
        {error ? (
          <div className="p-8 text-center text-destructive">
            <p>Could not load assets: {error.message}</p>
            <Button variant="outline" className="mt-4" onClick={() => window.location.reload()}>Retry</Button>
          </div>
        ) : (
          <DataTable
            columns={columns}
            data={data}
            emptyTitle="No Assets Found"
            emptyDescription={
              globalSearch || activeFilterCount > 0 
                ? "No assets match your selected filters and search criteria."
                : "No fixed assets have been registered yet."
            }
            emptyAction={
              (globalSearch || activeFilterCount > 0) && (
                <Button variant="outline" onClick={handleResetFilters}>Clear Filters</Button>
              )
            }
            // For server-side pagination simulation in this generic DataTable
            // We would ideally pass pageCount and manualPagination=true to the DataTable component
            // Since this DataTable is built for client-side mostly, we assume it's handling it gracefully 
            // or we just render the raw data (which is a single page).
          />
        )}
      </div>

      {/* Pagination controls for server-side logic */}
      <div className="flex items-center justify-between text-sm">
        <div className="text-muted-foreground">
          Showing <span className="font-medium">{(page - 1) * pageSize + (data.length > 0 ? 1 : 0)}</span> to <span className="font-medium">{(page - 1) * pageSize + data.length}</span> of <span className="font-medium">{totalCount}</span> assets
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" disabled={page === 1} onClick={() => setPage(p => p - 1)}>Previous</Button>
          <Button variant="outline" size="sm" disabled={page * pageSize >= totalCount} onClick={() => setPage(p => p + 1)}>Next</Button>
        </div>
      </div>

      <FilterDrawer
        open={isFilterDrawerOpen}
        onOpenChange={setIsFilterDrawerOpen}
        filters={filterConfigs}
        filterOptions={{}}
        localFilters={localFilters}
        onFilterChange={(id, val) => setLocalFilters(prev => ({ ...prev, [id]: val }))}
        onApply={handleApplyFilters}
        onReset={handleResetFilters}
      />

      <AssetDetailsDrawer 
        asset={selectedAsset}
        open={isDetailsOpen}
        onOpenChange={setIsDetailsOpen}
      />
    </div>
  );
}
