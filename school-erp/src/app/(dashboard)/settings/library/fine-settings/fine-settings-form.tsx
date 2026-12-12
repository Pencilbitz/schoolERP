'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Form } from '@/components/ui/form';
import { FieldGroup, SelectField, TextField } from '@/components/shared/form-fields';
import { saveLibraryFineSettings } from '@/features/library/actions';
import {
  LIBRARY_FINE_TYPE_LABELS,
  LIBRARY_FINE_TYPES,
  LIBRARY_LOST_DAMAGED_FINE_TYPE_LABELS,
  LIBRARY_LOST_DAMAGED_FINE_TYPES,
  libraryFineSettingsSchema,
  type LibraryFineSettingsInput,
} from '@/features/library/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import type { LibraryFineSettingsRow } from '@/types/database';

export function FineSettingsForm({
  settings,
  canEdit,
}: {
  settings: LibraryFineSettingsRow | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<LibraryFineSettingsInput>({
    resolver: zodResolver(libraryFineSettingsSchema),
    values: {
      fine_type: settings?.fine_type ?? 'per_day',
      grace_period_days: settings?.grace_period_days ?? 0,
      fine_per_day: settings?.fine_per_day ?? 0,
      maximum_fine: settings?.maximum_fine ?? null,
      lost_book_fine_type: settings?.lost_book_fine_type ?? 'replacement_cost',
      lost_book_fixed_amount: settings?.lost_book_fixed_amount ?? null,
      damaged_book_fine_type: settings?.damaged_book_fine_type ?? 'replacement_cost',
      damaged_book_fixed_amount: settings?.damaged_book_fixed_amount ?? null,
      status: settings?.status ?? 'active',
    },
  });

  function onSubmit(values: LibraryFineSettingsInput) {
    startTransition(async () => {
      const result = await saveLibraryFineSettings(values);
      handleActionResult(form, result, { successMessage: 'Fine settings saved.' });
      // See the note in library-setup-form.tsx: the action returns `ok(null)`
      // on success, so gating the refresh on that return value would skip it.
      if (result.ok) router.refresh();
    });
  }

  const lostFineType = form.watch('lost_book_fine_type');
  const damagedFineType = form.watch('damaged_book_fine_type');

  return (
    <Card>
      <CardHeader>
        <CardTitle>Fine rules</CardTitle>
      </CardHeader>
      <CardContent>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" noValidate>
            <FieldGroup title="Overdue fine" columns={3}>
              <SelectField
                control={form.control}
                name="fine_type"
                label="Fine type"
                options={LIBRARY_FINE_TYPES.map((t) => ({ value: t, label: LIBRARY_FINE_TYPE_LABELS[t] }))}
                disabled={!canEdit}
              />
              <TextField
                control={form.control}
                name="grace_period_days"
                label="Grace period (days)"
                type="number"
                min={0}
                disabled={!canEdit}
              />
              <TextField
                control={form.control}
                name="fine_per_day"
                label="Fine per day"
                type="number"
                min={0}
                step="0.01"
                disabled={!canEdit}
              />
              <TextField
                control={form.control}
                name="maximum_fine"
                label="Maximum fine"
                type="number"
                min={0}
                step="0.01"
                description="Leave blank for no cap."
                disabled={!canEdit}
              />
            </FieldGroup>

            <FieldGroup title="Lost book" columns={2}>
              <SelectField
                control={form.control}
                name="lost_book_fine_type"
                label="Charge basis"
                options={LIBRARY_LOST_DAMAGED_FINE_TYPES.map((t) => ({
                  value: t,
                  label: LIBRARY_LOST_DAMAGED_FINE_TYPE_LABELS[t],
                }))}
                disabled={!canEdit}
              />
              {lostFineType === 'fixed_amount' && (
                <TextField
                  control={form.control}
                  name="lost_book_fixed_amount"
                  label="Fixed amount"
                  type="number"
                  min={0}
                  step="0.01"
                  disabled={!canEdit}
                />
              )}
            </FieldGroup>

            <FieldGroup title="Damaged book" columns={2}>
              <SelectField
                control={form.control}
                name="damaged_book_fine_type"
                label="Charge basis"
                options={LIBRARY_LOST_DAMAGED_FINE_TYPES.map((t) => ({
                  value: t,
                  label: LIBRARY_LOST_DAMAGED_FINE_TYPE_LABELS[t],
                }))}
                disabled={!canEdit}
              />
              {damagedFineType === 'fixed_amount' && (
                <TextField
                  control={form.control}
                  name="damaged_book_fixed_amount"
                  label="Fixed amount"
                  type="number"
                  min={0}
                  step="0.01"
                  disabled={!canEdit}
                />
              )}
            </FieldGroup>

            <SelectField
              control={form.control}
              name="status"
              label="Status"
              options={[
                { value: 'active', label: 'Active' },
                { value: 'inactive', label: 'Inactive' },
              ]}
              disabled={!canEdit}
              className="max-w-xs"
            />

            {canEdit && (
              <div className="flex justify-end">
                <Button type="submit" disabled={pending}>
                  {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                  Save changes
                </Button>
              </div>
            )}
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}
