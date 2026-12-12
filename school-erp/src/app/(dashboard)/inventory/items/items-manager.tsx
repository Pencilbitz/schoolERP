'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import type { ColumnDef } from '@tanstack/react-table';
import { Loader2, Pencil, Plus, Trash2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { DataTable } from '@/components/shared/data-table';
import { FieldGroup, SelectField, SwitchField, TextField, type Option } from '@/components/shared/form-fields';
import { createItem, deleteItem, updateItem } from '@/features/inventory/actions';
import {
  ITEM_TYPES,
  ITEM_TYPE_LABELS,
  UOMS,
  itemSchema,
  type ItemInput,
} from '@/features/inventory/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult, toastResult } from '@/lib/forms';
import type { InventoryItemRow } from '@/types/database';

const ITEM_TYPE_OPTIONS: Option[] = ITEM_TYPES.map((value) => ({
  label: ITEM_TYPE_LABELS[value],
  value,
}));
const UOM_OPTIONS: Option[] = UOMS.map((value) => ({ label: value, value }));

interface CategoryOption {
  id: string;
  name: string;
}
interface SubCategoryOption {
  id: string;
  name: string;
  category_id: string;
}

export function ItemsManager({
  items,
  categories,
  subCategories,
  canEdit,
}: {
  items: InventoryItemRow[];
  categories: CategoryOption[];
  subCategories: SubCategoryOption[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [dialog, setDialog] = useState<{ open: boolean; record: InventoryItemRow | null }>({
    open: false,
    record: null,
  });

  const categoryName = new Map(categories.map((c) => [c.id, c.name]));
  const subCategoryName = new Map(subCategories.map((s) => [s.id, s.name]));

  const columns = useMemo<ColumnDef<InventoryItemRow, unknown>[]>(() => {
    const base: ColumnDef<InventoryItemRow, unknown>[] = [
      {
        accessorKey: 'code',
        header: 'Code',
        meta: 'Code',
        cell: ({ row }) => <span className="font-mono text-sm">{row.original.code}</span>,
      },
      {
        accessorKey: 'name',
        header: 'Item',
        meta: 'Item',
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate font-medium">{row.original.name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {[categoryName.get(row.original.category_id), subCategoryName.get(row.original.sub_category_id ?? '')]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
        ),
      },
      {
        accessorKey: 'uom',
        header: 'UOM',
        meta: 'UOM',
        cell: ({ row }) => <span className="text-sm text-muted-foreground">{row.original.uom}</span>,
      },
      {
        id: 'stock_levels',
        header: 'Reorder / Min / Max',
        meta: 'Reorder / Min / Max',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground tabular-nums">
            {row.original.reorder_level ?? '—'} / {row.original.min_stock ?? '—'} /{' '}
            {row.original.max_stock ?? '—'}
          </span>
        ),
      },
      {
        id: 'item_type',
        header: 'Type',
        meta: 'Type',
        cell: ({ row }) => <Badge variant="outline">{ITEM_TYPE_LABELS[row.original.item_type]}</Badge>,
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
    ];

    if (!canEdit) return base;

    return [
      ...base,
      {
        id: 'actions',
        header: '',
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => (
          <div className="flex justify-end gap-1">
            <Button
              size="icon"
              variant="ghost"
              className="size-8"
              onClick={() => setDialog({ open: true, record: row.original })}
              aria-label={`Edit ${row.original.name}`}
            >
              <Pencil className="size-3.5" aria-hidden />
            </Button>
            <ConfirmDialog
              trigger={
                <Button size="icon" variant="ghost" className="size-8 text-destructive" aria-label={`Delete ${row.original.name}`}>
                  <Trash2 className="size-3.5" aria-hidden />
                </Button>
              }
              title={`Delete “${row.original.name}”?`}
              description="This cannot be undone. Items already mapped to a store or referenced in a transaction cannot be removed."
              confirmLabel="Delete"
              destructive
              onConfirm={async () => {
                toastResult(await deleteItem(row.original.id), 'Item deleted.');
                router.refresh();
              }}
            />
          </div>
        ),
      },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canEdit, categories, subCategories]);

  const addButton = (
    <Button size="sm" onClick={() => setDialog({ open: true, record: null })}>
      <Plus className="size-4" aria-hidden />
      Add item
    </Button>
  );

  return (
    <>
      <DataTable
        columns={columns}
        data={items}
        getRowId={(row) => row.id}
        searchPlaceholder="Search items…"
        emptyTitle={categories.length === 0 ? 'Add a category first' : 'No items yet'}
        emptyDescription={
          categories.length === 0
            ? 'Items belong to a category — set up Categories before adding these.'
            : 'Every stockable, trackable thing the school buys or issues starts here.'
        }
        emptyAction={canEdit ? addButton : undefined}
        toolbar={canEdit ? () => addButton : undefined}
      />

      <ItemDialog
        open={dialog.open}
        record={dialog.record}
        categories={categories}
        subCategories={subCategories}
        onClose={() => setDialog({ open: false, record: null })}
      />
    </>
  );
}

function ItemDialog({
  open,
  record,
  categories,
  subCategories,
  onClose,
}: {
  open: boolean;
  record: InventoryItemRow | null;
  categories: CategoryOption[];
  subCategories: SubCategoryOption[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<ItemInput>({
    resolver: zodResolver(itemSchema),
    values: {
      code: record?.code ?? '',
      name: record?.name ?? '',
      category_id: record?.category_id ?? '',
      sub_category_id: record?.sub_category_id ?? '',
      uom: record?.uom ?? 'Pcs',
      secondary_uom: record?.secondary_uom ?? '',
      conversion_factor: record?.conversion_factor ?? null,
      hsn_sac: record?.hsn_sac ?? '',
      tax_percent: record?.tax_percent ?? 0,
      item_type: record?.item_type ?? 'general',
      reorder_level: record?.reorder_level ?? null,
      reorder_qty: record?.reorder_qty ?? null,
      min_stock: record?.min_stock ?? null,
      max_stock: record?.max_stock ?? null,
      purchase_rate: record?.purchase_rate ?? null,
      barcode: record?.barcode ?? '',
      is_perishable: record?.is_perishable ?? false,
      shelf_life_days: record?.shelf_life_days ?? null,
      is_active: record?.is_active ?? true,
    },
  });

  const categoryOptions: Option[] = categories.map((c) => ({ label: c.name, value: c.id }));
  const selectedCategoryId = form.watch('category_id');
  const isPerishable = form.watch('is_perishable');

  const subCategoryOptions = useMemo<Option[]>(
    () =>
      subCategories
        .filter((s) => s.category_id === selectedCategoryId)
        .map((s) => ({ label: s.name, value: s.id })),
    [subCategories, selectedCategoryId],
  );

  function onSubmit(values: ItemInput) {
    startTransition(async () => {
      const result = record ? await updateItem(record.id, values) : await createItem(values);
      if (handleActionResult(form, result, { successMessage: record ? 'Item updated.' : 'Item added.' })) {
        onClose();
        router.refresh();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{record ? 'Edit item' : 'Add item'}</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" noValidate>
            <FieldGroup title="Identity" columns={2}>
              <TextField control={form.control} name="code" label="Item code" placeholder="STA-NB-001" required />
              <TextField control={form.control} name="name" label="Item name" placeholder="A4 Notebook" required />
              <SelectField
                control={form.control}
                name="category_id"
                label="Category"
                options={categoryOptions}
                required
                onValueChange={() => form.setValue('sub_category_id', '')}
              />
              <SelectField
                control={form.control}
                name="sub_category_id"
                label="Sub-category"
                options={subCategoryOptions}
                allowClear
                clearLabel="None"
                disabled={!selectedCategoryId}
                description={!selectedCategoryId ? 'Pick a category first.' : undefined}
              />
            </FieldGroup>

            <FieldGroup title="Units & tax" columns={2}>
              <SelectField control={form.control} name="uom" label="Unit of measure" options={UOM_OPTIONS} required />
              <TextField control={form.control} name="secondary_uom" label="Secondary UOM" placeholder="Box" />
              <TextField
                control={form.control}
                name="conversion_factor"
                label="Conversion factor"
                type="number"
                min={0}
                step="0.01"
                description="The number of secondary units in each primary unit."
              />
              <TextField control={form.control} name="hsn_sac" label="HSN / SAC" placeholder="4820" />
              <TextField control={form.control} name="tax_percent" label="Tax %" type="number" min={0} step="0.01" />
              <SelectField control={form.control} name="item_type" label="Item type" options={ITEM_TYPE_OPTIONS} required />
            </FieldGroup>

            <FieldGroup title="Stock levels" columns={2} description="Leave blank where a level doesn't apply.">
              <TextField control={form.control} name="reorder_level" label="Reorder level" type="number" min={0} />
              <TextField control={form.control} name="reorder_qty" label="Reorder quantity" type="number" min={0} />
              <TextField control={form.control} name="min_stock" label="Minimum stock" type="number" min={0} />
              <TextField control={form.control} name="max_stock" label="Maximum stock" type="number" min={0} />
              <TextField control={form.control} name="purchase_rate" label="Purchase rate" type="number" min={0} step="0.01" />
              <TextField control={form.control} name="barcode" label="Barcode / QR" placeholder="Scan or type" />
            </FieldGroup>

            <FieldGroup title="Other" columns={2}>
              <SwitchField control={form.control} name="is_perishable" label="Perishable" description="Tracks batch and expiry at each store." />
              <TextField
                control={form.control}
                name="shelf_life_days"
                label="Shelf life (days)"
                type="number"
                min={1}
                disabled={!isPerishable}
              />
              <SwitchField control={form.control} name="is_active" label="Active" />
            </FieldGroup>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                {record ? 'Save changes' : 'Add item'}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

