'use client';

import { useRouter, useSearchParams } from 'next/navigation';

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

const OPTIONS = [2, 3, 4, 5, 10] as const;

/** URL-driven, same convention as [IncidentFilters](../discipline/incident-filters.tsx). */
export function RepeatOffenderThreshold({ basePath, min }: { basePath: string; min: number }) {
  const router = useRouter();
  const params = useSearchParams();

  return (
    <Select
      value={String(min)}
      onValueChange={(value) => {
        const next = new URLSearchParams(params.toString());
        if (value === '2') next.delete('min');
        else next.set('min', value);
        router.replace(next.toString() ? `${basePath}?${next.toString()}` : basePath, { scroll: false });
      }}
    >
      <SelectTrigger className="w-56" aria-label="Minimum incident count">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {OPTIONS.map((count) => (
          <SelectItem key={count} value={String(count)}>
            {count}+ incidents
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
