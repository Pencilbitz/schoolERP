'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { useMemo } from 'react';

import { Badge } from '@/components/ui/badge';
import { RecordManager, type ManagedField } from '@/components/shared/record-manager';
import {
  archiveLibraryLanguage,
  createLibraryLanguage,
  restoreLibraryLanguage,
  updateLibraryLanguage,
} from '@/features/library/actions';
import { libraryLanguageSchema, type LibraryLanguageInput } from '@/features/library/schema';
import type { LibraryLanguageRow } from '@/types/database';

const FIELDS: ManagedField<LibraryLanguageInput>[] = [
  { name: 'name', label: 'Language', placeholder: 'English', required: true, wide: true },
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

export function LanguagesManager({
  languages,
  canEdit,
}: {
  languages: LibraryLanguageRow[];
  canEdit: boolean;
}) {
  const columns = useMemo<ColumnDef<LibraryLanguageRow, unknown>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Language',
        meta: 'Language',
        cell: ({ row }) => <span className="font-medium">{row.original.name}</span>,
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
      records={languages}
      columns={columns}
      fields={FIELDS}
      schema={libraryLanguageSchema}
      toDefaults={(record) => ({
        name: record?.name ?? '',
        status: record?.status ?? 'active',
      })}
      onCreate={createLibraryLanguage}
      onUpdate={updateLibraryLanguage}
      onArchive={archiveLibraryLanguage}
      onRestore={restoreLibraryLanguage}
      isArchived={(row) => row.archived_at !== null}
      describeRecord={(record) => `"${record.name}"`}
      labels={{
        singular: 'language',
        plural: 'languages',
        emptyDescription: 'Add the languages a book can be catalogued in.',
      }}
      canEdit={canEdit}
    />
  );
}
