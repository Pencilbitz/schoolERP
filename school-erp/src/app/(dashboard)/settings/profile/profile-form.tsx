'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { BellOff, BellRing, Loader2, Save, UserRound } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Form } from '@/components/ui/form';
import { TextField } from '@/components/shared/form-fields';
import { updateMyProfile } from '@/features/school/actions';
import { myProfileSchema, type MyProfileInput } from '@/features/school/schema';
import { isPushConfigured } from '@/features/communication/push';
import { PushDeviceOptIn } from '@/features/communication/push-opt-in';
import { useTransition } from '@/hooks/use-transition';
import { titleCase } from '@/lib/format';
import { handleActionResult } from '@/lib/forms';
import type { ProfileRow } from '@/types/database';

export function ProfileForm({
  profile,
  email,
  schoolName,
  role,
}: {
  profile: ProfileRow;
  email: string | null;
  schoolName: string;
  role: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<MyProfileInput>({
    resolver: zodResolver(myProfileSchema),
    values: { full_name: profile.full_name ?? '', phone: profile.phone ?? '' },
  });

  function onSubmit(values: MyProfileInput) {
    startTransition(async () => {
      const result = await updateMyProfile(values);
      if (handleActionResult(form, result, { successMessage: 'Profile updated.' })) {
        router.refresh();
      }
    });
  }

  return (
    <Card id="details" className="h-fit scroll-mt-20">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <UserRound className="size-4 text-muted-foreground" aria-hidden />
          Your details
        </CardTitle>
        <CardDescription>
          The name and number the school sees.{' '}
          {email ? `${email} · ` : ''}
          {titleCase(role)} at {schoolName}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <TextField control={form.control} name="full_name" label="Full name" required />
            <TextField control={form.control} name="phone" label="Phone" type="tel" />
            <div className="flex justify-end">
              <Button type="submit" disabled={pending}>
                {pending ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <Save className="size-4" aria-hidden />
                )}
                Save changes
              </Button>
            </div>
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}

/**
 * Push opt-in for this browser, and a test once it is on.
 *
 * The same panel families get on their profile (`PushDeviceOptIn`). This card
 * used to have its own button, which offered "Enable notifications" again to a
 * browser that had already allowed them and had no way to check they arrive.
 */
export function PushCard() {
  const configured = isPushConfigured();

  return (
    <Card className="h-fit">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <BellRing className="size-4 text-muted-foreground" aria-hidden />
          This browser
        </CardTitle>
        <CardDescription>
          Receive school announcements as browser notifications on this device.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {configured ? (
          <PushDeviceOptIn />
        ) : (
          <div className="flex items-start gap-2 rounded-lg border p-3 text-sm text-muted-foreground">
            <BellOff className="mt-0.5 size-4 shrink-0" aria-hidden />
            <p>
              App alerts are not set up here. Set the Firebase environment variables to turn them on.
            </p>
          </div>
        )}

        <Badge variant="outline">One registration per browser</Badge>
      </CardContent>
    </Card>
  );
}
