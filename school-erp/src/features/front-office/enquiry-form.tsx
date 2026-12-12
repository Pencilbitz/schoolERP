'use client';

import { AlertCircle, Loader2, MessageSquareWarning } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { FieldGroup, SelectField, TextField, type Option } from '@/components/shared/form-fields';
import { createEnquiry } from '@/features/front-office/actions';
import { enquirySchema, ENQUIRY_TYPE_LABELS, type EnquiryInput } from '@/features/front-office/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import { zodResolver } from '@hookform/resolvers/zod';

export function EnquiryForm({
  staff,
  allowedTypes,
  defaultType,
}: {
  staff: { id: string; full_name: string | null }[];
  allowedTypes: string[];
  defaultType?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [serverError, setServerError] = useState<string | null>(null);

  const typeOptions: Option[] = allowedTypes.map((type) => ({
    value: type,
    label: ENQUIRY_TYPE_LABELS[type as keyof typeof ENQUIRY_TYPE_LABELS] ?? type,
  }));

  const staffOptions: Option[] = [
    { value: '', label: 'Unassigned' },
    ...staff.map((s) => ({ value: s.id, label: s.full_name ?? 'Staff' })),
  ];

  const form = useForm<EnquiryInput>({
    resolver: zodResolver(enquirySchema),
    defaultValues: {
      type: (defaultType as any) ?? allowedTypes[0] ?? 'general',
      enquirer_name: '',
      contact: '',
      details: '',
      assigned_to: '',
      courier_item: '',
      courier_received_from: '',
      courier_addressed_to: '',
    },
  });

  const selectedType = form.watch('type');

  const onSubmit = (data: EnquiryInput) => {
    setServerError(null);
    startTransition(async () => {
      const result = await createEnquiry(data);
      if (!result.ok) {
        setServerError(result.error || 'Failed to log enquiry.');
      }
      const resData = handleActionResult(form, result, { successMessage: 'Enquiry logged.' });
      if (resData?.id) {
        router.push(`/front-office/enquiries/${resData.id}`);
      }
    });
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-8 bg-card border rounded-none p-6">
        {serverError && (
          <div className="rounded-lg bg-destructive/10 border border-destructive/30 p-4 text-sm text-destructive font-medium flex items-center gap-2">
            <AlertCircle className="size-4 shrink-0" />
            <span>{serverError}</span>
          </div>
        )}
        <FieldGroup title="Enquiry Details" description="What is this enquiry about?">
          <SelectField
            control={form.control}
            name="type"
            label="Enquiry Type"
            options={typeOptions}
            disabled={pending}
          />
          <TextField
            control={form.control}
            name="enquirer_name"
            label={selectedType === 'courier' ? 'Courier / Delivery Person Name' : 'Enquirer Name'}
            disabled={pending}
          />
          <TextField
            control={form.control}
            name="contact"
            label="Contact Number"
            disabled={pending}
          />
          <TextField
            control={form.control}
            name="details"
            label="Extra Details"
            disabled={pending}
          />
        </FieldGroup>

        {selectedType === 'courier' && (
          <FieldGroup title="Courier Information" description="Details about the parcel.">
            <TextField
              control={form.control}
              name="courier_item"
              label="Item Description"
              disabled={pending}
            />
            <TextField
              control={form.control}
              name="courier_received_from"
              label="Sender / Company"
              disabled={pending}
            />
            <TextField
              control={form.control}
              name="courier_addressed_to"
              label="Addressed To"
              disabled={pending}
            />
          </FieldGroup>
        )}

        <FieldGroup title="Assignment" description="Who should handle this?">
          <SelectField
            control={form.control}
            name="assigned_to"
            label="Assign To"
            options={staffOptions}
            disabled={pending}
            placeholder="Search staff..."
          />
        </FieldGroup>

        <div className="flex justify-end gap-4">
          <Button type="button" variant="outline" onClick={() => router.back()} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <MessageSquareWarning className="mr-2 h-4 w-4" aria-hidden />
            )}
            Log Enquiry
          </Button>
        </div>
      </form>
    </Form>
  );
}
