import type { Metadata } from 'next';

import {
  Building2,
  CircleCheck,
  Clock,
  FlaskConical,
  IndianRupee,
} from '@/components/icons';
import { ConsolePageHeader } from '@/components/console/console-page';
import { StatStrip, type StatItem } from '@/components/console/stat-strip';
import {
  filterTenants,
  listTenants,
  summariseTenants,
} from '@/features/platform/tenants/queries';
import { can } from '@/features/platform/permissions';
import { requireModule } from '@/lib/platform/auth';
import { formatNumber } from '@/lib/format';

import { TenantsTable } from './tenants-table';

export const metadata: Metadata = { title: 'Schools · Console' };
export const dynamic = 'force-dynamic';

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Compact money for a KPI tile: ₹38.4L reads better than ₹3,840,000 at a glance. */
function compactMoney(amount: number): string {
  if (amount >= 10_000_000) return `₹${(amount / 10_000_000).toFixed(2)} Cr`;
  if (amount >= 100_000) return `₹${(amount / 100_000).toFixed(2)} L`;
  if (amount >= 1_000) return `₹${(amount / 1_000).toFixed(1)}k`;
  return `₹${Math.round(amount)}`;
}

export default async function TenantsPage({ searchParams }: PageProps) {
  const operator = await requireModule('tenants', 'view');
  const params = await searchParams;
  const access = { role: operator.role };

  const tenants = await listTenants();
  const summary = summariseTenants(tenants);

  const filtered = filterTenants(tenants, {
    q: one(params.q),
    status: one(params.status),
    plan: one(params.plan),
    board: one(params.board),
    sort: one(params.sort),
  });

  const stats: StatItem[] = [
    {
      key: 'total',
      label: 'Schools',
      value: formatNumber(summary.total),
      hint: `${formatNumber(summary.students)} students · ${formatNumber(summary.staff)} staff`,
      icon: Building2,
      tone: 'primary',
      href: '/master/tenants',
    },
    {
      key: 'active',
      label: 'Active',
      value: formatNumber(summary.active),
      hint: summary.total
        ? `${Math.round((summary.active / summary.total) * 100)}% of all schools`
        : undefined,
      icon: CircleCheck,
      tone: 'success',
      href: '/master/tenants?status=active',
    },
    {
      key: 'trial',
      label: 'On trial',
      value: formatNumber(summary.trial),
      hint: 'Trying it before buying',
      icon: FlaskConical,
      tone: 'info',
      href: '/master/tenants?status=trial',
    },
    {
      key: 'attention',
      label: 'Needs attention',
      value: formatNumber(summary.pastDue + summary.suspended),
      hint: `${summary.pastDue} not paid · ${summary.suspended} suspended`,
      icon: Clock,
      tone: summary.pastDue + summary.suspended > 0 ? 'warning' : 'neutral',
      href: '/master/tenants?status=past_due',
    },
    {
      key: 'mrr',
      label: 'Revenue a month',
      value: compactMoney(summary.mrr),
      hint: 'From schools that are paying',
      icon: IndianRupee,
      tone: 'success',
    },
  ];

  // Options are derived from the data, so a filter can never offer a value that
  // matches nothing — and each carries its own count.
  const planOptions = countOptions(
    tenants.map((t) => ({ value: t.planCode ?? 'none', label: t.planName ?? 'No plan' })),
  );
  const boardOptions = countOptions(
    tenants.filter((t) => t.board).map((t) => ({ value: t.board!, label: t.board! })),
  );
  const statusOptions = countOptions(
    tenants.map((t) => ({ value: t.status, label: t.status.replace(/_/g, ' ') })),
  );

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="tenants"
        title="Schools"
        description="Every school using SchoolRadar. Open one to see its plan, its usage and its settings."
      />

      <StatStrip items={stats} module="tenants" />

      <TenantsTable
        rows={filtered}
        totalCount={tenants.length}
        statusOptions={statusOptions}
        planOptions={planOptions}
        boardOptions={boardOptions}
        canCreate={can(access, 'tenants', 'create')}
        canEdit={can(access, 'tenants', 'edit')}
        canExport={can(access, 'tenants', 'export')}
      />
    </div>
  );
}

function countOptions(
  values: { value: string; label: string }[],
): { value: string; label: string; count: number }[] {
  const map = new Map<string, { value: string; label: string; count: number }>();
  for (const item of values) {
    const existing = map.get(item.value);
    if (existing) existing.count += 1;
    else map.set(item.value, { ...item, count: 1 });
  }
  return [...map.values()].sort((a, b) => b.count - a.count);
}
