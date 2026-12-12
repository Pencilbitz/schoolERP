'use client';

import { useFieldArray, useFormContext } from 'react-hook-form';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Trash2, Plus } from '@/components/icon-set';
import { SelectField, TextField, type Option } from '@/components/shared/form-fields';
import type { AdjustmentInput } from '@/features/inventory/schema';
import type { ItemOption, StockRow } from './AdjustmentForm';

export function AdjustmentItemSelector({
  items,
  stock,
  storeId,
  allowNegativeStock,
}: {
  items: ItemOption[];
  stock: StockRow[];
  storeId: string;
  allowNegativeStock: boolean;
}) {
  const form = useFormContext<AdjustmentInput>();
  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name: 'items',
  });

  const watchedItems = form.watch('items');
  const itemById = new Map(items.map((item) => [item.id, item]));

  // Only show items that are mapped to the selected store and the mapping is active
  const availableItems = items.filter(item => 
    item.item_stores && item.item_stores.some(mapping => mapping.store_id === storeId && mapping.is_active)
  );

  const itemOptions: Option[] = availableItems.map((item) => ({ label: `${item.name} (${item.code})`, value: item.id }));

  const stockByKey = new Map(stock.map((row) => [`${row.item_id}:${row.store_id}`, row.quantity]));

  function optionsForRow(index: number): Option[] {
    const usedElsewhere = new Set(
      (watchedItems ?? [])
        .filter((_, i) => i !== index)
        .map((line) => line?.item_id ?? ''),
    );
    return itemOptions.map((option) => ({
      ...option,
      disabled: usedElsewhere.has(option.value),
    }));
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-semibold">Adjustment Items</h3>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => append({ item_id: '', quantity: 1, reason: '' })}
          disabled={!storeId}
        >
          <Plus className="w-4 h-4 mr-2" />
          Add Item
        </Button>
      </div>

      {!storeId ? (
        <div className="text-center p-6 border rounded-md text-muted-foreground bg-muted/20">
          Select a store first to adjust its stock.
        </div>
      ) : (
        <div className="border rounded-md">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Item</TableHead>
                <TableHead className="text-right w-[100px]">Current</TableHead>
                <TableHead className="w-[120px]">Change (+/-)</TableHead>
                <TableHead className="text-right w-[100px]">New</TableHead>
                <TableHead>Item Reason</TableHead>
                <TableHead className="w-[50px]"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {fields.map((field, index) => {
                const selectedId = watchedItems?.[index]?.item_id;
                const qty = Number(watchedItems?.[index]?.quantity || 0);
                const currentStock = selectedId ? (stockByKey.get(`${selectedId}:${storeId}`) ?? 0) : 0;
                const newStock = currentStock + qty;
                const isNegativeInvalid = !allowNegativeStock && newStock < 0;

                return (
                  <TableRow key={field.id}>
                    <TableCell className="align-top">
                      <SelectField
                        control={form.control}
                        name={`items.${index}.item_id`}
                        label="Item"
                        srOnlyLabel
                        options={optionsForRow(index)}
                        required
                      />
                    </TableCell>
                    <TableCell className="text-right align-top pt-5 text-muted-foreground">
                      {selectedId ? currentStock : '-'}
                    </TableCell>
                    <TableCell className="align-top">
                      <div className="flex flex-col">
                        <TextField
                          control={form.control}
                          name={`items.${index}.quantity`}
                          label="Qty"
                          srOnlyLabel
                          type="number"
                          step="0.01"
                          required
                        />
                        {isNegativeInvalid && (
                          <span className="text-xs text-destructive mt-1">Stock cannot be negative</span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-right align-top pt-5 font-medium">
                      {selectedId ? newStock : '-'}
                    </TableCell>
                    <TableCell className="align-top">
                      <TextField
                        control={form.control}
                        name={`items.${index}.reason`}
                        label="Reason"
                        srOnlyLabel
                        placeholder="Optional reason..."
                      />
                    </TableCell>
                    <TableCell className="align-top pt-3">
                      <Button type="button" variant="ghost" size="icon" className="text-destructive" onClick={() => remove(index)}>
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
              {fields.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="h-24 text-center text-muted-foreground">
                    No items added yet. Click Add Item to begin.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      )}
      {form.formState.errors.items?.root?.message && (
        <p className="text-sm text-destructive">{form.formState.errors.items.root.message}</p>
      )}
    </div>
  );
}
