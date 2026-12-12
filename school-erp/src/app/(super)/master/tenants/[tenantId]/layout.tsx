import Link from 'next/link';
import { notFound } from 'next/navigation';

import { Building2, ExternalLink } from '@/components/icons';
import { StatusPill } from '@/components/console/status-pill';
import { can } from '@/features/platform/permissions';
import { getTenant } from '@/features/platform/tenants/queries';
import { requireModule } from '@/lib/platform/auth';
import { formatDate, formatNumber } from '@/lib/format';
import { TENANT_DOMAIN } from '@/lib/tenant-host';

import { TenantTabs } from './tenant-tabs';

export default async function TenantLayout({
  children,
  params,
}: LayoutProps<'/master/tenants/[tenantId]'>) {
  const operator = await requireModule('tenants', 'view');
  const { tenantId } = await params;
  const tenant = await getTenant(tenantId);
  if (!tenant) notFound();

  const facts = [
    `${formatNumber(tenant.studentCount)} students`,
    `${formatNumber(tenant.staffCount)} staff`,
    `${formatNumber(tenant.userCount)} users`,
    tenant.planName ?? 'No plan',
    `Created ${formatDate(tenant.createdAt)}`,
  ];

  return (
    <div className="space-y-6">
      <header className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <Building2 className="size-5" aria-hidden />
            </span>
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-xl font-semibold tracking-tight">{tenant.name}</h1>
                <StatusPill status={tenant.status} size="sm" />
              </div>
              <p className="text-sm text-muted-foreground">
                {facts.join(' · ')}
              </p>
            </div>
          </div>

          {tenant.subdomain && (
            <Link
              href={`https://${tenant.subdomain}.${TENANT_DOMAIN}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {tenant.subdomain}.{TENANT_DOMAIN}
              <ExternalLink className="size-3.5" aria-hidden />
            </Link>
          )}
        </div>

        <TenantTabs
          tenantId={tenant.id}
          canSeeIntegrations={can({ role: operator.role }, 'integrations', 'view')}
        />
      </header>

      {children}
    </div>
  );
}
