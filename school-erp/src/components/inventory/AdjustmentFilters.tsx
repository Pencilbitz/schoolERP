import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Search, X } from '@/components/icon-set';
import { ADJUSTMENT_TYPES, ADJUSTMENT_STATUSES } from '@/features/inventory/schema';

export function AdjustmentFilters() {
  return (
    <div className="flex flex-col gap-4 p-4 border rounded-none bg-card md:flex-row md:items-center">
      <div className="relative flex-1">
        <Search className="absolute w-4 h-4 text-muted-foreground left-3 top-3" />
        <Input 
          placeholder="Search adjustments..." 
          className="pl-9"
        />
      </div>
      
      <div className="flex flex-wrap gap-2 md:flex-nowrap">
        <Select>
          <SelectTrigger className="w-[140px]">
            <SelectValue placeholder="Store" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Stores</SelectItem>
            {/* Real stores would be mapped here */}
          </SelectContent>
        </Select>

        <Select>
          <SelectTrigger className="w-[140px]">
            <SelectValue placeholder="Type" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Types</SelectItem>
            {ADJUSTMENT_TYPES.map(type => (
              <SelectItem key={type} value={type}>{type}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select>
          <SelectTrigger className="w-[140px]">
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Statuses</SelectItem>
            {ADJUSTMENT_STATUSES.map(status => (
              <SelectItem key={status} value={status} className="capitalize">{status}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Button variant="ghost" size="icon" className="shrink-0" title="Clear Filters">
          <X className="w-4 h-4" />
        </Button>
      </div>
    </div>
  );
}
