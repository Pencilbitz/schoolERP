'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Form } from '@/components/ui/form';
import { FieldGroup, SelectField, SwitchField } from '@/components/shared/form-fields';
import { saveLibraryBarcodeSettings } from '@/features/library/actions';
import {
  LIBRARY_BARCODE_FORMATS,
  LIBRARY_LABEL_SIZE_LABELS,
  LIBRARY_LABEL_SIZES,
  libraryBarcodeSettingsSchema,
  type LibraryBarcodeSettingsInput,
} from '@/features/library/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import type { LibraryBarcodeSettingsRow } from '@/types/database';

export function BarcodeSettingsForm({
  settings,
  canEdit,
}: {
  settings: LibraryBarcodeSettingsRow | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<LibraryBarcodeSettingsInput>({
    resolver: zodResolver(libraryBarcodeSettingsSchema),
    values: {
      barcode_format: settings?.barcode_format ?? 'CODE128',
      qr_enabled: settings?.qr_enabled ?? true,
      label_size: settings?.label_size ?? 'medium',
      show_school_name: settings?.show_school_name ?? true,
      show_book_title: settings?.show_book_title ?? true,
      show_accession_number: settings?.show_accession_number ?? true,
      show_rack_shelf: settings?.show_rack_shelf ?? true,
    },
  });

  function onSubmit(values: LibraryBarcodeSettingsInput) {
    startTransition(async () => {
      const result = await saveLibraryBarcodeSettings(values);
      handleActionResult(form, result, { successMessage: 'Barcode settings saved.' });
      if (result.ok) router.refresh();
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Label settings</CardTitle>
      </CardHeader>
      <CardContent>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" noValidate>
            <FieldGroup columns={2}>
              <SelectField
                control={form.control}
                name="barcode_format"
                label="Barcode format"
                options={LIBRARY_BARCODE_FORMATS.map((f) => ({ value: f, label: f }))}
                disabled={!canEdit}
              />
              <SelectField
                control={form.control}
                name="label_size"
                label="Label size"
                options={LIBRARY_LABEL_SIZES.map((s) => ({ value: s, label: LIBRARY_LABEL_SIZE_LABELS[s] }))}
                disabled={!canEdit}
              />
            </FieldGroup>

            <FieldGroup title="What prints on the label" columns={2}>
              <SwitchField control={form.control} name="qr_enabled" label="Include a QR code" disabled={!canEdit} />
              <SwitchField control={form.control} name="show_school_name" label="School / library name" disabled={!canEdit} />
              <SwitchField control={form.control} name="show_book_title" label="Book title" disabled={!canEdit} />
              <SwitchField control={form.control} name="show_accession_number" label="Accession number" disabled={!canEdit} />
              <SwitchField control={form.control} name="show_rack_shelf" label="Rack / shelf" disabled={!canEdit} />
            </FieldGroup>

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
