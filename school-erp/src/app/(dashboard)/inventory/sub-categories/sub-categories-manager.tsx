'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { useMemo } from 'react';

import { Badge } from '@/components/ui/badge';
import { RecordManager, type ManagedField } from '@/components/shared/record-manager';
import { createSubCategory, deleteSubCategory, updateSubCategory } from '@/features/inventory/actions';
import { subCategorySchema, type SubCategoryInput } from '@/features/inventory/schema';
import type { InventorySubCategoryRow } from '@/types/database';

export function SubCategoriesManager({
  subCategories,
  categories,
  canEdit,
}: {
  subCategories: InventorySubCategoryRow[];
  categories: { id: string; name: string }[];
  canEdit: boolean;
}) {
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));
  const categoryOptions = categories.map((c) => ({ label: c.name, value: c.id }));

  const fields = useMemo<ManagedField<SubCategoryInput>[]>(
    () => [
      { name: 'category_id', label: 'Category', type: 'select', options: categoryOptions, required: true },
      { name: 'code', label: 'Code', placeholder: 'STA-NB', wide: false, required: true },
      { name: 'name', label: 'Sub-category name', placeholder: 'Notebooks', wide: false, required: true },
      { name: 'default_reorder_level', label: 'Default reorder level', type: 'number', min: 0, wide: false },
      { name: 'default_reorder_qty', label: 'Default reorder quantity', type: 'number', min: 0, wide: false },
      { name: 'is_active', label: 'Active', type: 'switch' },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [categories],
  );

  const columns = useMemo<ColumnDef<InventorySubCategoryRow, unknown>[]>(
    () => [
      {
        accessorKey: 'code',
        header: 'Code',
        meta: 'Code',
        cell: ({ row }) => <span className="font-mono text-sm">{row.original.code}</span>,
      },
      {
        accessorKey: 'name',
        header: 'Sub-category',
        meta: 'Sub-category',
        cell: ({ row }) => <span className="font-medium">{row.original.name}</span>,
      },
      {
        id: 'category',
        header: 'Category',
        meta: 'Category',
        accessorFn: (row) => categoryName.get(row.category_id) ?? '',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">
            {categoryName.get(row.original.category_id) ?? 'Unknown'}
          </span>
        ),
      },
      {
        id: 'reorder',
        header: 'Reorder',
        meta: 'Reorder',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground tabular-nums">
            {row.original.default_reorder_level ?? '—'} / {row.original.default_reorder_qty ?? '—'}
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
    [categories],
  );

  return (
    <RecordManager
      records={subCategories}
      columns={columns}
      fields={fields}
      schema={subCategorySchema}
      toDefaults={(record) => ({
        category_id: record?.category_id ?? '',
        code: record?.code ?? '',
        name: record?.name ?? '',
        default_reorder_level: record?.default_reorder_level ?? null,
        default_reorder_qty: record?.default_reorder_qty ?? null,
        is_active: record?.is_active ?? true,
      })}
      onCreate={createSubCategory}
      onUpdate={updateSubCategory}
      onDelete={deleteSubCategory}
      describeRecord={(record) => `“${record.name}”`}
      labels={{
        singular: 'sub-category',
        plural: 'sub-categories',
        emptyTitle: categories.length === 0 ? 'Add a category first' : undefined,
        emptyDescription:
          categories.length === 0
            ? 'Sub-categories belong to a category — set up Categories before adding these.'
            : 'Split a category further — Notebooks and Writing Instruments under Stationery, for example.',
      }}
      canEdit={canEdit && categories.length > 0}
    />
  );
}
