'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { useMemo } from 'react';

import { Badge } from '@/components/ui/badge';
import { RecordManager, type ManagedField } from '@/components/shared/record-manager';
import { createItemStore, deleteItemStore, updateItemStore } from '@/features/inventory/actions';
import { itemStoreSchema, type ItemStoreInput } from '@/features/inventory/schema';
import { formatCurrency } from '@/lib/format';
import type { InventoryItemStoreRow } from '@/types/database';

interface ItemOption {
  id: string;
  code: string;
  name: string;
}
interface StoreOption {
  id: string;
  code: string;
  name: string;
}

export function ItemStoreMappingManager({
  mappings,
  items,
  stores,
  canEdit,
}: {
  mappings: InventoryItemStoreRow[];
  items: ItemOption[];
  stores: StoreOption[];
  canEdit: boolean;
}) {
  const itemLabel = new Map(items.map((i) => [i.id, `${i.name} (${i.code})`]));
  const storeLabel = new Map(stores.map((s) => [s.id, `${s.name} (${s.code})`]));

  const fields = useMemo<ManagedField<ItemStoreInput>[]>(
    () => [
      {
        name: 'item_id',
        label: 'Item',
        type: 'select',
        options: items.map((i) => ({ label: `${i.name} (${i.code})`, value: i.id })),
        required: true,
      },
      {
        name: 'store_id',
        label: 'Store',
        type: 'select',
        options: stores.map((s) => ({ label: `${s.name} (${s.code})`, value: s.id })),
        required: true,
      },
      { name: 'opening_qty', label: 'Opening quantity', type: 'number', min: 0, step: '0.01', wide: false },
      { name: 'opening_rate', label: 'Opening rate', type: 'number', min: 0, step: '0.01', wide: false },
      { name: 'reorder_level', label: 'Reorder level (override)', type: 'number', min: 0, wide: false },
      { name: 'reorder_qty', label: 'Reorder quantity (override)', type: 'number', min: 0, wide: false },
      { name: 'batch_no', label: 'Batch no.', wide: false },
      { name: 'expiry_date', label: 'Expiry date', type: 'date', wide: false },
      { name: 'is_active', label: 'Active', type: 'switch' },
    ],
    [items, stores],
  );

  const columns = useMemo<ColumnDef<InventoryItemStoreRow, unknown>[]>(
    () => [
      {
        id: 'item',
        header: 'Item',
        meta: 'Item',
        cell: ({ row }) => (
          <span className="font-medium">{itemLabel.get(row.original.item_id) ?? 'Unknown item'}</span>
        ),
      },
      {
        id: 'store',
        header: 'Store',
        meta: 'Store',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">
            {storeLabel.get(row.original.store_id) ?? 'Unknown store'}
          </span>
        ),
      },
      {
        accessorKey: 'opening_qty',
        header: 'Opening qty',
        meta: 'Opening qty',
        cell: ({ row }) => <span className="tabular-nums">{row.original.opening_qty}</span>,
      },
      {
        accessorKey: 'opening_rate',
        header: 'Rate',
        meta: 'Rate',
        cell: ({ row }) => (
          <span className="tabular-nums">{formatCurrency(Number(row.original.opening_rate))}</span>
        ),
      },
      {
        accessorKey: 'opening_value',
        header: 'Value',
        meta: 'Value',
        cell: ({ row }) => (
          <span className="font-medium tabular-nums">{formatCurrency(Number(row.original.opening_value))}</span>
        ),
      },
      {
        id: 'batch',
        header: 'Batch / Expiry',
        meta: 'Batch / Expiry',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">
            {[row.original.batch_no, row.original.expiry_date].filter(Boolean).join(' · ') || '—'}
          </span>
        ),
      },
      {
        accessorKey: 'is_active',
        header: 'Status',
        meta: 'Status',
        cell: ({ row }) =>
          row.original.is_active ? (
            <Badge variant="secondary">Active</Badge>
          ) : (
            <Badge variant="outline">Inactive</Badge>
          ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, stores],
  );

  const readyToMap = items.length > 0 && stores.length > 0;

  return (
    <RecordManager
      records={mappings}
      columns={columns}
      fields={fields}
      schema={itemStoreSchema}
      toDefaults={(record) => ({
        item_id: record?.item_id ?? '',
        store_id: record?.store_id ?? '',
        opening_qty: record?.opening_qty ?? 0,
        opening_rate: record?.opening_rate ?? 0,
        reorder_level: record?.reorder_level ?? null,
        reorder_qty: record?.reorder_qty ?? null,
        batch_no: record?.batch_no ?? '',
        expiry_date: record?.expiry_date ?? '',
        is_active: record?.is_active ?? true,
      })}
      onCreate={createItemStore}
      onUpdate={updateItemStore}
      onDelete={deleteItemStore}
      describeRecord={(record) => `“${itemLabel.get(record.item_id) ?? 'item'} at ${storeLabel.get(record.store_id) ?? 'store'}”`}
      labels={{
        singular: 'mapping',
        plural: 'mappings',
        emptyTitle: readyToMap ? undefined : 'Add items and stores first',
        emptyDescription: readyToMap
          ? 'Map an item to a store to set its opening stock and store-specific reorder levels.'
          : 'Item–store mapping needs at least one item and one store to exist.',
      }}
      canEdit={canEdit && readyToMap}
    />
  );
}
