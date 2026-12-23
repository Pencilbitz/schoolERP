'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm, FormProvider } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { supplierSchema } from '../schema';
import { createSupplierWithDetails, updateSupplierWithDetails } from '../actions';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { notifyActionFailure } from '@/components/feedback/notice';
import { SupplierBasicInfoTab } from './SupplierBasicInfoTab';
// We would import the other tabs here as well, omitting them for brevity but maintaining the structure
// import { SupplierItemsTab } from './SupplierItemsTab';
// import { SupplierAttachmentsTab } from './SupplierAttachmentsTab';

export function SupplierForm({ mode, initialData }: { mode: 'create' | 'edit', initialData?: any }) {
  const router = useRouter();
  const [isSubmitting, setIsSubmitting] = useState(false);
  
  const defaultValues = initialData?.supplier || {
    company_name: '',
    company_website: '',
    display_name: '',
    supplier_reg_no: '',
    authorized_signatory: '',
    pan_no: '',
    name_on_pan_card: '',
    supplier_code: '',
    registration_no: '',
    contact_no: '',
    contract_start_date: null,
    contract_end_date: null,
    bank_account_id: null,
    head_office_address: '',
    phone_no: '',
    mobile_no: '',
    fax_no: '',
    email_id: '',
    gst_no: '',
    same_as_head_office: false,
    branch_address: '',
    branch_phone_no: '',
    branch_mobile_no: '',
    branch_fax_no: '',
    branch_email_id: '',
    status: true,
  };

  const methods = useForm({
    resolver: zodResolver(supplierSchema),
    defaultValues,
  });

  const onSubmit = async (data: any) => {
    setIsSubmitting(true);
    try {
      const payload = {
        supplier: data,
        items: initialData?.items || [], // Mocking items logic for brevity
      };

      let result;
      if (mode === 'create') {
        result = await createSupplierWithDetails(payload);
      } else {
        result = await updateSupplierWithDetails(initialData.supplier.id, payload);
      }

      if (result.ok) {
        toast.success(`Supplier ${mode === 'create' ? 'created' : 'updated'} successfully.`);
        router.push('/inventory/suppliers');
      } else {
        notifyActionFailure(result);
      }
    } catch (error) {
      toast.error('An unexpected error occurred.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Log validation errors for debugging
  const onError = (errors: any) => {
    console.error('Validation Errors:', errors);
    toast.error('Please fix the validation errors before submitting.');
  };

  return (
    <div className="bg-white rounded-lg border shadow-sm">
      <FormProvider {...methods}>
        <form onSubmit={methods.handleSubmit(onSubmit, onError)}>
          <Tabs defaultValue="basic" className="w-full">
            <div className="border-b px-6 pt-2">
              <TabsList className="no-scrollbar bg-transparent h-12 w-full justify-start gap-6 overflow-x-auto overflow-y-hidden rounded-none p-0 [&>button]:flex-none">
                <TabsTrigger 
                  value="basic" 
                  className="rounded-none border-b-2 border-transparent data-[state=active]:border-blue-600 data-[state=active]:text-blue-600 data-[state=active]:shadow-none data-[state=active]:bg-transparent pb-3 pt-4 px-1 shadow-none"
                >
                  Basic Information
                </TabsTrigger>
                <TabsTrigger 
                  value="items" 
                  className="rounded-none border-b-2 border-transparent data-[state=active]:border-blue-600 data-[state=active]:text-blue-600 data-[state=active]:shadow-none data-[state=active]:bg-transparent pb-3 pt-4 px-1 shadow-none"
                >
                  Item / Service
                </TabsTrigger>
                <TabsTrigger 
                  value="attachments" 
                  className="rounded-none border-b-2 border-transparent data-[state=active]:border-blue-600 data-[state=active]:text-blue-600 data-[state=active]:shadow-none data-[state=active]:bg-transparent pb-3 pt-4 px-1 shadow-none"
                >
                  File Attachments
                </TabsTrigger>
              </TabsList>
            </div>

            <div className="p-6">
              <TabsContent value="basic" className="mt-0 outline-none">
                <SupplierBasicInfoTab />
              </TabsContent>
              <TabsContent value="items" className="mt-0 outline-none">
                <div className="py-8 text-center text-slate-500 bg-slate-50 rounded-lg border border-dashed">
                  Item/Service linking implementation goes here.
                </div>
              </TabsContent>
              <TabsContent value="attachments" className="mt-0 outline-none">
                <div className="py-8 text-center text-slate-500 bg-slate-50 rounded-lg border border-dashed">
                  File attachments implementation goes here.
                </div>
              </TabsContent>
            </div>
          </Tabs>

          <div className="px-6 py-4 border-t flex justify-end gap-3 bg-slate-50 rounded-b-lg">
            <Button variant="outline" type="button" onClick={() => router.push('/inventory/suppliers')}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting} className="bg-blue-600 hover:bg-blue-700 text-white">
              {isSubmitting ? 'Saving...' : 'Submit'}
            </Button>
          </div>
        </form>
      </FormProvider>
    </div>
  );
}
