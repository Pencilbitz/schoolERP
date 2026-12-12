import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { FilterX } from '@/components/icon-set';
import type { FilterDefinition } from './types';

interface FilterDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  filters: FilterDefinition[];
  filterOptions: Record<string, { label: string; value: string }[]>;
  localFilters: Record<string, string>;
  onFilterChange: (id: string, value: string) => void;
  onApply: () => void;
  onReset: () => void;
}

export function FilterDrawer({
  open,
  onOpenChange,
  filters,
  filterOptions,
  localFilters,
  onFilterChange,
  onApply,
  onReset,
}: FilterDrawerProps) {
  // Simple dependent filter logic for category -> subcategory
  const selectedCategory = localFilters['category_id'] !== 'all' ? localFilters['category_id'] : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex flex-col sm:max-w-md w-full max-h-[85vh]">
        <DialogHeader>
          <DialogTitle>Report Filters</DialogTitle>
          <DialogDescription>Adjust filters to narrow down the report data.</DialogDescription>
        </DialogHeader>
        
        <div className="flex-1 overflow-y-auto py-6 space-y-6 px-1">
          {filters.map((filter) => {
            const options = filter.options || filterOptions[filter.id] || [];
            
            // Handle dependent visibility
            if (filter.dependsOn) {
              const depVal = localFilters[filter.dependsOn.field];
              if (filter.dependsOn.showIf !== undefined && depVal !== filter.dependsOn.showIf) return null;
              if (filter.dependsOn.hideIf !== undefined && depVal === filter.dependsOn.hideIf) return null;
            }

            return (
              <div key={filter.id} className="space-y-2">
                <Label>{filter.label}</Label>
                {filter.type === 'select' && (
                  <Select 
                    value={localFilters[filter.id]} 
                    onValueChange={(val) => onFilterChange(filter.id, val)}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="All" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All {filter.label}s</SelectItem>
                      {options.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                {filter.type === 'text' && (
                  <Input
                    placeholder={filter.placeholder || `Search ${filter.label}...`}
                    value={localFilters[filter.id] === 'all' ? '' : localFilters[filter.id]}
                    onChange={(e) => onFilterChange(filter.id, e.target.value)}
                  />
                )}
                {filter.type === 'date' && (
                  <Input
                    type="date"
                    value={localFilters[filter.id] === 'all' ? '' : localFilters[filter.id]}
                    onChange={(e) => onFilterChange(filter.id, e.target.value)}
                  />
                )}
                {filter.type === 'switch' && (
                  <div className="flex items-center space-x-2 mt-1">
                    <Switch 
                      checked={localFilters[filter.id] === 'true'} 
                      onCheckedChange={(checked) => onFilterChange(filter.id, checked ? 'true' : 'false')}
                    />
                    <Label className="text-sm text-muted-foreground">{localFilters[filter.id] === 'true' ? 'ON' : 'OFF'}</Label>
                  </div>
                )}
                {filter.type === 'segment' && (
                  <div className="flex w-full bg-muted/50 p-1 rounded-md mt-1">
                    <button
                      className={`flex-1 text-sm py-1.5 rounded-sm transition-colors ${localFilters[filter.id] === 'true' ? 'bg-background shadow-sm font-medium text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
                      onClick={() => onFilterChange(filter.id, 'true')}
                    >
                      Yes
                    </button>
                    <button
                      className={`flex-1 text-sm py-1.5 rounded-sm transition-colors ${localFilters[filter.id] !== 'true' ? 'bg-background shadow-sm font-medium text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
                      onClick={() => onFilterChange(filter.id, 'false')}
                    >
                      No
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <DialogFooter className="shrink-0">
          <div className="flex w-full gap-3">
            <Button variant="outline" className="flex-1" onClick={onReset}>
              <FilterX className="h-4 w-4 mr-2" />
              Reset
            </Button>
            <Button className="flex-1" onClick={() => { onApply(); onOpenChange(false); }}>
              Apply Filters
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
