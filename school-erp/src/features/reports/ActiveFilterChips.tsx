import { Badge } from '@/components/ui/badge';
import { X } from '@/components/icon-set';
import type { FilterDefinition } from './types';

interface ActiveFilterChipsProps {
  filters: FilterDefinition[];
  localFilters: Record<string, string>;
  filterOptions: Record<string, { label: string; value: string }[]>;
  onRemoveFilter: (id: string) => void;
}

export function ActiveFilterChips({ filters, localFilters, filterOptions, onRemoveFilter }: ActiveFilterChipsProps) {
  const activeFilters = filters
    .filter((f) => localFilters[f.id] && localFilters[f.id] !== 'all')
    .map((f) => {
      const val = localFilters[f.id];
      const opts = f.options || filterOptions[f.id] || [];
      const opt = opts.find((o) => o.value === val);
      const displayValue = opt ? opt.label : val;
      return { id: f.id, label: f.label, value: displayValue };
    });

  if (activeFilters.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-2 mb-4">
      {activeFilters.map((f) => (
        <Badge key={f.id} variant="secondary" className="px-2 py-1 pr-1.5 flex items-center gap-1 bg-surface text-foreground font-normal border border-border">
          <span className="text-muted-foreground">{f.label}:</span> {f.value}
          <button
            onClick={() => onRemoveFilter(f.id)}
            className="ml-1 rounded-full p-0.5 hover:bg-muted focus:outline-none focus:ring-2 focus:ring-ring"
            aria-label={`Remove ${f.label} filter`}
          >
            <X className="h-3 w-3" />
          </button>
        </Badge>
      ))}
    </div>
  );
}
