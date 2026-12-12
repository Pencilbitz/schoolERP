'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { useMemo } from 'react';

import { RecordManager, type ManagedField } from '@/components/shared/record-manager';
import { createAssetLocation, deleteAssetLocation, updateAssetLocation } from '@/features/inventory/actions';
import {
  assetLocationSchema,
  type AssetLocationInput,
} from '@/features/inventory/schema';
import type { AssetLocationRow } from '@/types/database';
import { formatDate } from '@/lib/format';

const FIELDS: ManagedField<AssetLocationInput>[] = [
  { name: 'name', label: 'Location Name', placeholder: 'Class 1', wide: false, required: true },
  { name: 'description', label: 'Location Details', type: 'textarea', placeholder: 'Block A, Floor 1, Room No. 101' },
  { name: 'status', label: 'Status', type: 'select', options: [
    { label: 'Active', value: 'active' },
    { label: 'Inactive', value: 'inactive' }
  ], required: true },
];

export function LocationsManager({
  locations,
  canEdit,
}: {
  locations: AssetLocationRow[];
  canEdit: boolean;
}) {
  const columns = useMemo<ColumnDef<AssetLocationRow, unknown>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Location Name',
        meta: 'Location Name',
        cell: ({ row }) => <span className="font-medium">{row.original.name}</span>,
      },
      {
        accessorKey: 'description',
        header: 'Location Details',
        meta: 'Location Details',
        cell: ({ row }) => <span className="text-muted-foreground">{row.original.description || '-'}</span>,
      },
      {
        accessorKey: 'created_at',
        header: 'Date Created',
        meta: 'Date Created',
        cell: ({ row }) => <span>{formatDate(row.original.created_at)}</span>,
      },
    ],
    [],
  );

  return (
    <RecordManager
      records={locations}
      columns={columns}
      fields={FIELDS}
      schema={assetLocationSchema}
      toDefaults={(record) => ({
        name: record?.name ?? '',
        description: record?.description ?? '',
        status: record?.status ?? 'active',
      })}
      onCreate={createAssetLocation}
      onUpdate={updateAssetLocation}
      onDelete={deleteAssetLocation}
      describeRecord={(record) => `“${record.name}”`}
      labels={{
        singular: 'location',
        plural: 'locations',
        emptyDescription:
          'Track where fixed assets sit — buildings, floors, and rooms.',
      }}
      canEdit={canEdit}
    />
  );
}
