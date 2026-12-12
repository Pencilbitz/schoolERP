'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { useMemo } from 'react';

import { Badge } from '@/components/ui/badge';
import { RecordManager, type ManagedField } from '@/components/shared/record-manager';
import {
  archiveLibraryAuthor,
  createLibraryAuthor,
  restoreLibraryAuthor,
  updateLibraryAuthor,
} from '@/features/library/actions';
import { libraryAuthorSchema, type LibraryAuthorInput } from '@/features/library/schema';
import type { LibraryAuthorRow } from '@/types/database';

const FIELDS: ManagedField<LibraryAuthorInput>[] = [
  { name: 'name', label: 'Author name', required: true, wide: false },
  { name: 'nationality', label: 'Nationality', wide: false },
  { name: 'biography', label: 'Biography', type: 'textarea', wide: true },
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

export function AuthorsManager({
  authors,
  canEdit,
}: {
  authors: LibraryAuthorRow[];
  canEdit: boolean;
}) {
  const columns = useMemo<ColumnDef<LibraryAuthorRow, unknown>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Author',
        meta: 'Author',
        cell: ({ row }) => <span className="font-medium">{row.original.name}</span>,
      },
      {
        accessorKey: 'nationality',
        header: 'Nationality',
        meta: 'Nationality',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">{row.original.nationality ?? '—'}</span>
        ),
      },
      {
        accessorKey: 'biography',
        header: 'Biography',
        meta: 'Biography',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="line-clamp-2 max-w-sm text-sm text-muted-foreground">
            {row.original.biography ?? '—'}
          </span>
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
      records={authors}
      columns={columns}
      fields={FIELDS}
      schema={libraryAuthorSchema}
      toDefaults={(record) => ({
        name: record?.name ?? '',
        nationality: record?.nationality ?? '',
        biography: record?.biography ?? '',
        status: record?.status ?? 'active',
      })}
      onCreate={createLibraryAuthor}
      onUpdate={updateLibraryAuthor}
      onArchive={archiveLibraryAuthor}
      onRestore={restoreLibraryAuthor}
      isArchived={(row) => row.archived_at !== null}
      describeRecord={(record) => `"${record.name}"`}
      labels={{
        singular: 'author',
        plural: 'authors',
        emptyDescription: 'Add authors so a book can credit one or more of them.',
      }}
      canEdit={canEdit}
    />
  );
}
