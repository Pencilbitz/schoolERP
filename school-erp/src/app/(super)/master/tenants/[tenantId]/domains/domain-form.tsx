'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Form } from '@/components/ui/form';
import { TextField } from '@/components/shared/form-fields';
import { setTenantDomain } from '@/features/platform/tenants/actions';
import {
  tenantDomainSchema,
  type TenantDomainInput,
} from '@/features/platform/tenants/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import { TENANT_DOMAIN } from '@/lib/tenant-host';

export function DomainForm({
  tenantId,
  subdomain,
  canEdit,
}: {
  tenantId: string;
  subdomain: string | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<TenantDomainInput>({
    resolver: zodResolver(tenantDomainSchema),
    values: { tenantId, subdomain: subdomain ?? '' },
  });

  function onSubmit(values: TenantDomainInput) {
    startTransition(async () => {
      const result = await setTenantDomain(values);
      if (handleActionResult(form, result, { successMessage: 'Hostname updated.' })) {
        router.refresh();
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Vanity hostname</CardTitle>
        <CardDescription>
          Lowercase letters, numbers and hyphens. Clear the field to remove the hostname entirely.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <TextField
              control={form.control}
              name="subdomain"
              label="Subdomain"
              placeholder="greenwood"
              description={`Reached at <name>.${TENANT_DOMAIN}`}
              disabled={!canEdit || pending}
              autoComplete="off"
            />

            {canEdit && (
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Save hostname
              </Button>
            )}
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}
