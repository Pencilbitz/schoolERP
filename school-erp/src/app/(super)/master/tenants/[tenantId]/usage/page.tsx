import { notFound } from 'next/navigation';

import { ConsoleSection } from '@/components/console/console-page';
import { QuotaMeter } from '@/components/console/quota-meter';
import { EmptyState } from '@/components/shared/states';
import { getTenant, getTenantUsageHistory } from '@/features/platform/tenants/queries';
import { requireModule } from '@/lib/platform/auth';
import { formatDate, formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';

export default async function TenantUsagePage({
  params,
}: {
  params: Promise<{ tenantId: string }>;
}) {
  await requireModule('tenants', 'view');
  const { tenantId } = await params;

  const [tenant, history] = await Promise.all([
    getTenant(tenantId),
    getTenantUsageHistory(tenantId),
  ]);
  if (!tenant) notFound();

  const peakStorage = Math.max(1, ...history.map((h) => h.storageMb));
  const peakSms = Math.max(1, ...history.map((h) => h.smsCount));

  return (
    <div className="space-y-6">
      <ConsoleSection
        module="tenants"
        title="Current period"
        description="Against what the school's plan allows."
      >
        <div className="grid gap-5 rounded-none border bg-card p-5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-fill-3">
          <QuotaMeter label="Students" used={tenant.studentCount} limit={tenant.quota?.maxStudents} />
          <QuotaMeter label="Staff" used={tenant.staffCount} limit={tenant.quota?.maxStaff} />
          <QuotaMeter
            label="Storage"
            used={tenant.usage.storageMb}
            limit={tenant.quota?.storageQuotaMb}
            unit="MB"
          />
          <QuotaMeter label="SMS credits" used={tenant.usage.smsCount} limit={tenant.quota?.smsQuota} />
          <QuotaMeter label="Email" used={tenant.usage.emailCount} limit={tenant.quota?.emailQuota} />
          <QuotaMeter label="Push" used={tenant.usage.pushCount} limit={null} />
        </div>
      </ConsoleSection>

      <ConsoleSection
        module="tenants"
        title="History"
        description="One row for each month, written by the school's own usage records as messages are sent."
      >
        {history.length === 0 ? (
          <EmptyState
            title="No metered usage yet"
            description="This school has no recorded messages or stored files for this period."
          />
        ) : (
          <div className="overflow-x-auto rounded-none border bg-card">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left">
                  <Th>Period</Th>
                  <Th align="right">Storage</Th>
                  <Th align="right">SMS credits</Th>
                  <Th align="right">Email</Th>
                  <Th align="right">Push</Th>
                  <Th align="right">Active users</Th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {history.map((row) => (
                  <tr key={row.period} className="hover:bg-surface">
                    <td className="px-4 py-2.5 font-medium whitespace-nowrap">
                      {formatDate(row.period, 'MMM yyyy')}
                    </td>
                    <BarCell value={row.storageMb} peak={peakStorage} suffix=" MB" />
                    <BarCell value={row.smsCount} peak={peakSms} />
                    <td className="px-4 py-2.5 text-right tabular-nums">
                      {formatNumber(row.emailCount)}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">
                      {formatNumber(row.pushCount)}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">
                      {formatNumber(row.activeUsers)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </ConsoleSection>
    </div>
  );
}

function Th({
  children,
  align = 'left',
}: {
  children: React.ReactNode;
  align?: 'left' | 'right';
}) {
  return (
    <th
      className={cn(
        'px-4 py-2.5 text-xs font-medium text-muted-foreground',
        align === 'right' && 'text-right',
      )}
    >
      {children}
    </th>
  );
}

/** A number plus an inline bar — the shape of the trend without a chart library. */
function BarCell({ value, peak, suffix = '' }: { value: number; peak: number; suffix?: string }) {
  return (
    <td className="px-4 py-2.5 text-right">
      <div className="flex items-center justify-end gap-2">
        <div className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-muted sm:block" aria-hidden>
          <div
            className="h-full rounded-full bg-primary/60"
            style={{ width: `${Math.round((value / peak) * 100)}%` }}
          />
        </div>
        <span className="tabular-nums">
          {formatNumber(Math.round(value))}
          {suffix}
        </span>
      </div>
    </td>
  );
}
