import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Search, X } from '@/components/icon-set';

export function VerificationFilters() {
  return (
    <div className="flex flex-col gap-4 p-4 border rounded-none bg-card md:flex-row md:items-center">
      <div className="relative flex-1">
        <Search className="absolute w-4 h-4 text-muted-foreground left-3 top-3" />
        <Input 
          placeholder="Search asset ID, asset name, serial number or custodian..." 
          className="pl-9"
        />
      </div>
      
      <div className="flex flex-wrap gap-2 md:flex-nowrap">
        <Select>
          <SelectTrigger className="w-[140px]">
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Statuses</SelectItem>
            <SelectItem value="pending">Pending</SelectItem>
            <SelectItem value="verified">Verified</SelectItem>
            <SelectItem value="discrepancy">Difference found</SelectItem>
            <SelectItem value="not_found">Not Found</SelectItem>
          </SelectContent>
        </Select>

        <Select>
          <SelectTrigger className="w-[140px]">
            <SelectValue placeholder="Category" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Categories</SelectItem>
            <SelectItem value="it">IT Equipment</SelectItem>
            <SelectItem value="furniture">Furniture</SelectItem>
            <SelectItem value="vehicles">Vehicles</SelectItem>
          </SelectContent>
        </Select>

        <Select>
          <SelectTrigger className="w-[140px]">
            <SelectValue placeholder="Location" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Locations</SelectItem>
            <SelectItem value="head_office">Head Office</SelectItem>
            <SelectItem value="branch_1">Branch 1</SelectItem>
          </SelectContent>
        </Select>

        <Button variant="ghost" size="icon" className="shrink-0" title="Clear Filters">
          <X className="w-4 h-4" />
        </Button>
      </div>
    </div>
  );
}
