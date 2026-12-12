'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { useMemo } from 'react';

import { Badge } from '@/components/ui/badge';
import { RecordManager, type ManagedField } from '@/components/shared/record-manager';
import { createCategory, deleteCategory, updateCategory } from '@/features/inventory/actions';
import {
  CATEGORY_TYPES,
  CATEGORY_TYPE_LABELS,
  categorySchema,
  type CategoryInput,
} from '@/features/inventory/schema';
import type { InventoryCategoryRow } from '@/types/database';

const TYPE_OPTIONS = CATEGORY_TYPES.map((value) => ({ label: CATEGORY_TYPE_LABELS[value], value }));

const FIELDS: ManagedField<CategoryInput>[] = [
  { name: 'code', label: 'Code', placeholder: 'STA', wide: false, required: true },
  { name: 'name', label: 'Category name', placeholder: 'Stationery', wide: false, required: true },
  { name: 'category_type', label: 'Type', type: 'select', options: TYPE_OPTIONS, required: true },
  { name: 'description', label: 'Description', type: 'textarea' },
  { name: 'is_active', label: 'Active', type: 'switch' },
];

export function CategoriesManager({
  categories,
  canEdit,
}: {
  categories: InventoryCategoryRow[];
  canEdit: boolean;
}) {
  const columns = useMemo<ColumnDef<InventoryCategoryRow, unknown>[]>(
    () => [
      {
        accessorKey: 'code',
        header: 'Code',
        meta: 'Code',
        cell: ({ row }) => <span className="font-mono text-sm">{row.original.code}</span>,
      },
      {
        accessorKey: 'name',
        header: 'Category',
        meta: 'Category',
        cell: ({ row }) => <span className="font-medium">{row.original.name}</span>,
      },
      {
        accessorKey: 'category_type',
        header: 'Type',
        meta: 'Type',
        cell: ({ row }) => (
          <Badge variant="outline">{CATEGORY_TYPE_LABELS[row.original.category_type]}</Badge>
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
    [],
  );

  return (
    <RecordManager
      records={categories}
      columns={columns}
      fields={FIELDS}
      schema={categorySchema}
      toDefaults={(record) => ({
        code: record?.code ?? '',
        name: record?.name ?? '',
        category_type: record?.category_type ?? 'consumable',
        description: record?.description ?? '',
        is_active: record?.is_active ?? true,
      })}
      onCreate={createCategory}
      onUpdate={updateCategory}
      onDelete={deleteCategory}
      describeRecord={(record) => `“${record.name}”`}
      labels={{
        singular: 'category',
        plural: 'categories',
        emptyDescription:
          'Group your items — Stationery, Sports, Lab Consumables, IT Assets and so on.',
      }}
      canEdit={canEdit}
    />
  );
}
