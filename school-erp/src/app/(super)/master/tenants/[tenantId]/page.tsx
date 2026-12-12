import { notFound } from 'next/navigation';
import type { Metadata } from 'next';

import { ConsoleSection } from '@/components/console/console-page';
import { QuotaMeter } from '@/components/console/quota-meter';
import { StatusPill } from '@/components/console/status-pill';
import { getTenant } from '@/features/platform/tenants/queries';
import { requireModule } from '@/lib/platform/auth';
import { formatDate, formatNumber } from '@/lib/format';

export const metadata: Metadata = { title: 'School · Console' };

export default async function TenantOverviewPage({
  params,
}: {
  params: Promise<{ tenantId: string }>;
}) {
  await requireModule('tenants', 'view');
  const { tenantId } = await params;
  const tenant = await getTenant(tenantId);
  if (!tenant) notFound();

  const identity: [string, string][] = [
    ['School code', tenant.code],
    ['Subdomain', tenant.subdomain ?? 'Not set'],
    ['Board', tenant.board ?? '—'],
    ['Created', formatDate(tenant.createdAt)],
  ];

  const commercial: [string, string][] = [
    ['Plan', tenant.planName ?? 'No plan assigned'],
    ['Billing cycle', tenant.billingCycle ?? '—'],
    [
      'Monthly value',
      tenant.mrr > 0 ? `₹${formatNumber(Math.round(tenant.mrr))}` : '—',
    ],
    ['Trial ends', tenant.trialEndsOn ? formatDate(tenant.trialEndsOn) : '—'],
    ['Renews', tenant.renewsOn ? formatDate(tenant.renewsOn) : '—'],
  ];

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="space-y-6 lg:col-span-2">
        <ConsoleSection module="tenants" title="Identity">
          <FactCard rows={identity} />
        </ConsoleSection>

        <ConsoleSection
          module="tenants"
          title="Usage this month"
          description="Counts come from the school's own usage records. Storage is billed on the monthly peak."
        >
          <div className="grid gap-5 rounded-none border bg-card p-5 sm:grid-cols-2">
            <QuotaMeter
              label="Students"
              used={tenant.studentCount}
              limit={tenant.quota?.maxStudents}
            />
            <QuotaMeter label="Staff" used={tenant.staffCount} limit={tenant.quota?.maxStaff} />
            <QuotaMeter
              label="Storage"
              used={tenant.usage.storageMb}
              limit={tenant.quota?.storageQuotaMb}
              unit="MB"
            />
            <QuotaMeter
              label="SMS credits"
              used={tenant.usage.smsCount}
              limit={tenant.quota?.smsQuota}
              hint="Resets on the 1st"
            />
            <QuotaMeter
              label="Email"
              used={tenant.usage.emailCount}
              limit={tenant.quota?.emailQuota}
              hint="Resets on the 1st"
            />
            <QuotaMeter label="Push" used={tenant.usage.pushCount} limit={null} />
          </div>
        </ConsoleSection>
      </div>

      <div className="space-y-6">
        <ConsoleSection module="tenants" title="Commercial">
          <FactCard rows={commercial} />
        </ConsoleSection>

        <ConsoleSection module="tenants" title="Status">
          <div className="space-y-3 rounded-none border bg-card p-4">
            <StatusPill status={tenant.status} />
            <p className="text-sm text-muted-foreground">
              {STATUS_EXPLANATION[tenant.status] ?? 'No additional detail.'}
            </p>
            <p className="text-xs text-muted-foreground">
              Derived from the tenant&rsquo;s active flag and its subscription row. The explicit
              lifecycle column arrives with migration P3.
            </p>
          </div>
        </ConsoleSection>
      </div>
    </div>
  );
}

const STATUS_EXPLANATION: Record<string, string> = {
  active: 'Paying and fully operational.',
  trial: 'Evaluating. No invoice has been raised yet.',
  past_due: 'An invoice is overdue. The school still has full access, with a banner.',
  suspended: 'The app is read-only for this school until it is reinstated.',
  expired: 'The trial ended without converting. Data is retained.',
  cancelled: 'The subscription was cancelled. Access ends at the period end.',
};

function FactCard({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="divide-y rounded-none border bg-card">
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-baseline justify-between gap-4 px-4 py-2.5">
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className="truncate text-sm font-medium capitalize">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
