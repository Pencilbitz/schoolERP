'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { useMemo } from 'react';

import { Badge } from '@/components/ui/badge';
import { RecordManager, type ManagedField } from '@/components/shared/record-manager';
import {
  archiveLibraryPublisher,
  createLibraryPublisher,
  restoreLibraryPublisher,
  updateLibraryPublisher,
} from '@/features/library/actions';
import { libraryPublisherSchema, type LibraryPublisherInput } from '@/features/library/schema';
import type { LibraryPublisherRow } from '@/types/database';

const FIELDS: ManagedField<LibraryPublisherInput>[] = [
  { name: 'name', label: 'Publisher name', required: true, wide: true },
  { name: 'city', label: 'City', wide: false },
  { name: 'state', label: 'State', wide: false },
  { name: 'country', label: 'Country', wide: false },
  { name: 'contact_number', label: 'Contact number', type: 'tel', wide: false },
  { name: 'email', label: 'Email', type: 'email', wide: false },
  { name: 'website', label: 'Website', wide: false },
  { name: 'address', label: 'Address', type: 'textarea', wide: true },
  {
    name: 'status',
    label: 'Status',
    type: 'select',
    options: [
      { value: 'active', label: 'Active' },
      { value: 'inactive', label: 'Inactive' },
    ],
  },
];

export function PublishersManager({
  publishers,
  canEdit,
}: {
  publishers: LibraryPublisherRow[];
  canEdit: boolean;
}) {
  const columns = useMemo<ColumnDef<LibraryPublisherRow, unknown>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Publisher',
        meta: 'Publisher',
        cell: ({ row }) => <span className="font-medium">{row.original.name}</span>,
      },
      {
        id: 'location',
        header: 'City / State / Country',
        meta: 'City / State / Country',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">
            {[row.original.city, row.original.state, row.original.country].filter(Boolean).join(', ') || '—'}
          </span>
        ),
      },
      {
        accessorKey: 'contact_number',
        header: 'Contact',
        meta: 'Contact',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">{row.original.contact_number ?? '—'}</span>
        ),
      },
      {
        accessorKey: 'email',
        header: 'Email',
        meta: 'Email',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">{row.original.email ?? '—'}</span>
        ),
      },
      {
        accessorKey: 'website',
        header: 'Website',
        meta: 'Website',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">{row.original.website ?? '—'}</span>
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
    [],
  );

  return (
    <RecordManager
      records={publishers}
      columns={columns}
      fields={FIELDS}
      schema={libraryPublisherSchema}
      toDefaults={(record) => ({
        name: record?.name ?? '',
        address: record?.address ?? '',
        city: record?.city ?? '',
        state: record?.state ?? '',
        country: record?.country ?? '',
        website: record?.website ?? '',
        email: record?.email ?? '',
        contact_number: record?.contact_number ?? '',
        status: record?.status ?? 'active',
      })}
      onCreate={createLibraryPublisher}
      onUpdate={updateLibraryPublisher}
      onArchive={archiveLibraryPublisher}
      onRestore={restoreLibraryPublisher}
      isArchived={(row) => row.archived_at !== null}
      describeRecord={(record) => `"${record.name}"`}
      labels={{
        singular: 'publisher',
        plural: 'publishers',
        emptyDescription: 'Add the publishers whose books this library holds.',
      }}
      canEdit={canEdit}
    />
  );
}
