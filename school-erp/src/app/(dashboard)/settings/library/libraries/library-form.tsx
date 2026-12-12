'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Form } from '@/components/ui/form';
import { FieldGroup, SelectField, TextField } from '@/components/shared/form-fields';
import { createLibrary, updateLibrary } from '@/features/library/actions';
import { librarySchema, WEEKDAYS, type LibraryInput } from '@/features/library/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { LibraryRow } from '@/types/database';

export function LibraryForm({
  library,
  staff,
  canEdit,
}: {
  library: LibraryRow | null;
  staff: { id: string; first_name: string; last_name: string | null }[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<LibraryInput>({
    resolver: zodResolver(librarySchema),
    values: {
      library_name: library?.library_name ?? '',
      library_code: library?.library_code ?? '',
      branch: library?.branch ?? '',
      librarian_id: library?.librarian_id ?? null,
      contact_number: library?.contact_number ?? '',
      email: library?.email ?? '',
      working_days: library?.working_days ?? [1, 2, 3, 4, 5, 6],
      opening_time: library?.opening_time?.slice(0, 5) ?? '',
      closing_time: library?.closing_time?.slice(0, 5) ?? '',
      status: library?.status ?? 'active',
    },
  });

  function onSubmit(values: LibraryInput) {
    startTransition(async () => {
      const result = library ? await updateLibrary(library.id, values) : await createLibrary(values);
      handleActionResult(form, result, {
        successMessage: library ? 'Library saved.' : 'Library added.',
      });
      if (result.ok) {
        router.push('/settings/library/libraries');
        router.refresh();
      }
    });
  }

  const staffOptions = staff.map((s) => ({
    value: s.id,
    label: [s.first_name, s.last_name].filter(Boolean).join(' '),
  }));

  const workingDays = form.watch('working_days') ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle>{library ? 'Edit library' : 'Add library'}</CardTitle>
      </CardHeader>
      <CardContent>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" noValidate>
            <FieldGroup columns={2}>
              <TextField
                control={form.control}
                name="library_name"
                label="Library name"
                required
                disabled={!canEdit}
              />
              <TextField
                control={form.control}
                name="library_code"
                label="Library code"
                required
                disabled={!canEdit}
              />
              <TextField control={form.control} name="branch" label="Branch" disabled={!canEdit} />
              <SelectField
                control={form.control}
                name="librarian_id"
                label="Librarian"
                options={staffOptions}
                allowClear
                clearLabel="Not assigned"
                disabled={!canEdit}
              />
              <TextField
                control={form.control}
                name="contact_number"
                label="Contact number"
                type="tel"
                disabled={!canEdit}
              />
              <TextField control={form.control} name="email" label="Email" type="email" disabled={!canEdit} />
              <TextField
                control={form.control}
                name="opening_time"
                label="Opening time"
                type="time"
                disabled={!canEdit}
              />
              <TextField
                control={form.control}
                name="closing_time"
                label="Closing time"
                type="time"
                disabled={!canEdit}
              />
              <SelectField
                control={form.control}
                name="status"
                label="Status"
                options={[
                  { value: 'active', label: 'Active' },
                  { value: 'inactive', label: 'Inactive' },
                ]}
                disabled={!canEdit}
              />
            </FieldGroup>

            <div className="space-y-2">
              <p className="text-sm font-medium">Working days</p>
              <div className="flex flex-wrap gap-3">
                {WEEKDAYS.map((day) => {
                  const checked = workingDays.includes(day.value);
                  return (
                    <div
                      key={day.value}
                      className={cn(
                        'flex items-center gap-2 rounded-md border px-3 py-2 text-sm',
                        !canEdit && 'opacity-60',
                      )}
                    >
                      {/* The chip pairs the tick with its day, it does not wrap
                          it. Radix renders the checkbox as a `<button>`, a
                          button is a labelable element, and a wrapping
                          `<label>` forwards the click back at it — the two
                          re-fire at each other until the main thread stops
                          answering. A sibling `<label htmlFor>` forwards once
                          and still names the tick. */}
                      <Checkbox
                        id={`working-day-${day.value}`}
                        checked={checked}
                        disabled={!canEdit}
                        onCheckedChange={(next) => {
                          const set = new Set(workingDays);
                          if (next) set.add(day.value);
                          else set.delete(day.value);
                          form.setValue('working_days', Array.from(set).sort(), { shouldDirty: true });
                        }}
                      />
                      <label htmlFor={`working-day-${day.value}`}>{day.label}</label>
                    </div>
                  );
                })}
              </div>
            </div>

            {canEdit && (
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => router.push('/settings/library/libraries')}
                  disabled={pending}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={pending}>
                  {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                  {library ? 'Save changes' : 'Add library'}
                </Button>
              </div>
            )}
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}
