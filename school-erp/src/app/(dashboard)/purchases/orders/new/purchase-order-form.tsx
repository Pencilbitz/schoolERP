'use client';

import { useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { useForm, useFieldArray } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Plus, Trash2, Building2, Package2, ReceiptText, Truck } from '@/components/icon-set';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { PurchaseOrderSchema, type PurchaseOrderFormValues } from '@/features/purchases/schema';
import { createPurchaseOrder } from '@/features/purchases/actions';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';

interface PurchaseOrderFormProps {
  suppliers: { id: string; name: string; contact_person: string | null; phone: string | null; email: string | null; address: string | null }[];
  stores: { id: string; name: string }[];
  items: { id: string; name: string; code: string; purchase_rate: number | null }[];
}

export default function PurchaseOrderForm({ suppliers, stores, items }: PurchaseOrderFormProps) {
  const router = useRouter();
  const [isSubmitting, startSubmit] = useTransition();

  const form = useForm<PurchaseOrderFormValues>({
    resolver: zodResolver(PurchaseOrderSchema),
    defaultValues: {
      supplier_id: '',
      store_id: '',
      expected_delivery_date: '',
      currency: 'INR',
      payment_terms: '',
      reference_number: '',
      notes: '',
      items: [],
    },
  });

  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name: 'items',
  });

  const selectedSupplierId = form.watch('supplier_id');
  const selectedSupplier = useMemo(() => suppliers.find(s => s.id === selectedSupplierId), [suppliers, selectedSupplierId]);

  const watchItems = form.watch('items');

  /**
   * A preview only. `inventory_create_purchase_order` computes the figures it
   * stores from the lines it is handed, so nothing here is submitted — this
   * mirrors the function's arithmetic (discount comes off before tax) purely so
   * the person filling the form sees what they are about to raise.
   */
  const totals = useMemo(() => {
    let subtotal = 0;
    let discount = 0;
    let tax = 0;

    const lines = (watchItems ?? []).map((item) => {
      const quantity = Number(item?.ordered_quantity) || 0;
      const price = Number(item?.unit_price) || 0;
      const lineDiscount = Number(item?.discount_amount) || 0;
      const taxRate = Number(item?.tax_rate) || 0;

      const preTax = quantity * price - lineDiscount;
      const taxAmount = (preTax * taxRate) / 100;

      subtotal += quantity * price;
      discount += lineDiscount;
      tax += taxAmount;

      return preTax + taxAmount;
    });

    return { subtotal, discount, tax, total: subtotal - discount + tax, lines };
  }, [watchItems]);

  const onSubmit = (data: PurchaseOrderFormValues) => {
    startSubmit(async () => {
      const result = await createPurchaseOrder(data);
      const created = handleActionResult(form, result, {
        successMessage: 'Purchase order created successfully.',
      });
      if (created) router.push(`/purchases/orders/${created.id}`);
    });
  };

  const handleAddItem = () => {
    append({
      item_id: '',
      ordered_quantity: 1,
      unit_price: 0,
      discount_amount: 0,
      tax_rate: 0,
    });
  };

  const handleItemSelect = (index: number, itemId: string) => {
    const item = items.find(i => i.id === itemId);
    if (item) {
      form.setValue(`items.${index}.unit_price`, Number(item.purchase_rate) || 0);
    }
  };

  return (
    <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6 pb-24">
      {/* Header Actions */}
      <div className="flex items-center justify-between mb-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-800">New Purchase Order</h2>
          <p className="text-sm text-slate-500">Fill in the details below to generate a new purchase order.</p>
        </div>
        <div className="flex items-center gap-3">
          <Button type="button" variant="outline" onClick={() => router.back()}>Cancel</Button>
          <Button type="submit" className="bg-indigo-600 hover:bg-indigo-700 text-white" disabled={isSubmitting}>
            {isSubmitting ? 'Saving...' : 'Save Purchase Order'}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          {/* Supplier Selection */}
          <Card className="shadow-sm border-slate-200">
            <CardHeader className="bg-slate-50/50 border-b border-slate-100 pb-4">
              <div className="flex items-center gap-2">
                <Building2 className="h-5 w-5 text-indigo-500" />
                <CardTitle className="text-base">Supplier Details</CardTitle>
              </div>
            </CardHeader>
            <CardContent className="pt-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2">
                  <Label>Supplier <span className="text-red-500">*</span></Label>
                  <Select onValueChange={(v) => form.setValue('supplier_id', v)} value={form.watch('supplier_id')}>
                    <SelectTrigger className={form.formState.errors.supplier_id ? 'border-red-500' : ''}>
                      <SelectValue placeholder="Select Supplier" />
                    </SelectTrigger>
                    <SelectContent>
                      {suppliers.map(s => (
                        <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {form.formState.errors.supplier_id && <p className="text-xs text-red-500">{form.formState.errors.supplier_id.message}</p>}
                </div>
                
                <div className="space-y-2">
                  <Label>Delivery Store <span className="text-red-500">*</span></Label>
                  <Select onValueChange={(v) => form.setValue('store_id', v)} value={form.watch('store_id')}>
                    <SelectTrigger className={form.formState.errors.store_id ? 'border-red-500' : ''}>
                      <SelectValue placeholder="Select Store" />
                    </SelectTrigger>
                    <SelectContent>
                      {stores.map(s => (
                        <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {form.formState.errors.store_id && <p className="text-xs text-red-500">{form.formState.errors.store_id.message}</p>}
                </div>
              </div>

              {selectedSupplier && (
                <div className="mt-6 p-4 bg-slate-50 rounded-lg border border-slate-100 text-sm">
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <p className="text-slate-500 mb-1">Contact Person</p>
                      <p className="font-medium text-slate-800">{selectedSupplier.contact_person || '-'}</p>
                    </div>
                    <div>
                      <p className="text-slate-500 mb-1">Contact Details</p>
                      <p className="font-medium text-slate-800">{selectedSupplier.phone || '-'} • {selectedSupplier.email || '-'}</p>
                    </div>
                    <div className="col-span-2">
                      <p className="text-slate-500 mb-1">Address</p>
                      <p className="font-medium text-slate-800">{selectedSupplier.address || '-'}</p>
                    </div>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Line Items */}
          <Card className="shadow-sm border-slate-200">
            <CardHeader className="bg-slate-50/50 border-b border-slate-100 pb-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Package2 className="h-5 w-5 text-indigo-500" />
                  <CardTitle className="text-base">Products & Services</CardTitle>
                </div>
                <Button type="button" size="sm" variant="outline" onClick={handleAddItem} className="h-8 gap-1.5">
                  <Plus className="h-3.5 w-3.5" />
                  Add Item
                </Button>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              {fields.length === 0 ? (
                <div className="p-8 text-center text-slate-500 border-b border-slate-100">
                  <Package2 className="h-8 w-8 mx-auto text-slate-300 mb-3" />
                  <p>No items added to this purchase order yet.</p>
                  <Button type="button" variant="link" onClick={handleAddItem} className="mt-2 text-indigo-600">
                    + Add your first item
                  </Button>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50/50 border-b border-slate-200 text-slate-500 text-left">
                      <tr>
                        <th className="font-medium py-3 px-4 min-w-[200px]">Product / Item</th>
                        <th className="font-medium py-3 px-4 w-28">Quantity</th>
                        <th className="font-medium py-3 px-4 w-32">Unit Price</th>
                        <th className="font-medium py-3 px-4 w-28">Discount</th>
                        <th className="font-medium py-3 px-4 w-28">Tax (%)</th>
                        <th className="font-medium py-3 px-4 w-32 text-right">Total</th>
                        <th className="font-medium py-3 px-4 w-12 text-center"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {fields.map((field, index) => (
                        <tr key={field.id} className="hover:bg-slate-50/30">
                          <td className="p-3">
                            <Select onValueChange={(v) => {
                              form.setValue(`items.${index}.item_id`, v);
                              handleItemSelect(index, v);
                            }} value={form.watch(`items.${index}.item_id`)}>
                              <SelectTrigger className="h-9 border-slate-200 shadow-sm">
                                <SelectValue placeholder="Select Item" />
                              </SelectTrigger>
                              <SelectContent>
                                {items.map(i => (
                                  <SelectItem key={i.id} value={i.id}>{i.name} ({i.code})</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            {form.formState.errors.items?.[index]?.item_id && <p className="text-[10px] text-red-500 mt-1">{form.formState.errors.items[index].item_id?.message}</p>}
                          </td>
                          <td className="p-3">
                            <Input type="number" min="0.01" step="0.01" className="h-9 border-slate-200 text-right" {...form.register(`items.${index}.ordered_quantity`, { valueAsNumber: true })} />
                          </td>
                          <td className="p-3">
                            <Input type="number" min="0" step="0.01" className="h-9 border-slate-200 text-right" {...form.register(`items.${index}.unit_price`, { valueAsNumber: true })} />
                          </td>
                          <td className="p-3">
                            <Input type="number" min="0" step="0.01" className="h-9 border-slate-200 text-right" {...form.register(`items.${index}.discount_amount`, { valueAsNumber: true })} />
                          </td>
                          <td className="p-3">
                            <Input type="number" min="0" max="100" step="0.01" className="h-9 border-slate-200 text-right" {...form.register(`items.${index}.tax_rate`, { valueAsNumber: true })} />
                          </td>
                          <td className="p-3 text-right font-medium text-slate-800 tabular-nums align-middle">
                            ₹{(totals.lines[index] ?? 0).toFixed(2)}
                          </td>
                          <td className="p-3 text-center align-middle">
                            <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-slate-400 hover:text-red-600 hover:bg-red-50" onClick={() => remove(index)}>
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {form.formState.errors.items?.root && (
                 <p className="text-sm text-red-500 p-4">{form.formState.errors.items.root.message}</p>
              )}
            </CardContent>
          </Card>

          {/* Notes and Terms */}
          <Card className="shadow-sm border-slate-200">
            <CardHeader className="bg-slate-50/50 border-b border-slate-100 pb-4">
              <CardTitle className="text-base">Additional Information</CardTitle>
            </CardHeader>
            <CardContent className="pt-6 grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-2">
                <Label>Notes & Instructions</Label>
                <Textarea placeholder="Any specific instructions for the supplier..." className="h-24 resize-none" {...form.register('notes')} />
              </div>
              <div className="space-y-2">
                <Label>Payment Terms</Label>
                <Textarea placeholder="e.g. Net 30, 50% Advance..." className="h-24 resize-none" {...form.register('payment_terms')} />
              </div>
            </CardContent>
          </Card>

        </div>

        {/* Right Sidebar - Totals and Settings */}
        <div className="space-y-6">
          <Card className="shadow-sm border-slate-200">
            <CardHeader className="bg-slate-50/50 border-b border-slate-100 pb-4">
              <div className="flex items-center gap-2">
                <ReceiptText className="h-5 w-5 text-indigo-500" />
                <CardTitle className="text-base">Order Details</CardTitle>
              </div>
            </CardHeader>
            <CardContent className="pt-6 space-y-4">
              <p className="rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-500">
                Save the order to get its number. Each order gets a different number, even when two people save at the same time.
              </p>
              <div className="space-y-2">
                <Label className="flex items-center gap-2"><Truck className="h-3.5 w-3.5 text-slate-400" /> Expected Delivery</Label>
                <Input type="date" {...form.register('expected_delivery_date')} />
              </div>
              <div className="space-y-2">
                <Label>Reference Number</Label>
                <Input placeholder="Quotation Ref, etc." {...form.register('reference_number')} />
              </div>
            </CardContent>
          </Card>

          <Card className="shadow-sm border-slate-200 bg-indigo-50/30">
            <CardContent className="p-6">
              <div className="space-y-3">
                <div className="flex justify-between text-sm text-slate-600">
                  <span>Subtotal</span>
                  <span className="font-medium tabular-nums">₹{totals.subtotal.toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-sm text-slate-600">
                  <span>Discount</span>
                  <span className="font-medium tabular-nums text-red-600">- ₹{totals.discount.toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-sm text-slate-600">
                  <span>Tax Amount</span>
                  <span className="font-medium tabular-nums">₹{totals.tax.toFixed(2)}</span>
                </div>

                <div className="pt-4 mt-4 border-t border-slate-200 flex justify-between items-end">
                  <span className="text-base font-medium text-slate-900">Grand Total</span>
                  <span className="text-2xl font-bold text-indigo-600 tabular-nums">₹{totals.total.toFixed(2)}</span>
                </div>
                <p className="text-[11px] leading-snug text-slate-500">
                  A preview. The saved figures are the ones the database derives from these
                  lines.
                </p>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </form>
  );
}
