import { notFound } from 'next/navigation';

import { can } from '@/features/platform/permissions';
import { getTenant } from '@/features/platform/tenants/queries';
import { requireModule } from '@/lib/platform/auth';

import { DomainForm } from './domain-form';

/**
 * One tenant's vanity host.
 *
 * Previously a "Soon" placeholder, which meant the subdomain chosen during
 * provisioning could never be changed from anywhere in the product.
 */
export default async function TenantDomainsPage({
  params,
}: PageProps<'/master/tenants/[tenantId]/domains'>) {
  const operator = await requireModule('domains', 'view');
  const { tenantId } = await params;

  const tenant = await getTenant(tenantId);
  if (!tenant) notFound();

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold tracking-tight">Domains</h2>
        <p className="text-sm text-muted-foreground">
          Where {tenant.name} is reached. Changing this changes the address staff and parents use —
          the old one stops resolving immediately.
        </p>
      </div>

      <DomainForm
        tenantId={tenant.id}
        subdomain={tenant.subdomain}
        canEdit={can({ role: operator.role }, 'domains', 'edit')}
      />

      <p className="text-xs text-muted-foreground">
        Sign-in does not depend on this. A school with no hostname is reached at the shared address
        and identified by its code, <code>{tenant.code}</code>.
      </p>
    </div>
  );
}
