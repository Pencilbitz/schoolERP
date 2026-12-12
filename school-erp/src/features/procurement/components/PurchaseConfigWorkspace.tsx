'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { notifyActionFailure } from '@/components/feedback/notice';
import { purchaseConfigSchema } from '../schema';
import { savePurchaseConfig } from '../actions';

export function PurchaseConfigWorkspace({ initialData }: { initialData: any }) {
  const router = useRouter();
  const [isSubmitting, setIsSubmitting] = useState(false);

  const defaultValues = initialData || {
    require_purchase_request: true,
    require_purchase_request_approval: true,
    require_quotation_request: true,
    require_quotation_request_approval: true,
    require_purchase_order: true,
    require_purchase_bill: true,
  };

  const { control, handleSubmit, watch, setValue } = useForm({
    resolver: zodResolver(purchaseConfigSchema),
    defaultValues,
  });

  const watchPurchaseRequest = watch('require_purchase_request');
  const watchQuotationRequest = watch('require_quotation_request');

  const onSubmit = async (data: any) => {
    setIsSubmitting(true);
    try {
      const result = await savePurchaseConfig(data);
      if (result.ok) {
        toast.success('Purchase settings saved.');
        router.refresh();
      } else {
        notifyActionFailure(result);
      }
    } catch (error) {
      toast.error('An unexpected error occurred.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col h-full">
      <div className="p-6 border-b">
        <h2 className="text-lg font-medium text-slate-900">Choose the steps for purchase orders</h2>
      </div>

      <div className="p-6 flex-1 space-y-6">
        
        {/* Purchase Request Group */}
        <div className="space-y-4">
          <div className="flex items-center space-x-3">
            <Controller
              name="require_purchase_request"
              control={control}
              render={({ field }) => (
                <Checkbox 
                  id="require_purchase_request" 
                  checked={field.value} 
                  onCheckedChange={(checked) => {
                    field.onChange(checked);
                    if (!checked) {
                      setValue('require_purchase_request_approval', false);
                    }
                  }}
                />
              )}
            />
            <Label htmlFor="require_purchase_request" className="text-base font-medium">Purchase Request</Label>
          </div>
          
          <div className="ml-8 flex items-center space-x-3">
            <Controller
              name="require_purchase_request_approval"
              control={control}
              render={({ field }) => (
                <Checkbox 
                  id="require_purchase_request_approval" 
                  checked={field.value} 
                  disabled={!watchPurchaseRequest}
                  onCheckedChange={field.onChange}
                />
              )}
            />
            <Label htmlFor="require_purchase_request_approval" className={`text-base ${!watchPurchaseRequest ? 'text-slate-400' : ''}`}>Purchase Request Approval</Label>
          </div>
        </div>

        {/* Quotation Request Group */}
        <div className="space-y-4">
          <div className="flex items-center space-x-3">
            <Controller
              name="require_quotation_request"
              control={control}
              render={({ field }) => (
                <Checkbox 
                  id="require_quotation_request" 
                  checked={field.value} 
                  onCheckedChange={(checked) => {
                    field.onChange(checked);
                    if (!checked) {
                      setValue('require_quotation_request_approval', false);
                    }
                  }}
                />
              )}
            />
            <Label htmlFor="require_quotation_request" className="text-base font-medium">Quotation Request</Label>
          </div>
          
          <div className="ml-8 flex items-center space-x-3">
            <Controller
              name="require_quotation_request_approval"
              control={control}
              render={({ field }) => (
                <Checkbox 
                  id="require_quotation_request_approval" 
                  checked={field.value} 
                  disabled={!watchQuotationRequest}
                  onCheckedChange={field.onChange}
                />
              )}
            />
            <Label htmlFor="require_quotation_request_approval" className={`text-base ${!watchQuotationRequest ? 'text-slate-400' : ''}`}>Quotation Request Approval</Label>
          </div>
        </div>

        {/* PO & GRN */}
        <div className="flex items-center space-x-3">
          <Controller
            name="require_purchase_order"
            control={control}
            render={({ field }) => (
              <Checkbox 
                id="require_purchase_order" 
                checked={field.value} 
                onCheckedChange={field.onChange}
              />
            )}
          />
          <Label htmlFor="require_purchase_order" className="text-base font-medium">Raise Purchase Order & GRN</Label>
        </div>

        {/* Bills */}
        <div className="flex items-center space-x-3">
          <Controller
            name="require_purchase_bill"
            control={control}
            render={({ field }) => (
              <Checkbox 
                id="require_purchase_bill" 
                checked={field.value} 
                onCheckedChange={field.onChange}
              />
            )}
          />
          <Label htmlFor="require_purchase_bill" className="text-base font-medium">Purchase Bill & Payments</Label>
        </div>

      </div>

      <div className="p-6 border-t bg-slate-50 flex justify-end gap-3 rounded-b-lg">
        <Button variant="outline" type="button" onClick={() => window.location.reload()}>
          Cancel
        </Button>
        <Button type="submit" disabled={isSubmitting} className="bg-blue-600 hover:bg-blue-700 text-white">
          {isSubmitting ? 'Saving...' : 'Submit'}
        </Button>
      </div>
    </form>
  );
}
