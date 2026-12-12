'use client';

import { useRouter, useSearchParams } from 'next/navigation';

import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ACTION_APPROVAL_STATUS_LABELS, ACTION_APPROVAL_STATUSES, ACTION_TYPE_LABELS, ACTION_TYPES } from '@/features/discipline/schema';

const ALL = '__all__';

/** URL-driven, same convention as [IncidentFilters](./incident-filters.tsx). */
export function ActionLogFilters({
  basePath = '/discipline/reports/action-log',
  actionType,
  approvalStatus,
  from,
  to,
}: {
  basePath?: string;
  actionType: string | null;
  approvalStatus: string | null;
  from: string | null;
  to: string | null;
}) {
  const router = useRouter();
  const params = useSearchParams();

  function set(mutate: (next: URLSearchParams) => void) {
    const next = new URLSearchParams(params.toString());
    mutate(next);
    router.replace(next.toString() ? `${basePath}?${next.toString()}` : basePath, { scroll: false });
  }

  function setOrClear(key: string, value: string) {
    set((n) => (value === ALL ? n.delete(key) : n.set(key, value)));
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Select value={actionType ?? ALL} onValueChange={(v) => setOrClear('action', v)}>
        <SelectTrigger className="w-44" aria-label="Filter by action type">
          <SelectValue placeholder="Any action" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>Any action</SelectItem>
          {ACTION_TYPES.map((key) => (
            <SelectItem key={key} value={key}>
              {ACTION_TYPE_LABELS[key]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select value={approvalStatus ?? ALL} onValueChange={(v) => setOrClear('status', v)}>
        <SelectTrigger className="w-48" aria-label="Filter by approval status">
          <SelectValue placeholder="Any status" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>Any status</SelectItem>
          {ACTION_APPROVAL_STATUSES.map((key) => (
            <SelectItem key={key} value={key}>
              {ACTION_APPROVAL_STATUS_LABELS[key]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Input
        type="date"
        value={from ?? ''}
        onChange={(event) => set((n) => (event.target.value ? n.set('from', event.target.value) : n.delete('from')))}
        className="h-9 w-40"
        aria-label="From date"
      />
      <Input
        type="date"
        value={to ?? ''}
        onChange={(event) => set((n) => (event.target.value ? n.set('to', event.target.value) : n.delete('to')))}
        className="h-9 w-40"
        aria-label="To date"
      />
    </div>
  );
}
