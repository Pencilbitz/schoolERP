'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { useMemo } from 'react';

import { Badge } from '@/components/ui/badge';
import { RecordManager, type ManagedField } from '@/components/shared/record-manager';
import { createStore, deleteStore, updateStore } from '@/features/inventory/actions';
import { STORE_TYPES, STORE_TYPE_LABELS, storeSchema, type StoreInput } from '@/features/inventory/schema';
import type { InventoryStoreRow } from '@/types/database';

const TYPE_OPTIONS = STORE_TYPES.map((value) => ({ label: STORE_TYPE_LABELS[value], value }));

interface StaffOption {
  id: string;
  first_name: string;
  last_name: string | null;
}

export function StoresManager({
  stores,
  staff,
  canEdit,
}: {
  stores: InventoryStoreRow[];
  staff: StaffOption[];
  canEdit: boolean;
}) {
  const staffName = new Map(staff.map((s) => [s.id, [s.first_name, s.last_name].filter(Boolean).join(' ')]));
  const staffOptions = staff.map((s) => ({
    label: [s.first_name, s.last_name].filter(Boolean).join(' '),
    value: s.id,
  }));

  const fields = useMemo<ManagedField<StoreInput>[]>(
    () => [
      { name: 'code', label: 'Code', placeholder: 'MAIN', wide: false, required: true },
      { name: 'name', label: 'Store name', placeholder: 'Main Store', wide: false, required: true },
      { name: 'store_type', label: 'Store type', type: 'select', options: TYPE_OPTIONS, required: true },
      { name: 'location', label: 'Location / building', placeholder: 'Ground floor, Block A' },
      {
        name: 'incharge_staff_id',
        label: 'Store in-charge',
        type: 'select',
        options: staffOptions,
        allowClear: true,
        clearLabel: 'Unassigned',
      },
      {
        name: 'allow_negative_stock',
        label: 'Allow negative stock',
        type: 'switch',
        description: 'Issues can take this store below zero. Off is the safer default.',
      },
      { name: 'is_active', label: 'Active', type: 'switch' },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [staff],
  );

  const columns = useMemo<ColumnDef<InventoryStoreRow, unknown>[]>(
    () => [
      {
        accessorKey: 'code',
        header: 'Code',
        meta: 'Code',
        cell: ({ row }) => <span className="font-mono text-sm">{row.original.code}</span>,
      },
      {
        accessorKey: 'name',
        header: 'Store',
        meta: 'Store',
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate font-medium">{row.original.name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {row.original.location ?? 'No location recorded'}
            </p>
          </div>
        ),
      },
      {
        accessorKey: 'store_type',
        header: 'Type',
        meta: 'Type',
        cell: ({ row }) => <Badge variant="outline">{STORE_TYPE_LABELS[row.original.store_type]}</Badge>,
      },
      {
        id: 'incharge',
        header: 'In-charge',
        meta: 'In-charge',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">
            {staffName.get(row.original.incharge_staff_id ?? '') ?? '—'}
          </span>
        ),
      },
      {
        id: 'flags',
        header: 'Status',
        meta: 'Status',
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex flex-wrap gap-1">
            {row.original.allow_negative_stock && <Badge variant="outline">Negative OK</Badge>}
            {row.original.is_active ? (
              <Badge variant="secondary">Active</Badge>
            ) : (
              <Badge variant="outline">Inactive</Badge>
            )}
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [staff],
  );

  return (
    <RecordManager
      records={stores}
      columns={columns}
      fields={fields}
      schema={storeSchema}
      toDefaults={(record) => ({
        code: record?.code ?? '',
        name: record?.name ?? '',
        store_type: record?.store_type ?? 'central',
        location: record?.location ?? '',
        incharge_staff_id: record?.incharge_staff_id ?? '',
        allow_negative_stock: record?.allow_negative_stock ?? false,
        is_active: record?.is_active ?? true,
      })}
      onCreate={createStore}
      onUpdate={updateStore}
      onDelete={deleteStore}
      describeRecord={(record) => `“${record.name}”`}
      labels={{
        singular: 'store',
        plural: 'stores',
        emptyDescription: 'Add the stock-keeping locations this school runs — a central store is a good start.',
      }}
      canEdit={canEdit}
    />
  );
}
