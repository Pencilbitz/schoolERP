'use client';

import { useFormContext, Controller } from 'react-hook-form';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Textarea } from '@/components/ui/textarea';

export function SupplierBasicInfoTab() {
  const { register, control, watch, setValue, formState: { errors } } = useFormContext();

  const sameAsHeadOffice = watch('same_as_head_office');

  const handleSameAsHeadOfficeChange = (checked: boolean) => {
    setValue('same_as_head_office', checked, { shouldValidate: true });
    if (checked) {
      setValue('branch_address', watch('head_office_address'), { shouldValidate: true });
      setValue('branch_phone_no', watch('phone_no'), { shouldValidate: true });
      setValue('branch_mobile_no', watch('mobile_no'), { shouldValidate: true });
      setValue('branch_fax_no', watch('fax_no'), { shouldValidate: true });
      setValue('branch_email_id', watch('email_id'), { shouldValidate: true });
    }
  };

  const getError = (fieldName: string) => {
    const err = errors[fieldName] as any;
    return err ? <span className="text-red-500 text-xs mt-1">{err.message}</span> : null;
  };

  return (
    <div className="space-y-8">
      {/* Grid 1: Basic details */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 2xl:grid-fill-3 gap-6">
        <div className="space-y-2">
          <Label>Company Name <span className="text-red-500">*</span></Label>
          <Input {...register('company_name')} placeholder="Enter company name" className={errors.company_name ? 'border-red-500' : ''} />
          {getError('company_name')}
        </div>
        <div className="space-y-2">
          <Label>Company Website</Label>
          <Input {...register('company_website')} placeholder="https://example.com" />
          {getError('company_website')}
        </div>
        <div className="space-y-2">
          <Label>Display Name</Label>
          <Input {...register('display_name')} placeholder="Enter display name" />
        </div>
        
        <div className="space-y-2">
          <Label>Supplier Reg No.</Label>
          <Input {...register('supplier_reg_no')} placeholder="Enter reg no" />
        </div>
        <div className="space-y-2">
          <Label>Authorised Signatory</Label>
          <Input {...register('authorized_signatory')} placeholder="Enter authorised signatory" />
        </div>
        <div className="space-y-2">
          <Label>PAN No.</Label>
          <Input {...register('pan_no')} placeholder="Enter PAN no" className="uppercase" />
        </div>
        
        <div className="space-y-2">
          <Label>Name on PAN Card</Label>
          <Input {...register('name_on_pan_card')} placeholder="Enter name on PAN" />
        </div>
        <div className="space-y-2">
          <Label>Supplier Code <span className="text-red-500">*</span></Label>
          <Input {...register('supplier_code')} placeholder="Enter supplier code" className={errors.supplier_code ? 'border-red-500' : ''} />
          {getError('supplier_code')}
        </div>
        <div className="space-y-2">
          <Label>Registration No.</Label>
          <Input {...register('registration_no')} placeholder="Enter registration no" />
        </div>
        
        <div className="space-y-2">
          <Label>Contact No.</Label>
          <Input {...register('contact_no')} placeholder="Enter contact no" />
        </div>
        <div className="space-y-2">
          <Label>Contract Start Date</Label>
          <Input type="date" {...register('contract_start_date')} />
        </div>
        <div className="space-y-2">
          <Label>Contract End Date</Label>
          <Input type="date" {...register('contract_end_date')} className={errors.contract_end_date ? 'border-red-500' : ''} />
          {getError('contract_end_date')}
        </div>
      </div>

      <hr />

      {/* Grid 2: Addresses and Contact */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        
        {/* Head Office */}
        <div className="space-y-6">
          <h3 className="text-sm font-semibold text-slate-900 border-b pb-2">Head Office Details</h3>
          
          <div className="space-y-2">
            <Label>Head Office Address <span className="text-red-500">*</span></Label>
            <Textarea {...register('head_office_address')} placeholder="Enter full address" className={`resize-none h-24 ${errors.head_office_address ? 'border-red-500' : ''}`} />
            {getError('head_office_address')}
          </div>
          
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Phone No.</Label>
              <Input {...register('phone_no')} placeholder="Enter phone" />
            </div>
            <div className="space-y-2">
              <Label>Mobile No. <span className="text-red-500">*</span></Label>
              <Input {...register('mobile_no')} placeholder="Enter mobile" className={errors.mobile_no ? 'border-red-500' : ''} />
              {getError('mobile_no')}
            </div>
            <div className="space-y-2">
              <Label>Fax No.</Label>
              <Input {...register('fax_no')} placeholder="Enter fax" />
            </div>
            <div className="space-y-2">
              <Label>Email ID</Label>
              <Input type="email" {...register('email_id')} placeholder="Enter email" />
              {getError('email_id')}
            </div>
            <div className="space-y-2 md:col-span-2">
              <Label>GST No.</Label>
              <Input {...register('gst_no')} placeholder="Enter GST no" className="uppercase" />
            </div>
          </div>
        </div>

        {/* Branch Office */}
        <div className="space-y-6">
          <div className="flex items-center justify-between border-b pb-2">
            <h3 className="text-sm font-semibold text-slate-900">Branch Office Details</h3>
            <div className="flex items-center space-x-2">
              <Controller
                control={control}
                name="same_as_head_office"
                render={({ field }) => (
                  <Checkbox 
                    id="same_as_head_office" 
                    checked={field.value} 
                    onCheckedChange={(checked) => handleSameAsHeadOfficeChange(checked as boolean)}
                  />
                )}
              />
              <Label htmlFor="same_as_head_office" className="text-sm font-normal cursor-pointer">Same as Head Office</Label>
            </div>
          </div>

          <div className="space-y-2">
            <Label>Branch Office Address</Label>
            <Textarea 
              {...register('branch_address')} 
              placeholder="Enter branch address" 
              className="resize-none h-24" 
              disabled={sameAsHeadOffice} 
            />
          </div>
          
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Phone No.</Label>
              <Input {...register('branch_phone_no')} placeholder="Enter phone" disabled={sameAsHeadOffice} />
            </div>
            <div className="space-y-2">
              <Label>Mobile No.</Label>
              <Input {...register('branch_mobile_no')} placeholder="Enter mobile" disabled={sameAsHeadOffice} />
            </div>
            <div className="space-y-2">
              <Label>Fax No.</Label>
              <Input {...register('branch_fax_no')} placeholder="Enter fax" disabled={sameAsHeadOffice} />
            </div>
            <div className="space-y-2">
              <Label>Email ID</Label>
              <Input type="email" {...register('branch_email_id')} placeholder="Enter email" disabled={sameAsHeadOffice} />
            </div>
          </div>
        </div>

      </div>
    </div>
  );
}
