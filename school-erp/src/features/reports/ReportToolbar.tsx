import type { ReactNode } from 'react';
import { Search, SlidersHorizontal } from '@/components/icon-set';

import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

interface ReportToolbarProps {
  searchPlaceholder: string;
  globalSearch: string;
  onSearchChange: (value: string) => void;
  activeFilterCount: number;
  onOpenFilters: () => void;
  /**
   * The export buttons, when this bar is where they belong.
   *
   * ── What this used to be ───────────────────────────────────────────────────
   * An `onExportCsv`/`onPrint` pair behind a Download icon, which forced every
   * caller into the same two formats and no others. Only one screen ever used
   * it — `FixedAssetsClient` — and it passed a stub toast for CSV and bare
   * `window.print()` for Print, which prints the PAGE: the sidebar, the filter
   * bar, the pager, and only the rows the table happens to be showing.
   *
   * So it is a slot now. The caller passes `ReportExportBar`, which is the same
   * PDF/Excel/Print trio every other report in the product carries, and which
   * builds a document rather than printing the screen. Omitting it leaves this
   * bar to search and filters alone, which is what a report rendered through
   * `ReportEngine` does — its buttons sit in the table's own toolbar, where
   * they can see which columns are still ticked.
   */
  exports?: ReactNode;
}

export function ReportToolbar({
  searchPlaceholder,
  globalSearch,
  onSearchChange,
  activeFilterCount,
  onOpenFilters,
  exports,
}: ReportToolbarProps) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 w-full">
      <div className="flex flex-1 items-center gap-2 max-w-md">
        <Button variant="outline" className="relative" onClick={onOpenFilters}>
          <SlidersHorizontal className="h-4 w-4 mr-2" />
          Filters
          {activeFilterCount > 0 && (
            <Badge variant="secondary" className="ml-2 px-1.5 py-0 text-[10px] rounded-full">
              {activeFilterCount}
            </Badge>
          )}
        </Button>
        <div className="relative w-full">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder={searchPlaceholder}
            className="pl-8"
            value={globalSearch}
            onChange={(e) => onSearchChange(e.target.value)}
          />
        </div>
      </div>
      {exports && <div className="flex items-center gap-2 shrink-0">{exports}</div>}
    </div>
  );
}
