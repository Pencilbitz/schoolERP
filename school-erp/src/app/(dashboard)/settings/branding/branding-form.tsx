'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Form } from '@/components/ui/form';
import { FieldGroup, TextField } from '@/components/shared/form-fields';
import { updateBranding } from '@/features/settings/actions';
import { brandingSchema, type BrandingInput } from '@/features/settings/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import type { SchoolBrandingAssets } from '@/types/database';

export function BrandingForm({
  branding,
  canEdit,
}: {
  branding: SchoolBrandingAssets;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<BrandingInput>({
    resolver: zodResolver(brandingSchema),
    values: {
      favicon_url: branding.favicon_url ?? '',
      login_banner_url: branding.login_banner_url ?? '',
      report_header_url: branding.report_header_url ?? '',
      tagline: branding.tagline ?? '',
    },
  });

  function onSubmit(values: BrandingInput) {
    startTransition(async () => {
      const result = await updateBranding(values);
      if (handleActionResult(form, result, { successMessage: 'Branding saved.' })) {
        router.refresh();
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Brand assets</CardTitle>
        <CardDescription>
          Upload images through the school profile screen, or paste a URL you already host. The
          logo itself lives on the school profile.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" noValidate>
            <FieldGroup columns={2}>
              <TextField
                control={form.control}
                name="tagline"
                label="Tagline"
                placeholder="Learning for life"
                description="Shown under the school name on the sign-in screen."
                disabled={!canEdit}
              />
              <TextField
                control={form.control}
                name="favicon_url"
                label="Favicon URL"
                placeholder="https://…/favicon.png"
                disabled={!canEdit}
              />
              <TextField
                control={form.control}
                name="login_banner_url"
                label="Sign-in banner URL"
                placeholder="https://…/banner.jpg"
                description="A wide image shown beside the sign-in form."
                disabled={!canEdit}
              />
              <TextField
                control={form.control}
                name="report_header_url"
                label="Report header URL"
                placeholder="https://…/letterhead.png"
                description="Printed at the top of report cards and letters."
                disabled={!canEdit}
              />
            </FieldGroup>

            {canEdit && (
              <div className="flex justify-end">
                <Button type="submit" disabled={pending}>
                  {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                  Save brand assets
                </Button>
              </div>
            )}
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}
