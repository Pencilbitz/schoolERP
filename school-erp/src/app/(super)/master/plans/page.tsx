import type { Metadata } from 'next';

import { Building2, IndianRupee, Package, TriangleAlert } from '@/components/icons';
import { ConsolePageHeader } from '@/components/console/console-page';
import { StatStrip, type StatItem } from '@/components/console/stat-strip';
import { filterPlans, listPlans, summarisePlans } from '@/features/platform/plans/queries';
import { can } from '@/features/platform/permissions';
import { requireModule } from '@/lib/platform/auth';
import { formatNumber } from '@/lib/format';

import { PlansManager } from './plans-manager';

export const metadata: Metadata = { title: 'Plans · Console' };
export const dynamic = 'force-dynamic';

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function compactMoney(amount: number): string {
  if (amount >= 10_000_000) return `₹${(amount / 10_000_000).toFixed(2)} Cr`;
  if (amount >= 100_000) return `₹${(amount / 100_000).toFixed(2)} L`;
  if (amount >= 1_000) return `₹${(amount / 1_000).toFixed(1)}k`;
  return `₹${Math.round(amount)}`;
}

export default async function PlansPage({ searchParams }: PageProps) {
  const operator = await requireModule('plans', 'view');
  const params = await searchParams;
  const access = { role: operator.role };

  const plans = await listPlans();
  const summary = await summarisePlans(plans);

  const filtered = filterPlans(plans, {
    q: one(params.q),
    status: one(params.status),
    sort: one(params.sort),
  });

  const stats: StatItem[] = [
    {
      key: 'plans',
      label: 'Plans',
      value: formatNumber(summary.total),
      hint: `${summary.active} live · ${summary.archived} archived`,
      icon: Package,
      tone: 'primary',
      href: '/master/plans',
    },
    {
      key: 'subscribers',
      label: 'Schools on a plan',
      value: formatNumber(summary.subscribers),
      hint: 'Counting every plan, live and retired',
      icon: Building2,
      tone: 'info',
      href: '/master/subscriptions',
    },
    {
      key: 'unassigned',
      label: 'Not on a plan',
      value: formatNumber(summary.unassignedTenants),
      hint: 'Nothing sold to them yet — the schools to call',
      icon: TriangleAlert,
      tone: summary.unassignedTenants > 0 ? 'warning' : 'neutral',
      href: '/master/subscriptions?window=no_plan',
    },
    {
      key: 'mrr',
      label: 'Revenue a month',
      value: compactMoney(summary.mrr),
      hint: 'From schools that are paying',
      icon: IndianRupee,
      tone: 'success',
      href: '/master/subscriptions?sort=mrr',
    },
    {
      key: 'arr',
      label: 'Revenue a year',
      value: compactMoney(summary.mrr * 12),
      hint: 'If every school stayed on today\'s price',
      icon: IndianRupee,
      tone: 'neutral',
    },
  ];

  const statusOptions = [
    { value: 'active', label: 'On sale', count: summary.active },
    { value: 'archived', label: 'Retired', count: summary.archived },
    {
      value: 'unused',
      label: 'Nobody on it',
      count: plans.filter((plan) => plan.subscriberCount === 0).length,
    },
  ];

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="plans"
        title="Plans"
        description="Set the price, limits and tools for a plan. Changes apply to every school on that plan."
      />

      <StatStrip items={stats} module="plans" />

      <PlansManager
        plans={filtered}
        totalCount={plans.length}
        statusOptions={statusOptions}
        canCreate={can(access, 'plans', 'create')}
        canEdit={can(access, 'plans', 'edit')}
        canDelete={can(access, 'plans', 'delete')}
      />
    </div>
  );
}
