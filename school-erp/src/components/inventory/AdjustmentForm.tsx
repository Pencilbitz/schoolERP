'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useForm, FormProvider } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Form } from '@/components/ui/form';
import { EmptyState } from '@/components/shared/states';
import { SelectField, TextAreaField, TextField, type Option } from '@/components/shared/form-fields';
import { adjustStock } from '@/features/inventory/actions';import {
  ADJUSTMENT_TYPES,
  adjustmentSchema,
  type AdjustmentInput,
} from '@/features/inventory/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import { Loader2 } from '@/components/icon-set';
import { AdjustmentItemSelector } from './AdjustmentItemSelector';

export interface ItemOption {
  id: string;
  code: string;
  name: string;
  uom: string;
  item_stores?: { store_id: string; is_active: boolean }[];
}

export interface StoreOption {
  id: string;
  code: string;
  name: string;
  allow_negative_stock: boolean;
}

export interface StockRow {
  item_id: string;
  store_id: string;
  quantity: number;
}

const TYPE_OPTIONS: Option[] = ADJUSTMENT_TYPES.map((value) => ({
  label: value,
  value,
}));

const emptyDefaults: AdjustmentInput = {
  store_id: '',
  adjustment_type: 'Stock Increase',
  reason: '',
  adjustment_date: new Date().toISOString().slice(0, 10),
  notes: '',
  reference_number: '',
  items: [],
};

export function AdjustmentForm({
  items,
  stores,
  stock,
}: {
  items: ItemOption[];
  stores: StoreOption[];
  stock: StockRow[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const storeOptions: Option[] = stores.map((store) => ({ label: `${store.name} (${store.code})`, value: store.id }));

  const form = useForm<AdjustmentInput>({
    resolver: zodResolver(adjustmentSchema),
    defaultValues: emptyDefaults,
  });

  const storeId = form.watch('store_id');
  const store = stores.find((s) => s.id === storeId);
  const watchedItems = form.watch('items');

  const totalAffected = watchedItems?.length || 0;
  const totalIncreased = watchedItems?.reduce((acc, curr) => (curr as {quantity: number}).quantity > 0 ? acc + Number((curr as {quantity: number}).quantity) : acc, 0) || 0;
  const totalDecreased = watchedItems?.reduce((acc, curr) => (curr as {quantity: number}).quantity < 0 ? acc + Number((curr as {quantity: number}).quantity) : acc, 0) || 0;
  const netChange = totalIncreased + totalDecreased; // totalDecreased is negative

  function submit(values: AdjustmentInput) {
    startTransition(async () => {
      const result = await adjustStock(values);
      const data = handleActionResult(form, result, { successMessage: 'Adjustment submitted successfully.' });
      if (data) {
        router.push('/inventory/adjustments');
      }
    });
  }

  if (stores.length === 0) {
    return (
      <EmptyState
        title="No stores available"
        description="Add a store first under Inventory → Store Master."
      />
    );
  }
  if (items.length === 0) {
    return (
      <EmptyState
        title="Add items first"
        description="Add at least one active item in the Item Master to adjust stock."
      />
    );
  }

  return (
    <FormProvider {...form}>
      <Form {...form}>
        <form className="grid gap-6 md:grid-cols-3" noValidate onSubmit={form.handleSubmit(submit)}>
          {/* Main Column */}
          <div className="flex flex-col gap-6 md:col-span-2">
            <Card>
              <CardHeader>
                <CardTitle>Adjustment Information</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-6">
                <div className="grid gap-4 md:grid-cols-2">
                  <SelectField control={form.control} name="store_id" label="Store" options={storeOptions} required />
                  <TextField control={form.control} name="adjustment_date" label="Adjustment Date" type="date" required />
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  <SelectField control={form.control} name="adjustment_type" label="Type" options={TYPE_OPTIONS} required />
                  <TextField control={form.control} name="reason" label="Reason" placeholder="Enter primary reason..." required />
                </div>

                <TextField control={form.control} name="reference_number" label="Reference Number" placeholder="Optional reference or document number..." />
                
                <TextAreaField control={form.control} name="notes" label="Notes" placeholder="Enter any extra details..." />
              </CardContent>
            </Card>

            <Card>
              <CardContent className="pt-6">
                <AdjustmentItemSelector items={items} stock={stock} storeId={storeId} allowNegativeStock={store?.allow_negative_stock || false} />
              </CardContent>
            </Card>
          </div>

          {/* Sidebar Column */}
          <div className="flex flex-col gap-6">
            <Card className="sticky top-6">
              <CardHeader>
                <CardTitle>Summary</CardTitle>
              </CardHeader>
              <CardContent>
                <dl className="flex flex-col gap-4 text-sm">
                  <div className="flex justify-between items-center">
                    <dt className="text-muted-foreground">Store</dt>
                    <dd className="font-medium text-right">{store?.name ?? '—'}</dd>
                  </div>
                  <div className="flex justify-between items-center">
                    <dt className="text-muted-foreground">Items affected</dt>
                    <dd className="font-medium text-right">{totalAffected}</dd>
                  </div>
                  <div className="flex justify-between items-center">
                    <dt className="text-muted-foreground">Increased</dt>
                    <dd className="font-medium text-green-600 text-right">+{totalIncreased} units</dd>
                  </div>
                  <div className="flex justify-between items-center">
                    <dt className="text-muted-foreground">Decreased</dt>
                    <dd className="font-medium text-red-600 text-right">{totalDecreased} units</dd>
                  </div>
                  <div className="h-px bg-border my-1" />
                  <div className="flex justify-between items-center text-base font-bold">
                    <dt>Net change</dt>
                    <dd className={netChange > 0 ? "text-green-600" : netChange < 0 ? "text-red-600" : ""}>
                      {netChange > 0 ? '+' : ''}{netChange} units
                    </dd>
                  </div>
                </dl>
                
                <Button type="submit" className="w-full mt-6" disabled={pending || !storeId}>
                  {pending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                  Submit Adjustment
                </Button>
                <Button type="button" variant="ghost" className="w-full mt-2" onClick={() => router.back()} disabled={pending}>
                  Cancel
                </Button>
              </CardContent>
            </Card>
          </div>
        </form>
      </Form>
    </FormProvider>
  );
}
