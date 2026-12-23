'use client';

import { useState } from 'react';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { createItemWithDetailsSchema } from '@/features/inventory/schema';
import { createItemWithDetails } from '@/features/inventory/actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { UOMS } from '@/features/inventory/schema';
import { notifyActionFailure } from '@/components/feedback/notice';

export function ItemDetailsForm({ categories, subCategories, grades, taxRates }: any) {
  const router = useRouter();
  const [isSubmitting, setIsSubmitting] = useState(false);

  const form = useForm({
    resolver: zodResolver(createItemWithDetailsSchema),
    defaultValues: {
      item: {
        item_type: 'general',
        asset_type: 'saleable',
        name: '',
        code: '',
        category_id: '',
        sub_category_id: null,
        grade_id: null,
        uom: 'Pcs',
        purchase_rate: null,
        selling_price: null,
        tax_applicable: false,
        tax_rate_id: null,
        is_active: true,
        show_online: false,
        allow_zero_stock_transaction: false,
        min_stock: null,
        max_stock: null,
      },
      variants: [],
      tags: [],
    }
  });

  const watchItemType = form.watch('item.item_type');
  const watchCategory = form.watch('item.category_id');
  const filteredSubCategories = subCategories.filter((sc: any) => sc.category_id === watchCategory);

  const onSubmit = async (data: any) => {
    setIsSubmitting(true);
    try {
      // Map form types back to backend types if needed
      if (data.item.item_type === 'service') {
        data.item.asset_type = undefined; // clear out asset type for services
      } else {
        // Assume non-service purchase type is 'general' in the backend, and we use asset_type for classification
        data.item.item_type = 'general';
      }

      const result = await createItemWithDetails(data);
      if (result.ok) {
        toast.success('Item created.');
        router.push('/inventory/item-configuration');
      } else {
        notifyActionFailure(result);
      }
    } catch (e: any) {
      toast.error('An unexpected error occurred.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-8">
      {/* 1. Purchase Type */}
      <div className="space-y-4">
        <h3 className="text-lg font-medium">Purchase Type</h3>
        <Controller
          control={form.control}
          name="item.item_type"
          render={({ field }) => (
            <RadioGroup onValueChange={field.onChange} defaultValue={field.value} className="flex gap-4">
              <div className="flex items-center space-x-2">
                <RadioGroupItem value="general" id="general" />
                <Label htmlFor="general">Item</Label>
              </div>
              <div className="flex items-center space-x-2">
                <RadioGroupItem value="service" id="service" />
                <Label htmlFor="service">Service</Label>
              </div>
            </RadioGroup>
          )}
        />
      </div>

      {/* 2. Asset Type */}
      {watchItemType !== 'service' && (
        <div className="space-y-4">
          <h3 className="text-lg font-medium">Type of Asset</h3>
          <p className="text-sm text-slate-500">Any one asset has to be selected</p>
          <Controller
            control={form.control}
            name="item.asset_type"
            render={({ field }) => (
              <RadioGroup onValueChange={field.onChange} defaultValue={field.value} className="flex gap-4">
                <div className="flex items-center space-x-2">
                  <RadioGroupItem value="saleable" id="saleable" />
                  <Label htmlFor="saleable">Saleable Stock</Label>
                </div>
                <div className="flex items-center space-x-2">
                  <RadioGroupItem value="fixed" id="fixed" />
                  <Label htmlFor="fixed">Fixed Assets</Label>
                </div>
                <div className="flex items-center space-x-2">
                  <RadioGroupItem value="consumable" id="consumable" />
                  <Label htmlFor="consumable">Consumable Assets</Label>
                </div>
              </RadioGroup>
            )}
          />
        </div>
      )}

      <hr />

      {/* 3. Description Section */}
      <div className="space-y-4">
        <h3 className="text-lg font-medium">Description</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-2">
            <Label>Item Name *</Label>
            <Input {...form.register('item.name')} placeholder="Enter item name" />
          </div>
          <div className="space-y-2">
            <Label>Item Code / SKU *</Label>
            <Input {...form.register('item.code')} placeholder="Enter item code" />
          </div>
          <div className="space-y-2">
            <Label>Category *</Label>
            <Controller
              control={form.control}
              name="item.category_id"
              render={({ field }) => (
                <Select onValueChange={field.onChange} value={field.value}>
                  <SelectTrigger><SelectValue placeholder="Select Category" /></SelectTrigger>
                  <SelectContent>
                    {categories.map((c: any) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
            />
          </div>
          <div className="space-y-2">
            <Label>Sub Category</Label>
            <Controller
              control={form.control}
              name="item.sub_category_id"
              render={({ field }) => (
                <Select onValueChange={field.onChange} value={field.value || undefined} disabled={!watchCategory}>
                  <SelectTrigger><SelectValue placeholder="Select Sub Category" /></SelectTrigger>
                  <SelectContent>
                    {filteredSubCategories.map((sc: any) => <SelectItem key={sc.id} value={sc.id}>{sc.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
            />
          </div>
          <div className="space-y-2">
            <Label>Unit *</Label>
            <Controller
              control={form.control}
              name="item.uom"
              render={({ field }) => (
                <Select onValueChange={field.onChange} value={field.value}>
                  <SelectTrigger><SelectValue placeholder="Select Unit" /></SelectTrigger>
                  <SelectContent>
                    {UOMS.map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
            />
          </div>
        </div>
      </div>

      <hr />

      {/* 3b. Pricing & Classification */}
      <div className="space-y-4">
        <h3 className="text-lg font-medium">Pricing &amp; Classification</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-2">
            <Label>Purchase Rate</Label>
            <Input
              type="number"
              step="0.01"
              min="0"
              {...form.register('item.purchase_rate', { valueAsNumber: true })}
              placeholder="0.00"
            />
          </div>
          <div className="space-y-2">
            <Label>Selling Price</Label>
            <Input
              type="number"
              step="0.01"
              min="0"
              {...form.register('item.selling_price', { valueAsNumber: true })}
              placeholder="0.00"
            />
          </div>
          <div className="space-y-2">
            <Label>Grade</Label>
            <Controller
              control={form.control}
              name="item.grade_id"
              render={({ field }) => (
                <Select onValueChange={field.onChange} value={field.value || undefined}>
                  <SelectTrigger><SelectValue placeholder="Select Grade" /></SelectTrigger>
                  <SelectContent>
                    {grades.map((g: any) => <SelectItem key={g.id} value={g.id}>{g.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
            />
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Tax Applicable</Label>
              <Controller
                control={form.control}
                name="item.tax_applicable"
                render={({ field }) => <Switch checked={field.value} onCheckedChange={field.onChange} />}
              />
            </div>
            {form.watch('item.tax_applicable') && (
              <Controller
                control={form.control}
                name="item.tax_rate_id"
                render={({ field }) => (
                  <Select onValueChange={field.onChange} value={field.value || undefined}>
                    <SelectTrigger><SelectValue placeholder="Select Tax Rate" /></SelectTrigger>
                    <SelectContent>
                      {taxRates.map((t: any) => (
                        <SelectItem key={t.id} value={t.id}>{t.name} ({t.percentage}%)</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            )}
          </div>
        </div>
      </div>

      <hr />

      {/* 4. Settings */}
      <div className="space-y-4">
        <h3 className="text-lg font-medium">Settings</h3>
        <div className="flex items-center justify-between py-2">
          <div>
            <Label>Show in online store</Label>
            <p className="text-sm text-slate-500">Make this item visible on the online store</p>
          </div>
          <Controller
            control={form.control}
            name="item.show_online"
            render={({ field }) => <Switch checked={field.value} onCheckedChange={field.onChange} />}
          />
        </div>
        <div className="flex items-center justify-between py-2">
          <div>
            <Label>Proceed Transaction Even Item Stock Is Zero</Label>
            <p className="text-sm text-slate-500">Allow transactions when stock reaches zero</p>
          </div>
          <Controller
            control={form.control}
            name="item.allow_zero_stock_transaction"
            render={({ field }) => <Switch checked={field.value} onCheckedChange={field.onChange} />}
          />
        </div>
      </div>

      {/* Action Bar */}
      <div className="sticky bottom-0 bg-white border-t p-4 flex flex-wrap items-center justify-between gap-2 rounded-b-lg shadow-[0_-4px_6px_-1px_rgb(0,0,0,0.05)] mt-8">
        <Button variant="outline" type="button" onClick={() => router.back()}>Cancel</Button>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" type="button">Save as Draft</Button>
          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting ? 'Saving Item...' : 'Save Item'}
          </Button>
        </div>
      </div>
    </form>
  );
}
