'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import type { ColumnDef } from '@tanstack/react-table';
import { Loader2, Pencil, Plus, Trash2, X } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';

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
import { EmptyState } from '@/components/shared/states';
import {
  SelectField,
  SwitchField,
  TextAreaField,
  TextField,
  type Option,
} from '@/components/shared/form-fields';
import { deleteRecipe, saveRecipe } from '@/features/inventory/actions';
import { UOMS, recipeSchema, type RecipeInput } from '@/features/inventory/schema';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';
import { handleActionResult, toastResult } from '@/lib/forms';
import type { InventoryRecipeIngredientRow, InventoryRecipeRow } from '@/types/database';

const UOM_OPTIONS: Option[] = UOMS.map((value) => ({ label: value, value }));

interface ItemOption {
  id: string;
  code: string;
  name: string;
  uom: string;
  purchase_rate: number | null;
}
interface CategoryOption {
  id: string;
  name: string;
}

export function RecipesManager({
  recipes,
  ingredients,
  items,
  categories,
  canEdit,
}: {
  recipes: InventoryRecipeRow[];
  ingredients: Pick<InventoryRecipeIngredientRow, 'recipe_id' | 'item_id' | 'quantity'>[];
  items: ItemOption[];
  categories: CategoryOption[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [dialog, setDialog] = useState<{ open: boolean; record: InventoryRecipeRow | null }>({
    open: false,
    record: null,
  });

  const itemById = new Map(items.map((i) => [i.id, i]));
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));
  const linesByRecipe = useMemo(() => {
    const map = new Map<string, { item_id: string; quantity: number }[]>();
    for (const line of ingredients) {
      const list = map.get(line.recipe_id) ?? [];
      list.push({ item_id: line.item_id, quantity: Number(line.quantity) });
      map.set(line.recipe_id, list);
    }
    return map;
  }, [ingredients]);

  function recipeCost(recipeId: string): number {
    return (linesByRecipe.get(recipeId) ?? []).reduce((sum, line) => {
      const rate = itemById.get(line.item_id)?.purchase_rate ?? 0;
      return sum + line.quantity * Number(rate ?? 0);
    }, 0);
  }

  const columns = useMemo<ColumnDef<InventoryRecipeRow, unknown>[]>(() => {
    const base: ColumnDef<InventoryRecipeRow, unknown>[] = [
      {
        accessorKey: 'code',
        header: 'Code',
        meta: 'Code',
        cell: ({ row }) => <span className="font-mono text-sm">{row.original.code}</span>,
      },
      {
        accessorKey: 'name',
        header: 'Recipe',
        meta: 'Recipe',
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate font-medium">{row.original.name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {row.original.category_id ? (categoryName.get(row.original.category_id) ?? 'Unknown') : 'Uncategorised'}
            </p>
          </div>
        ),
      },
      {
        id: 'yield',
        header: 'Yield',
        meta: 'Yield',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground tabular-nums">
            {row.original.yield_qty} {row.original.yield_uom}
          </span>
        ),
      },
      {
        id: 'ingredients',
        header: 'Ingredients',
        meta: 'Ingredients',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground tabular-nums">
            {(linesByRecipe.get(row.original.id) ?? []).length}
          </span>
        ),
      },
      {
        id: 'cost',
        header: 'Cost / batch',
        meta: 'Cost / batch',
        cell: ({ row }) => (
          <span className="font-medium tabular-nums">{formatCurrency(recipeCost(row.original.id))}</span>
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
              description="This cannot be undone. Recipes already referenced in production cannot be removed."
              confirmLabel="Delete"
              destructive
              onConfirm={async () => {
                toastResult(await deleteRecipe(row.original.id), 'Recipe deleted.');
                router.refresh();
              }}
            />
          </div>
        ),
      },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canEdit, linesByRecipe, items, categories]);

  const addButton = (
    <Button size="sm" onClick={() => setDialog({ open: true, record: null })} disabled={items.length === 0}>
      <Plus className="size-4" aria-hidden />
      Add recipe
    </Button>
  );

  return (
    <>
      <DataTable
        columns={columns}
        data={recipes}
        getRowId={(row) => row.id}
        searchPlaceholder="Search recipes…"
        emptyTitle={items.length === 0 ? 'Add items first' : 'No recipes yet'}
        emptyDescription={
          items.length === 0
            ? 'Recipes are built from items in the Item Master — add some there first.'
            : 'Ingredient lists for kitchen, mess or lab production.'
        }
        emptyAction={canEdit ? addButton : undefined}
        toolbar={canEdit ? () => addButton : undefined}
      />

      <RecipeDialog
        open={dialog.open}
        record={dialog.record}
        lines={dialog.record ? (linesByRecipe.get(dialog.record.id) ?? []) : []}
        items={items}
        categories={categories}
        onClose={() => setDialog({ open: false, record: null })}
      />
    </>
  );
}

function RecipeDialog({
  open,
  record,
  lines,
  items,
  categories,
  onClose,
}: {
  open: boolean;
  record: InventoryRecipeRow | null;
  lines: { item_id: string; quantity: number }[];
  items: ItemOption[];
  categories: CategoryOption[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<RecipeInput>({
    resolver: zodResolver(recipeSchema),
    values: {
      code: record?.code ?? '',
      name: record?.name ?? '',
      category_id: record?.category_id ?? '',
      yield_qty: record?.yield_qty ?? 1,
      yield_uom: record?.yield_uom ?? 'Pcs',
      preparation_instructions: record?.preparation_instructions ?? '',
      is_active: record?.is_active ?? true,
      ingredients: lines.length > 0 ? lines : [],
    },
  });

  const rows = useFieldArray({ control: form.control, name: 'ingredients' });
  const itemById = new Map(items.map((i) => [i.id, i]));
  const itemOptions: Option[] = items.map((i) => ({ label: `${i.name} (${i.code})`, value: i.id }));
  const categoryOptions: Option[] = categories.map((c) => ({ label: c.name, value: c.id }));

  const watchedLines = form.watch('ingredients');
  const totalCost = useMemo(
    () =>
      (watchedLines ?? []).reduce((sum, line) => {
        const rate = itemById.get(line?.item_id ?? '')?.purchase_rate ?? 0;
        const qty = Number(line?.quantity ?? 0);
        return sum + qty * Number(rate ?? 0);
      }, 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [watchedLines, items],
  );

  function onSubmit(values: RecipeInput) {
    startTransition(async () => {
      const result = await saveRecipe(record?.id ?? null, values);
      if (handleActionResult(form, result, { successMessage: record ? 'Recipe updated.' : 'Recipe added.' })) {
        onClose();
        router.refresh();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{record ? 'Edit recipe' : 'Add recipe'}</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5" noValidate>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField control={form.control} name="code" label="Recipe code" placeholder="REC-001" required />
              <TextField control={form.control} name="name" label="Recipe name" placeholder="Vegetable Pulao" required />
              <SelectField
                control={form.control}
                name="category_id"
                label="Category"
                options={categoryOptions}
                allowClear
                clearLabel="Uncategorised"
              />
              <SwitchField control={form.control} name="is_active" label="Active" />
              <TextField control={form.control} name="yield_qty" label="Yield quantity" type="number" min={0} step="0.01" required />
              <SelectField control={form.control} name="yield_uom" label="Yield UOM" options={UOM_OPTIONS} required />
            </div>
            <TextAreaField
              control={form.control}
              name="preparation_instructions"
              label="Preparation instructions"
              rows={4}
              placeholder="Steps to prepare one batch…"
            />

            <div className="space-y-2 rounded-lg border border-border p-3">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold">Ingredients</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => rows.append({ item_id: '', quantity: 1 })}
                >
                  <Plus className="size-3.5" aria-hidden />
                  Add ingredient
                </Button>
              </div>

              {rows.fields.length === 0 ? (
                <EmptyState title="No ingredients yet" description="Add at least one ingredient to this recipe." className="py-6" />
              ) : (
                <div className="space-y-2">
                  {rows.fields.map((row, index) => {
                    const selectedId = form.watch(`ingredients.${index}.item_id`);
                    const rate = itemById.get(selectedId)?.purchase_rate ?? 0;
                    const qty = Number(form.watch(`ingredients.${index}.quantity`) ?? 0);
                    return (
                      <div key={row.id} className="flex items-start gap-2">
                        <div className="flex-1">
                          <SelectField
                            control={form.control}
                            name={`ingredients.${index}.item_id`}
                            label="Ingredient"
                            srOnlyLabel
                            options={itemOptions}
                            required
                          />
                        </div>
                        <div className="w-28">
                          <TextField
                            control={form.control}
                            name={`ingredients.${index}.quantity`}
                            label="Qty"
                            srOnlyLabel
                            type="number"
                            min={0}
                            step="0.01"
                            required
                          />
                        </div>
                        <div className="flex h-9 w-28 shrink-0 items-center justify-end text-sm tabular-nums text-muted-foreground">
                          {formatCurrency(qty * Number(rate ?? 0))}
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-9 shrink-0"
                          onClick={() => rows.remove(index)}
                          aria-label={`Remove ingredient ${index + 1}`}
                        >
                          <X className="size-4" aria-hidden />
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}

              {rows.fields.length > 0 && (
                <div className="flex justify-end border-t border-border pt-2 text-sm">
                  <span className="text-muted-foreground">Cost per batch:&nbsp;</span>
                  <span className="font-semibold tabular-nums">{formatCurrency(totalCost)}</span>
                </div>
              )}
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                {record ? 'Save changes' : 'Add recipe'}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
