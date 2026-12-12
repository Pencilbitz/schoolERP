'use client';

import { AlertCircle, Loader2, Ticket } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { FieldGroup, SelectField, TextField, type Option } from '@/components/shared/form-fields';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { createGatePass, emergencyOverrideGatePass } from '@/features/front-office/actions';
import { gatePassSchema, emergencyGatePassSchema, GATE_PASS_TYPE_LABELS } from '@/features/front-office/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import { fullName } from '@/lib/format';
import { zodResolver } from '@hookform/resolvers/zod';

export function GatePassForm({
  students,
  staff,
  visitors,
  allowedTypes,
  canEmergencyOverride,
}: {
  students: { id: string; first_name: string; last_name: string | null }[];
  staff: { id: string; first_name: string; last_name: string | null }[];
  visitors: { id: string; name: string }[];
  allowedTypes: string[];
  canEmergencyOverride: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [serverError, setServerError] = useState<string | null>(null);

  // Combine schemas: we need to handle the union state
  const form = useForm<any>({
    resolver: zodResolver(canEmergencyOverride ? emergencyGatePassSchema.or(gatePassSchema) : gatePassSchema),
    defaultValues: {
      person_type: allowedTypes[0] ?? 'student',
      person_id: '',
      reason: '',
      valid_from: new Date().toISOString().slice(0, 16),
      valid_to: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString().slice(0, 16), // default +2 hours
      is_emergency: false,
      emergency_reason: '',
    },
  });

  const personType = form.watch('person_type');
  const isEmergency = form.watch('is_emergency');

  const personOptions: Option[] = (() => {
    switch (personType) {
      case 'student':
        return students.map((s) => ({ value: s.id, label: fullName(s.first_name, s.last_name) }));
      case 'staff':
        return staff.map((s) => ({ value: s.id, label: fullName(s.first_name, s.last_name) }));
      case 'visitor':
        return visitors.map((v) => ({ value: v.id, label: v.name }));
      default:
        return [];
    }
  })();

  const typeOptions: Option[] = allowedTypes.map((type) => ({
    value: type,
    label: GATE_PASS_TYPE_LABELS[type as keyof typeof GATE_PASS_TYPE_LABELS] ?? type,
  }));

  const onSubmit = (data: any) => {
    setServerError(null);
    startTransition(async () => {
      const payload = {
        ...data,
        valid_from: new Date(data.valid_from).toISOString(),
        valid_to: new Date(data.valid_to).toISOString(),
      };

      const result = data.is_emergency && canEmergencyOverride
        ? await emergencyOverrideGatePass(payload)
        : await createGatePass(payload);

      if (!result.ok) {
        setServerError(result.error || 'Failed to issue gate pass. Please check the fields and try again.');
      }

      const resData = handleActionResult(form, result, {
        successMessage: data.is_emergency ? 'Emergency pass issued.' : 'Gate pass requested.',
      });

      if (resData?.id) {
        router.push(`/front-office/gate-pass/${resData.id}`);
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

        <FieldGroup title="Pass Details" description="Who is this pass for and why?">
          <SelectField
            control={form.control}
            name="person_type"
            label="Person Type"
            options={typeOptions}
            disabled={pending}
          />
          <SelectField
            control={form.control}
            name="person_id"
            label="Select Person"
            options={personOptions}
            disabled={pending || !personType}
            placeholder="Search..."
          />
          <TextField
            control={form.control}
            name="reason"
            label="Reason for Pass"
            disabled={pending}
          />
        </FieldGroup>

        <FieldGroup title="Validity" description="When is this pass valid?">
          <TextField
            control={form.control}
            name="valid_from"
            label="Valid From"
            type="datetime-local"
            disabled={pending}
          />
          <TextField
            control={form.control}
            name="valid_to"
            label="Valid Until"
            type="datetime-local"
            disabled={pending}
          />
        </FieldGroup>

        {canEmergencyOverride && (
          <FieldGroup title="Emergency Override" description="Skip the usual approval steps and approve now.">
            <div className="flex items-center space-x-2 pb-4">
              <Switch
                id="is_emergency"
                checked={isEmergency}
                onCheckedChange={(checked) => form.setValue('is_emergency', checked)}
                disabled={pending}
              />
              <Label htmlFor="is_emergency">Mark as Emergency Pass</Label>
            </div>

            {isEmergency && (
              <TextField
                control={form.control}
                name="emergency_reason"
                label="Emergency Reason"
                description="This will be logged in the audit trail."
                disabled={pending}
              />
            )}
          </FieldGroup>
        )}

        <div className="flex justify-end gap-4">
          <Button type="button" variant="outline" onClick={() => router.back()} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Ticket className="mr-2 h-4 w-4" aria-hidden />
            )}
            {isEmergency ? 'Issue Emergency Pass' : 'Request Gate Pass'}
          </Button>
        </div>
      </form>
    </Form>
  );
}
