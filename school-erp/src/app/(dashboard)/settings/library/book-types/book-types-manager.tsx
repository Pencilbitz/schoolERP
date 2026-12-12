'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { useMemo } from 'react';

import { Badge } from '@/components/ui/badge';
import { RecordManager, type ManagedField } from '@/components/shared/record-manager';
import {
  archiveLibraryBookType,
  createLibraryBookType,
  restoreLibraryBookType,
  updateLibraryBookType,
} from '@/features/library/actions';
import { libraryBookTypeSchema, type LibraryBookTypeInput } from '@/features/library/schema';
import type { LibraryBookTypeRow } from '@/types/database';

const FIELDS: ManagedField<LibraryBookTypeInput>[] = [
  { name: 'name', label: 'Book type', placeholder: 'Reference Book', required: true, wide: true },
  { name: 'description', label: 'Description', type: 'textarea' },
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

export function BookTypesManager({
  types,
  canEdit,
}: {
  types: LibraryBookTypeRow[];
  canEdit: boolean;
}) {
  const columns = useMemo<ColumnDef<LibraryBookTypeRow, unknown>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Book type',
        meta: 'Book type',
        cell: ({ row }) => <span className="font-medium">{row.original.name}</span>,
      },
      {
        accessorKey: 'description',
        header: 'Description',
        meta: 'Description',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">{row.original.description ?? '—'}</span>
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
      records={types}
      columns={columns}
      fields={FIELDS}
      schema={libraryBookTypeSchema}
      toDefaults={(record) => ({
        name: record?.name ?? '',
        description: record?.description ?? '',
        status: record?.status ?? 'active',
      })}
      onCreate={createLibraryBookType}
      onUpdate={updateLibraryBookType}
      onArchive={archiveLibraryBookType}
      onRestore={restoreLibraryBookType}
      isArchived={(row) => row.archived_at !== null}
      describeRecord={(record) => `"${record.name}"`}
      labels={{
        singular: 'book type',
        plural: 'book types',
        emptyDescription: 'Add the types a book can be catalogued as — Textbook, Story Book, Magazine…',
      }}
      canEdit={canEdit}
    />
  );
}
