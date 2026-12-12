'use client';

import { Search } from '@/components/icons';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ExportCsvButton } from '@/features/fees/export-csv-button';
import { TransferActionsMenu } from '@/features/inventory/transfer-actions-menu';
import { TransferStatusBadge } from '@/features/inventory/transfer-status-badge';
import { TRANSFER_STATUSES, TRANSFER_STATUS_LABELS } from '@/features/inventory/schema';
import { formatDate, formatNumber } from '@/lib/format';
import type { InventoryTransferStatus } from '@/types/database';

export interface RegisterTransfer {
  id: string;
  transferNumber: string;
  fromStoreId: string;
  fromStoreName: string;
  toStoreId: string;
  toStoreName: string;
  itemCount: number;
  totalQty: number;
  transferDate: string;
  status: InventoryTransferStatus;
  createdByName: string;
}

const DATE_PRESETS = [
  { value: '__all__', label: 'All dates' },
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'This week' },
  { value: 'month', label: 'This month' },
  { value: 'last_month', label: 'Last month' },
];

export function ItemTransferRegister({
  transfers,
  stores,
}: {
  transfers: RegisterTransfer[];
  stores: { id: string; name: string }[];
}) {
  return (
    <div className="space-y-3">
      <Toolbar stores={stores} transfers={transfers} />
      {transfers.length > 0 && (
        <p className="text-xs text-muted-foreground">Export covers the rows on this page only.</p>
      )}

      {transfers.length === 0 ? (
        <p className="rounded-lg border border-border px-4 py-10 text-center text-sm text-muted-foreground">
          No matching transfers. Try changing your search or filters.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[64rem] text-sm">
            <thead className="bg-muted/60">
              <tr className="text-left">
                <th className="px-4 py-3 font-medium">Transfer no.</th>
                <th className="px-4 py-3 font-medium">Source</th>
                <th className="px-4 py-3 font-medium">Destination</th>
                <th className="px-4 py-3 text-right font-medium">Items</th>
                <th className="px-4 py-3 text-right font-medium">Total qty</th>
                <th className="px-4 py-3 font-medium">Date</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Created by</th>
                <th className="px-4 py-3">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {transfers.map((row) => (
                <tr key={row.id}>
                  <td className="px-4 py-3">
                    <Link
                      href={`/inventory/item-transfer/${row.id}`}
                      className="font-mono font-medium text-primary-strong hover:underline"
                    >
                      {row.transferNumber}
                    </Link>
                  </td>
                  <td className="px-4 py-3">{row.fromStoreName}</td>
                  <td className="px-4 py-3">{row.toStoreName}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{row.itemCount}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{formatNumber(row.totalQty)}</td>
                  <td className="px-4 py-3">{formatDate(row.transferDate)}</td>
                  <td className="px-4 py-3">
                    <TransferStatusBadge status={row.status} />
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">{row.createdByName}</td>
                  <td className="px-4 py-3 text-right">
                    <TransferActionsMenu
                      transfer={{ id: row.id, transfer_number: row.transferNumber, status: row.status }}
                      showView={false}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Toolbar({
  stores,
  transfers,
}: {
  stores: { id: string; name: string }[];
  transfers: RegisterTransfer[];
}) {
  const router = useRouter();
  const params = useSearchParams();
  const [term, setTerm] = useState(params.get('q') ?? '');

  function setParam(key: string, value: string | null) {
    const next = new URLSearchParams(params.toString());
    if (value && value !== '__all__') next.set(key, value);
    else next.delete(key);
    next.delete('page');
    router.push(`?${next.toString()}`);
  }

  // Debounced: the request only fires 400ms after the last keystroke, not on every one.
  useEffect(() => {
    const current = params.get('q') ?? '';
    if (term === current) return;
    const handle = setTimeout(() => setParam('q', term.trim() || null), 400);
    return () => clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [term]);

  const hasFilters =
    params.get('q') || params.get('status') || params.get('from_store') || params.get('to_store') || params.get('date');

  return (
    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-surface/60 p-3">
      <div className="min-w-56 flex-1 space-y-1">
        <Label className="text-xs text-muted-foreground">Search</Label>
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <input
            type="search"
            value={term}
            onChange={(event) => setTerm(event.target.value)}
            placeholder="Search transfer number, store or item…"
            className="h-8 w-full rounded-md border border-input bg-background pl-8 text-sm"
          />
        </div>
      </div>

      <div className="space-y-1">
        <Label className="text-xs text-muted-foreground">Status</Label>
        <Select value={params.get('status') ?? '__all__'} onValueChange={(value) => setParam('status', value)}>
          <SelectTrigger size="sm" className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All status</SelectItem>
            {TRANSFER_STATUSES.map((status) => (
              <SelectItem key={status} value={status}>
                {TRANSFER_STATUS_LABELS[status]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1">
        <Label className="text-xs text-muted-foreground">Source store</Label>
        <Select value={params.get('from_store') ?? '__all__'} onValueChange={(value) => setParam('from_store', value)}>
          <SelectTrigger size="sm" className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All stores</SelectItem>
            {stores.map((store) => (
              <SelectItem key={store.id} value={store.id}>
                {store.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1">
        <Label className="text-xs text-muted-foreground">Destination store</Label>
        <Select value={params.get('to_store') ?? '__all__'} onValueChange={(value) => setParam('to_store', value)}>
          <SelectTrigger size="sm" className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All stores</SelectItem>
            {stores.map((store) => (
              <SelectItem key={store.id} value={store.id}>
                {store.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1">
        <Label className="text-xs text-muted-foreground">Transfer date</Label>
        <Select value={params.get('date') ?? '__all__'} onValueChange={(value) => setParam('date', value)}>
          <SelectTrigger size="sm" className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {DATE_PRESETS.map((preset) => (
              <SelectItem key={preset.value} value={preset.value}>
                {preset.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex items-center gap-2">
        {hasFilters && (
          <Button type="button" variant="ghost" size="sm" onClick={() => router.push('?')}>
            Clear filters
          </Button>
        )}
        <ExportCsvButton
          filename="item-transfers"
          headers={['Transfer No.', 'Source', 'Destination', 'Items', 'Total Qty', 'Date', 'Status', 'Created By']}
          rows={transfers.map((row) => [
            row.transferNumber,
            row.fromStoreName,
            row.toStoreName,
            row.itemCount,
            row.totalQty,
            row.transferDate,
            TRANSFER_STATUS_LABELS[row.status],
            row.createdByName,
          ])}
        />
      </div>
    </div>
  );
}
