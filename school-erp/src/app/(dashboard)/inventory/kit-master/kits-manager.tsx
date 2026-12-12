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
import { deleteKit, saveKit } from '@/features/inventory/actions';
import {
  KIT_ASSEMBLY_TYPES,
  KIT_ASSEMBLY_TYPE_LABELS,
  kitSchema,
  type KitInput,
} from '@/features/inventory/schema';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';
import { handleActionResult, toastResult } from '@/lib/forms';
import type { InventoryKitItemRow, InventoryKitRow } from '@/types/database';

const ASSEMBLY_OPTIONS: Option[] = KIT_ASSEMBLY_TYPES.map((value) => ({
  label: KIT_ASSEMBLY_TYPE_LABELS[value],
  value,
}));

interface ItemOption {
  id: string;
  code: string;
  name: string;
  uom: string;
  purchase_rate: number | null;
}

export function KitsManager({
  kits,
  kitItems,
  items,
  canEdit,
}: {
  kits: InventoryKitRow[];
  kitItems: Pick<InventoryKitItemRow, 'kit_id' | 'item_id' | 'quantity'>[];
  items: ItemOption[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [dialog, setDialog] = useState<{ open: boolean; record: InventoryKitRow | null }>({
    open: false,
    record: null,
  });

  const itemById = new Map(items.map((i) => [i.id, i]));
  const linesByKit = useMemo(() => {
    const map = new Map<string, { item_id: string; quantity: number }[]>();
    for (const line of kitItems) {
      const list = map.get(line.kit_id) ?? [];
      list.push({ item_id: line.item_id, quantity: Number(line.quantity) });
      map.set(line.kit_id, list);
    }
    return map;
  }, [kitItems]);

  function kitCost(kitId: string): number {
    return (linesByKit.get(kitId) ?? []).reduce((sum, line) => {
      const rate = itemById.get(line.item_id)?.purchase_rate ?? 0;
      return sum + line.quantity * Number(rate ?? 0);
    }, 0);
  }

  const columns = useMemo<ColumnDef<InventoryKitRow, unknown>[]>(() => {
    const base: ColumnDef<InventoryKitRow, unknown>[] = [
      {
        accessorKey: 'code',
        header: 'Code',
        meta: 'Code',
        cell: ({ row }) => <span className="font-mono text-sm">{row.original.code}</span>,
      },
      {
        accessorKey: 'name',
        header: 'Kit',
        meta: 'Kit',
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate font-medium">{row.original.name}</p>
            {row.original.description && (
              <p className="truncate text-xs text-muted-foreground">{row.original.description}</p>
            )}
          </div>
        ),
      },
      {
        id: 'assembly_type',
        header: 'Assembly',
        meta: 'Assembly',
        cell: ({ row }) => <Badge variant="outline">{KIT_ASSEMBLY_TYPE_LABELS[row.original.assembly_type]}</Badge>,
      },
      {
        id: 'components',
        header: 'Components',
        meta: 'Components',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground tabular-nums">
            {(linesByKit.get(row.original.id) ?? []).length}
          </span>
        ),
      },
      {
        id: 'cost',
        header: 'Cost',
        meta: 'Cost',
        cell: ({ row }) => (
          <span className="font-medium tabular-nums">{formatCurrency(kitCost(row.original.id))}</span>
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
              description="This cannot be undone. Kits already issued or referenced elsewhere cannot be removed."
              confirmLabel="Delete"
              destructive
              onConfirm={async () => {
                toastResult(await deleteKit(row.original.id), 'Kit deleted.');
                router.refresh();
              }}
            />
          </div>
        ),
      },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canEdit, linesByKit, items]);

  const addButton = (
    <Button size="sm" onClick={() => setDialog({ open: true, record: null })}>
      <Plus className="size-4" aria-hidden />
      Add kit
    </Button>
  );

  return (
    <>
      <DataTable
        columns={columns}
        data={kits}
        getRowId={(row) => row.id}
        searchPlaceholder="Search kits…"
        emptyTitle={items.length === 0 ? 'Add items first' : 'No kits yet'}
        emptyDescription={
          items.length === 0
            ? 'Kits are built from items in the Item Master — add some there first.'
            : 'Bundle items that are always issued together, like an admission kit.'
        }
        emptyAction={canEdit ? addButton : undefined}
        toolbar={canEdit ? () => addButton : undefined}
      />

      <KitDialog
        open={dialog.open}
        record={dialog.record}
        lines={dialog.record ? (linesByKit.get(dialog.record.id) ?? []) : []}
        items={items}
        onClose={() => setDialog({ open: false, record: null })}
      />
    </>
  );
}

function KitDialog({
  open,
  record,
  lines,
  items,
  onClose,
}: {
  open: boolean;
  record: InventoryKitRow | null;
  lines: { item_id: string; quantity: number }[];
  items: ItemOption[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<KitInput>({
    resolver: zodResolver(kitSchema),
    values: {
      code: record?.code ?? '',
      name: record?.name ?? '',
      description: record?.description ?? '',
      assembly_type: record?.assembly_type ?? 'de_kit',
      is_active: record?.is_active ?? true,
      items: lines.length > 0 ? lines : [],
    },
  });

  const rows = useFieldArray({ control: form.control, name: 'items' });
  const itemById = new Map(items.map((i) => [i.id, i]));
  const itemOptions: Option[] = items.map((i) => ({ label: `${i.name} (${i.code})`, value: i.id }));

  const watchedLines = form.watch('items');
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

  function onSubmit(values: KitInput) {
    startTransition(async () => {
      const result = await saveKit(record?.id ?? null, values);
      if (handleActionResult(form, result, { successMessage: record ? 'Kit updated.' : 'Kit added.' })) {
        onClose();
        router.refresh();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{record ? 'Edit kit' : 'Add kit'}</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5" noValidate>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField control={form.control} name="code" label="Kit code" placeholder="ADM-KIT" required />
              <TextField control={form.control} name="name" label="Kit name" placeholder="New Admission Kit" required />
              <SelectField
                control={form.control}
                name="assembly_type"
                label="Assembly"
                options={ASSEMBLY_OPTIONS}
                required
                description="De-kit: components leave stock at issue. Pre-assembled: the kit itself is stocked as a unit."
              />
              <SwitchField control={form.control} name="is_active" label="Active" />
            </div>
            <TextAreaField control={form.control} name="description" label="Description" rows={2} />

            <div className="space-y-2 rounded-lg border border-border p-3">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold">Components</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => rows.append({ item_id: '', quantity: 1 })}
                  disabled={items.length === 0}
                >
                  <Plus className="size-3.5" aria-hidden />
                  Add component
                </Button>
              </div>

              {rows.fields.length === 0 ? (
                <EmptyState 
                  title={items.length === 0 ? "No items available" : "No components yet"} 
                  description={items.length === 0 ? "You must add items to the Item Master before you can bundle them." : "Add at least one item to this kit."} 
                  className="py-6" 
                />
              ) : (
                <div className="space-y-2">
                  {rows.fields.map((row, index) => {
                    const selectedId = form.watch(`items.${index}.item_id`);
                    const rate = itemById.get(selectedId)?.purchase_rate ?? 0;
                    const qty = Number(form.watch(`items.${index}.quantity`) ?? 0);
                    return (
                      <div key={row.id} className="flex items-start gap-2">
                        <div className="flex-1">
                          <SelectField
                            control={form.control}
                            name={`items.${index}.item_id`}
                            label="Item"
                            srOnlyLabel
                            options={itemOptions}
                            required
                          />
                        </div>
                        <div className="w-28">
                          <TextField
                            control={form.control}
                            name={`items.${index}.quantity`}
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
                          aria-label={`Remove component ${index + 1}`}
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
                  <span className="text-muted-foreground">Total cost:&nbsp;</span>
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
                {record ? 'Save changes' : 'Add kit'}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
