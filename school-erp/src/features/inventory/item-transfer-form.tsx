'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowRight, Loader2, Plus, X } from '@/components/icons';
import { useRouter } from 'next/navigation';
import { useMemo } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Form } from '@/components/ui/form';
import { EmptyState } from '@/components/shared/states';
import { SelectField, TextAreaField, TextField, type Option } from '@/components/shared/form-fields';
import { createItemTransfer, updateItemTransferDraft } from '@/features/inventory/item-transfer-actions';
import {
  TRANSFER_PRIORITIES,
  TRANSFER_PRIORITY_LABELS,
  itemTransferSchema,
  type ItemTransferInput,
} from '@/features/inventory/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';

interface ItemOption {
  id: string;
  code: string;
  name: string;
  uom: string;
  is_perishable: boolean;
}
interface StoreOption {
  id: string;
  code: string;
  name: string;
  allow_negative_stock: boolean;
}
interface StockRow {
  item_id: string;
  store_id: string;
  quantity: number;
}

const PRIORITY_OPTIONS: Option[] = TRANSFER_PRIORITIES.map((value) => ({
  label: TRANSFER_PRIORITY_LABELS[value],
  value,
}));

const emptyDefaults: ItemTransferInput = {
  from_store_id: '',
  to_store_id: '',
  transfer_date: new Date().toISOString().slice(0, 10),
  priority: 'normal',
  notes: '',
  items: [],
};

export function ItemTransferForm({
  mode,
  transferId,
  initialValues,
  items,
  stores,
  stock,
}: {
  mode: 'create' | 'edit';
  transferId?: string;
  initialValues?: ItemTransferInput;
  items: ItemOption[];
  stores: StoreOption[];
  stock: StockRow[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const itemById = new Map(items.map((item) => [item.id, item]));
  const storeById = new Map(stores.map((store) => [store.id, store]));
  const itemOptions: Option[] = items.map((item) => ({ label: `${item.name} (${item.code})`, value: item.id }));
  const storeOptions: Option[] = stores.map((store) => ({ label: `${store.name} (${store.code})`, value: store.id }));
  const stockByKey = useMemo(
    () => new Map(stock.map((row) => [`${row.item_id}:${row.store_id}`, row.quantity])),
    [stock],
  );

  const form = useForm<ItemTransferInput>({
    resolver: zodResolver(itemTransferSchema),
    defaultValues: initialValues ?? emptyDefaults,
  });

  const rows = useFieldArray({ control: form.control, name: 'items' });

  const fromStoreId = form.watch('from_store_id');
  const toStoreId = form.watch('to_store_id');
  const watchedItems = form.watch('items');
  const fromStore = storeById.get(fromStoreId);
  const toStore = storeById.get(toStoreId);

  const lineIssues = useMemo(() => {
    return (watchedItems ?? []).map((line) => {
      if (!line?.item_id || !fromStoreId) return null;
      const available = stockByKey.get(`${line.item_id}:${fromStoreId}`) ?? 0;
      const qty = Number(line.quantity ?? 0);
      if (fromStore?.allow_negative_stock) return null;
      if (qty > available) {
        return `Only ${available} ${itemById.get(line.item_id)?.uom ?? 'units'} available at the source store.`;
      }
      return null;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watchedItems, fromStoreId, stockByKey, fromStore]);

  const hasStockIssue = lineIssues.some(Boolean);
  const totalQty = (watchedItems ?? []).reduce((sum, line) => sum + Number(line?.quantity ?? 0), 0);

  function optionsForRow(index: number): Option[] {
    const usedElsewhere = new Set(
      (watchedItems ?? [])
        .filter((_, i) => i !== index)
        .map((line) => `${line?.item_id ?? ''}:${line?.batch_number ?? ''}`),
    );
    return itemOptions.map((option) => ({
      ...option,
      disabled: usedElsewhere.has(`${option.value}:${watchedItems?.[index]?.batch_number ?? ''}`),
    }));
  }

  function submit(values: ItemTransferInput, doSubmit: boolean) {
    startTransition(async () => {
      const result =
        mode === 'create'
          ? await createItemTransfer(values, doSubmit)
          : await updateItemTransferDraft(transferId!, values, doSubmit);

      const successMessage = doSubmit
        ? mode === 'create'
          ? 'Item transfer created successfully.'
          : 'Item transfer submitted for approval.'
        : 'Draft saved.';
      const data = handleActionResult(form, result, { successMessage });
      if (data && 'id' in data) router.push(`/inventory/item-transfer/${data.id}`);
      else if (data !== undefined) router.push(`/inventory/item-transfer/${transferId}`);
    });
  }

  if (stores.length < 2) {
    return (
      <EmptyState
        title="Add at least two stores first"
        description="Item Transfer needs two active stores to move stock between. Add them under Inventory → Store Master."
      />
    );
  }
  if (items.length === 0) {
    return (
      <EmptyState
        title="Add items first"
        description="Item Transfer needs at least one active item in the Item Master."
      />
    );
  }

  return (
    <Form {...form}>
      <form className="grid gap-6 lg:grid-cols-3" noValidate>
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Source &amp; destination</CardTitle>
              <CardDescription>Stock leaves the source store and arrives at the destination once completed.</CardDescription>
            </CardHeader>
            <CardContent className="grid items-start gap-4 sm:grid-cols-[1fr_auto_1fr]">
              <SelectField control={form.control} name="from_store_id" label="Source store" options={storeOptions} required />
              <div className="hidden h-9 items-center justify-center sm:flex">
                <ArrowRight className="size-5 text-muted-foreground" aria-hidden />
              </div>
              <SelectField control={form.control} name="to_store_id" label="Destination store" options={storeOptions} required />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Transfer information</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <TextField control={form.control} name="transfer_date" label="Transfer date" type="date" required />
              <SelectField control={form.control} name="priority" label="Priority" options={PRIORITY_OPTIONS} />
              <TextAreaField control={form.control} name="notes" label="Notes" placeholder="Optional" className="sm:col-span-2" />
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <div>
                <CardTitle className="text-base">Items</CardTitle>
                <CardDescription>Add every item this transfer should move.</CardDescription>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => rows.append({ item_id: '', quantity: 1, unit: '', batch_number: '', expiry_date: '', notes: '' })}
                disabled={!fromStoreId}
              >
                <Plus className="size-3.5" aria-hidden />
                Add item
              </Button>
            </CardHeader>
            <CardContent>
              {!fromStoreId ? (
                <EmptyState title="Select a source store first" description="Available stock is looked up per source store." className="py-6" />
              ) : rows.fields.length === 0 ? (
                <EmptyState title="No items yet" description="Add at least one item to this transfer." className="py-6" />
              ) : (
                <div className="space-y-3">
                  {rows.fields.map((row, index) => {
                    const selectedId = form.watch(`items.${index}.item_id`);
                    const selectedItem = itemById.get(selectedId);
                    const available = selectedId ? (stockByKey.get(`${selectedId}:${fromStoreId}`) ?? 0) : null;
                    const issue = lineIssues[index];

                    return (
                      <div key={row.id} className="space-y-1.5 rounded-lg border border-border p-3">
                        <div className="flex items-start gap-2">
                          <div className="flex-1">
                            <SelectField
                              control={form.control}
                              name={`items.${index}.item_id`}
                              label="Item"
                              srOnlyLabel
                              options={optionsForRow(index)}
                              required
                              onValueChange={(value) => {
                                const item = value ? itemById.get(value) : undefined;
                                form.setValue(`items.${index}.unit`, item?.uom ?? '');
                              }}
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
                          {selectedItem?.is_perishable && (
                            <>
                              <div className="w-32">
                                <TextField
                                  control={form.control}
                                  name={`items.${index}.batch_number`}
                                  label="Batch/Lot"
                                  srOnlyLabel
                                  placeholder="Batch/Lot"
                                />
                              </div>
                              <div className="w-36">
                                <TextField
                                  control={form.control}
                                  name={`items.${index}.expiry_date`}
                                  label="Expiry"
                                  srOnlyLabel
                                  type="date"
                                />
                              </div>
                            </>
                          )}
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-9 shrink-0"
                            onClick={() => rows.remove(index)}
                            aria-label={`Remove item ${index + 1}`}
                          >
                            <X className="size-4" aria-hidden />
                          </Button>
                        </div>
                        {available !== null && (
                          <p className={issue ? 'text-xs font-medium text-destructive' : 'text-xs text-muted-foreground'}>
                            {issue ?? `${available} ${selectedItem?.uom ?? 'units'} available at the source store.`}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              {form.formState.errors.items?.root?.message && (
                <p className="pt-2 text-sm text-destructive">{form.formState.errors.items.root.message}</p>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="lg:sticky lg:top-4">
            <CardHeader>
              <CardTitle className="text-base">Transfer summary</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Source</span>
                <span className="font-medium">{fromStore?.name ?? '—'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Destination</span>
                <span className="font-medium">{toStore?.name ?? '—'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Items</span>
                <span className="font-medium tabular-nums">{rows.fields.length}</span>
              </div>
              <div className="flex justify-between border-t border-border pt-3">
                <span className="text-muted-foreground">Total quantity</span>
                <span className="font-semibold tabular-nums">{totalQty}</span>
              </div>

              {hasStockIssue && (
                <p className="rounded-md bg-destructive-subtle px-3 py-2 text-xs text-destructive">
                  Insufficient stock on one or more lines. Fix the highlighted quantities before submitting.
                </p>
              )}

              <div className="space-y-2 border-t border-border pt-3">
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  disabled={pending}
                  onClick={form.handleSubmit((values) => submit(values, false))}
                >
                  {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                  Save draft
                </Button>
                <Button
                  type="button"
                  className="w-full"
                  disabled={pending || hasStockIssue}
                  onClick={form.handleSubmit((values) => submit(values, true))}
                >
                  {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                  Submit transfer
                </Button>
                <Button type="button" variant="ghost" className="w-full" onClick={() => router.back()} disabled={pending}>
                  Cancel
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </form>
    </Form>
  );
}
