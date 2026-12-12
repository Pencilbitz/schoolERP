'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm, Controller, useFieldArray } from 'react-hook-form';
import { toast } from 'sonner';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { notifyActionFailure } from '@/components/feedback/notice';
import { saveTransactionDates } from '../actions';

const DEFAULT_TYPES = [
  { type: 'sales', label: 'Sales Entry', description: 'Date on sales invoices and sales vouchers.' },
  { type: 'issue', label: 'Issue Entry', description: 'Date on stock-issue and material-out notes.' },
];

export function TransactionDateWorkspace({ initialData }: { initialData: any[] }) {
  const router = useRouter();
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Initialize values with DB data or defaults
  const mergedData = DEFAULT_TYPES.map(dt => {
    const existing = initialData.find((d: any) => d.transaction_type === dt.type);
    return existing ? { ...existing } : { transaction_type: dt.type, no_limit: true, past_days: 0, future_days: 0 };
  });

  const { control, handleSubmit, watch } = useForm({
    defaultValues: { settings: mergedData },
  });

  const { fields } = useFieldArray({ control, name: 'settings' });
  const watchSettings = watch('settings');

  const onSubmit = async (data: any) => {
    setIsSubmitting(true);
    try {
      const result = await saveTransactionDates(data.settings);
      if (result.ok) {
        toast.success('Transaction date settings saved.');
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
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
      {fields.map((field, index) => {
        const typeInfo = DEFAULT_TYPES.find(dt => dt.type === field.transaction_type);
        const isNoLimit = watchSettings[index]?.no_limit;

        return (
          <div key={field.id} className="bg-white rounded-lg border shadow-sm overflow-hidden">
            <div className="p-5 border-b flex items-start justify-between bg-slate-50">
              <div>
                <h3 className="font-semibold text-slate-900">{typeInfo?.label}</h3>
                <p className="text-sm text-slate-500 mt-1">{typeInfo?.description}</p>
              </div>
              <div className="flex items-center space-x-2 bg-white px-3 py-1.5 rounded-md border shadow-sm">
                <Controller
                  name={`settings.${index}.no_limit`}
                  control={control}
                  render={({ field: { value, onChange } }) => (
                    <Switch id={`no-limit-${index}`} checked={value} onCheckedChange={onChange} />
                  )}
                />
                <Label htmlFor={`no-limit-${index}`} className="text-sm font-medium cursor-pointer">No limit</Label>
              </div>
            </div>

            <div className={`p-6 transition-all duration-300 ${isNoLimit ? 'opacity-50 pointer-events-none bg-slate-50/50' : 'bg-white'}`}>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-8 max-w-2xl">
                <div className="space-y-3">
                  <Label className="text-slate-600 font-medium text-sm">Allow entries past days</Label>
                  <div className="flex items-center gap-3">
                    <Controller
                      name={`settings.${index}.past_days`}
                      control={control}
                      render={({ field }) => (
                        <Input type="number" min="0" {...field} className="w-24 text-center" disabled={isNoLimit} />
                      )}
                    />
                    <span className="text-sm text-slate-500">days before current date</span>
                  </div>
                </div>
                
                <div className="space-y-3">
                  <Label className="text-slate-600 font-medium text-sm">Allow entries future days</Label>
                  <div className="flex items-center gap-3">
                    <Controller
                      name={`settings.${index}.future_days`}
                      control={control}
                      render={({ field }) => (
                        <Input type="number" min="0" {...field} className="w-24 text-center" disabled={isNoLimit} />
                      )}
                    />
                    <span className="text-sm text-slate-500">days after current date</span>
                  </div>
                </div>
              </div>

              {!isNoLimit && (
                <div className="mt-6 p-3 bg-blue-50 border border-blue-100 rounded-md">
                  <p className="text-sm text-blue-700 flex items-center gap-2">
                    <span className="flex-shrink-0 flex items-center justify-center w-5 h-5 rounded-full bg-blue-200 text-blue-800 font-bold text-xs">i</span>
                    Users can only create {typeInfo?.label.toLowerCase()} dated between 
                    <strong className="mx-1">{watchSettings[index]?.past_days || 0} days ago</strong> and 
                    <strong className="mx-1">{watchSettings[index]?.future_days || 0} days ahead</strong>.
                  </p>
                </div>
              )}
            </div>
          </div>
        );
      })}

      <div className="flex justify-end gap-3 pt-2">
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
