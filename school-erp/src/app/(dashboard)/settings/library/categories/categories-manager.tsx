'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { useMemo } from 'react';

import { Badge } from '@/components/ui/badge';
import { RecordManager, type ManagedField } from '@/components/shared/record-manager';
import {
  archiveLibraryCategory,
  createLibraryCategory,
  restoreLibraryCategory,
  updateLibraryCategory,
} from '@/features/library/actions';
import { libraryCategorySchema, type LibraryCategoryInput } from '@/features/library/schema';
import type { LibraryCategoryRow } from '@/types/database';

const FIELDS: ManagedField<LibraryCategoryInput>[] = [
  { name: 'name', label: 'Category name', placeholder: 'Science', required: true },
  { name: 'code', label: 'Category code', placeholder: 'SCI', wide: false },
  { name: 'subcategory', label: 'Subcategory', placeholder: 'Physics, Chemistry, Literature' },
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

export function CategoriesManager({
  categories,
  canEdit,
}: {
  categories: LibraryCategoryRow[];
  canEdit: boolean;
}) {
  const columns = useMemo<ColumnDef<LibraryCategoryRow, unknown>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Category',
        meta: 'Category',
        cell: ({ row }) => <span className="font-medium">{row.original.name}</span>,
      },
      {
        accessorKey: 'code',
        header: 'Code',
        meta: 'Code',
        cell: ({ row }) => <span className="font-mono text-sm">{row.original.code ?? '—'}</span>,
      },
      {
        accessorKey: 'subcategory',
        header: 'Subcategory',
        meta: 'Subcategory',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">{row.original.subcategory ?? '—'}</span>
        ),
      },
      {
        accessorKey: 'description',
        header: 'Description',
        meta: 'Description',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="line-clamp-2 max-w-xs text-sm text-muted-foreground">
            {row.original.description ?? '—'}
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
      records={categories}
      columns={columns}
      fields={FIELDS}
      schema={libraryCategorySchema}
      toDefaults={(record) => ({
        name: record?.name ?? '',
        code: record?.code ?? '',
        subcategory: record?.subcategory ?? '',
        description: record?.description ?? '',
        status: record?.status ?? 'active',
      })}
      onCreate={createLibraryCategory}
      onUpdate={updateLibraryCategory}
      onArchive={archiveLibraryCategory}
      onRestore={restoreLibraryCategory}
      isArchived={(row) => row.archived_at !== null}
      describeRecord={(record) => `"${record.name}"`}
      labels={{
        singular: 'category',
        plural: 'categories',
        emptyDescription: 'Add the categories books are shelved and searched under.',
      }}
      canEdit={canEdit}
    />
  );
}
