'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { useMemo } from 'react';

import { Badge } from '@/components/ui/badge';
import { RecordManager, type ManagedField } from '@/components/shared/record-manager';
import {
  archiveLibraryLocation,
  createLibraryLocation,
  restoreLibraryLocation,
  updateLibraryLocation,
} from '@/features/library/actions';
import {
  LIBRARY_LOCATION_TYPE_LABELS,
  LIBRARY_LOCATION_TYPES,
  libraryLocationSchema,
  type LibraryLocationInput,
} from '@/features/library/schema';
import type { LibraryLocationRow, LibraryRow } from '@/types/database';

function pathFor(location: LibraryLocationRow, byId: Map<string, LibraryLocationRow>): string {
  const parts: string[] = [location.name];
  let current = location;
  const seen = new Set([current.id]);
  while (current.parent_id) {
    const parent = byId.get(current.parent_id);
    if (!parent || seen.has(parent.id)) break;
    parts.unshift(parent.name);
    seen.add(parent.id);
    current = parent;
  }
  return parts.join(' → ');
}

export function LocationsManager({
  locations,
  libraries,
  canEdit,
}: {
  locations: LibraryLocationRow[];
  libraries: LibraryRow[];
  canEdit: boolean;
}) {
  const byId = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations]);
  const libraryById = useMemo(() => new Map(libraries.map((l) => [l.id, l])), [libraries]);

  const libraryOptions = useMemo(
    () => libraries.map((l) => ({ value: l.id, label: l.library_name })),
    [libraries],
  );

  const parentOptions = useMemo(
    () =>
      locations
        .filter((l) => l.archived_at === null)
        .map((l) => ({
          value: l.id,
          label: `${libraryById.get(l.library_id)?.library_name ?? 'Unknown library'} — ${
            LIBRARY_LOCATION_TYPE_LABELS[l.location_type]
          }: ${pathFor(l, byId)}`,
        })),
    [locations, byId, libraryById],
  );

  const fields = useMemo<ManagedField<LibraryLocationInput>[]>(
    () => [
      {
        name: 'library_id',
        label: 'Library',
        type: 'select',
        required: true,
        wide: true,
        options: libraryOptions,
      },
      {
        name: 'location_type',
        label: 'Type',
        type: 'select',
        required: true,
        wide: false,
        options: LIBRARY_LOCATION_TYPES.map((t) => ({ value: t, label: LIBRARY_LOCATION_TYPE_LABELS[t] })),
      },
      { name: 'name', label: 'Name', placeholder: 'Rack 1', required: true, wide: false },
      { name: 'code', label: 'Location code', placeholder: 'R01-S02', required: true, wide: false },
      {
        name: 'parent_id',
        label: 'Parent location',
        type: 'select',
        options: parentOptions,
        allowClear: true,
        clearLabel: 'No parent (top level)',
        description: 'Choose a parent location within the same library, because a location tree cannot cross libraries.',
        wide: true,
      },
      { name: 'capacity', label: 'Capacity', type: 'number', min: 0, wide: false },
      {
        name: 'status',
        label: 'Status',
        type: 'select',
        options: [
          { value: 'active', label: 'Active' },
          { value: 'inactive', label: 'Inactive' },
        ],
        wide: false,
      },
    ],
    [libraryOptions, parentOptions],
  );

  const columns = useMemo<ColumnDef<LibraryLocationRow, unknown>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Location',
        meta: 'Location',
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate font-medium">{pathFor(row.original, byId)}</p>
            <p className="text-xs text-muted-foreground">
              {libraryById.get(row.original.library_id)?.library_name ?? 'Unknown library'} ·{' '}
              {LIBRARY_LOCATION_TYPE_LABELS[row.original.location_type]}
            </p>
          </div>
        ),
      },
      {
        accessorKey: 'code',
        header: 'Code',
        meta: 'Code',
        cell: ({ row }) => <span className="font-mono text-sm">{row.original.code}</span>,
      },
      {
        accessorKey: 'capacity',
        header: 'Capacity',
        meta: 'Capacity',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">{row.original.capacity ?? '—'}</span>
        ),
      },
      {
        id: 'status',
        header: 'Status',
        meta: 'Status',
        enableSorting: false,
        cell: ({ row }) => (
          <Badge variant={row.original.status === 'inactive' ? 'outline' : 'default'}>
            {row.original.status === 'inactive' ? 'Inactive' : 'Active'}
          </Badge>
        ),
      },
    ],
    [byId, libraryById],
  );

  return (
    <RecordManager
      records={locations}
      columns={columns}
      fields={fields}
      schema={libraryLocationSchema}
      toDefaults={(record) => ({
        library_id: record?.library_id ?? libraries[0]?.id ?? '',
        location_type: record?.location_type ?? 'rack',
        name: record?.name ?? '',
        code: record?.code ?? '',
        parent_id: record?.parent_id ?? null,
        capacity: record?.capacity ?? null,
        status: record?.status ?? 'active',
      })}
      onCreate={createLibraryLocation}
      onUpdate={updateLibraryLocation}
      onArchive={archiveLibraryLocation}
      onRestore={restoreLibraryLocation}
      isArchived={(row) => row.archived_at !== null}
      describeRecord={(record) => `"${record.name}"`}
      labels={{
        singular: 'location',
        plural: 'locations',
        emptyDescription:
          libraries.length === 0
            ? 'Add a library first, under Settings → Library → Libraries.'
            : 'Build the tree top-down: Building, then Floor, Room, Rack, Shelf and Bin.',
      }}
      canEdit={canEdit && libraries.length > 0}
    />
  );
}
