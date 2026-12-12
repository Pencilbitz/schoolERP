import type { Metadata } from 'next';

import {
  CircleCheck,
  Clock,
  FlaskConical,
  IndianRupee,
  Repeat,
} from '@/components/icons';
import { ConsolePageHeader } from '@/components/console/console-page';
import { StatStrip, type StatItem } from '@/components/console/stat-strip';
import { can } from '@/features/platform/permissions';
import {
  filterSubscriptions,
  listPlanOptions,
  listSubscriptions,
  summariseSubscriptions,
} from '@/features/platform/subscriptions/queries';
import { RENEWAL_WINDOW_DAYS, TRIAL_WINDOW_DAYS } from '@/features/platform/subscriptions/types';
import { requireModule } from '@/lib/platform/auth';
import { formatNumber } from '@/lib/format';

import { SubscriptionsTable } from './subscriptions-table';

export const metadata: Metadata = { title: 'Subscriptions · Console' };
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

export default async function SubscriptionsPage({ searchParams }: PageProps) {
  const operator = await requireModule('subscriptions', 'view');
  const params = await searchParams;
  const access = { role: operator.role };

  const [rows, plans] = await Promise.all([listSubscriptions(), listPlanOptions()]);
  const summary = summariseSubscriptions(rows);

  const filtered = filterSubscriptions(rows, {
    q: one(params.q),
    status: one(params.status),
    plan: one(params.plan),
    cycle: one(params.cycle),
    window: one(params.window),
    sort: one(params.sort),
  });

  const stats: StatItem[] = [
    {
      key: 'mrr',
      label: 'Revenue a month',
      value: compactMoney(summary.mrr),
      hint: `${compactMoney(summary.arr)} a year`,
      icon: IndianRupee,
      tone: 'success',
      href: '/master/subscriptions?sort=mrr',
    },
    {
      key: 'active',
      label: 'Paying',
      value: formatNumber(summary.active + summary.pastDue),
      hint: `${summary.active} up to date · ${summary.pastDue} not paid`,
      icon: CircleCheck,
      tone: 'primary',
      href: '/master/subscriptions?status=active',
    },
    {
      key: 'renewing',
      label: `Renewing in ${RENEWAL_WINDOW_DAYS} days`,
      value: formatNumber(summary.renewingSoon),
      hint: 'Paying schools whose renewal date is close',
      icon: Repeat,
      tone: summary.renewingSoon > 0 ? 'info' : 'neutral',
      href: '/master/subscriptions?window=renewing',
    },
    {
      key: 'trials',
      label: `Trials ending in ${TRIAL_WINDOW_DAYS} days`,
      value: formatNumber(summary.trialsExpiringSoon),
      hint: `${summary.trial} on trial altogether`,
      icon: FlaskConical,
      tone: summary.trialsExpiringSoon > 0 ? 'warning' : 'neutral',
      href: '/master/subscriptions?window=trial_ending',
    },
    {
      key: 'unassigned',
      label: 'Not on a plan',
      value: formatNumber(summary.unassigned),
      hint: 'Nothing has been sold to them yet',
      icon: Clock,
      tone: summary.unassigned > 0 ? 'warning' : 'neutral',
      href: '/master/subscriptions?window=no_plan',
    },
  ];

  const statusOptions = countOptions(
    rows.map((row) => ({ value: row.status, label: row.status.replace(/_/g, ' ') })),
  );
  const planOptions = countOptions(
    rows.map((row) => ({ value: row.planCode ?? 'none', label: row.planName ?? 'No plan' })),
  );

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="subscriptions"
        title="Subscriptions"
        description="See what each school pays and the terms of its plan. Changes to a plan also change which tools the school can open."
      />

      <StatStrip items={stats} module="subscriptions" />

      <SubscriptionsTable
        rows={filtered}
        totalCount={rows.length}
        plans={plans}
        statusOptions={statusOptions}
        planOptions={planOptions}
        canEdit={can(access, 'subscriptions', 'edit')}
        canExport={can(access, 'subscriptions', 'export')}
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
