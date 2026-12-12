'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Form } from '@/components/ui/form';
import { FieldGroup, SwitchField, TextField } from '@/components/shared/form-fields';
import { saveLibraryNotificationSettings } from '@/features/library/actions';
import {
  libraryNotificationSettingsSchema,
  type LibraryNotificationSettingsInput,
} from '@/features/library/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import type { LibraryNotificationSettingsRow } from '@/types/database';

export function NotificationSettingsForm({
  settings,
  canEdit,
}: {
  settings: LibraryNotificationSettingsRow | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<LibraryNotificationSettingsInput>({
    resolver: zodResolver(libraryNotificationSettingsSchema),
    values: {
      due_reminder_enabled: settings?.due_reminder_enabled ?? true,
      due_reminder_lead_days: settings?.due_reminder_lead_days ?? 1,
      overdue_enabled: settings?.overdue_enabled ?? true,
      reservation_ready_enabled: settings?.reservation_ready_enabled ?? true,
      fine_due_enabled: settings?.fine_due_enabled ?? true,
      stock_verification_enabled: settings?.stock_verification_enabled ?? true,
      channel_sms: settings?.channel_sms ?? true,
      channel_whatsapp: settings?.channel_whatsapp ?? true,
      channel_email: settings?.channel_email ?? true,
    },
  });

  function onSubmit(values: LibraryNotificationSettingsInput) {
    startTransition(async () => {
      const result = await saveLibraryNotificationSettings(values);
      handleActionResult(form, result, { successMessage: 'Notification settings saved.' });
      if (result.ok) router.refresh();
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Reminders &amp; channels</CardTitle>
      </CardHeader>
      <CardContent>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" noValidate>
            <FieldGroup title="Which reminders to send" columns={2}>
              <SwitchField control={form.control} name="due_reminder_enabled" label="Due-date reminder" disabled={!canEdit} />
              <TextField
                control={form.control}
                name="due_reminder_lead_days"
                label="Days before due date"
                type="number"
                min={0}
                max={7}
                disabled={!canEdit}
              />
              <SwitchField control={form.control} name="overdue_enabled" label="Overdue notice" disabled={!canEdit} />
              <SwitchField control={form.control} name="reservation_ready_enabled" label="Reservation ready" disabled={!canEdit} />
              <SwitchField control={form.control} name="fine_due_enabled" label="Fine outstanding" disabled={!canEdit} />
              <SwitchField
                control={form.control}
                name="stock_verification_enabled"
                label="Stock verification awaiting approval"
                disabled={!canEdit}
              />
            </FieldGroup>

            <FieldGroup title="Channels" columns={3}>
              <SwitchField control={form.control} name="channel_sms" label="SMS" disabled={!canEdit} />
              <SwitchField control={form.control} name="channel_whatsapp" label="WhatsApp" disabled={!canEdit} />
              <SwitchField control={form.control} name="channel_email" label="Email" disabled={!canEdit} />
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
