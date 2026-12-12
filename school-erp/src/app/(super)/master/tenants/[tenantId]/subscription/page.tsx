import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';

import { ConsoleSection } from '@/components/console/console-page';
import { QuotaMeter } from '@/components/console/quota-meter';
import { StatusPill } from '@/components/console/status-pill';
import { can } from '@/features/platform/permissions';
import { listPlans } from '@/features/platform/plans/queries';
import { moduleLabels } from '@/features/platform/plans/types';
import { getSubscription, listPlanOptions } from '@/features/platform/subscriptions/queries';
import { describeDays } from '@/features/platform/subscriptions/types';
import { getTenant } from '@/features/platform/tenants/queries';
import { requireModule } from '@/lib/platform/auth';
import { formatDate, formatNumber } from '@/lib/format';

import { SubscriptionActions } from './subscription-actions';

export const metadata: Metadata = { title: 'Subscription · Console' };
export const dynamic = 'force-dynamic';

export default async function TenantSubscriptionPage({
  params,
}: {
  params: Promise<{ tenantId: string }>;
}) {
  const operator = await requireModule('tenants', 'view');
  const { tenantId } = await params;

  const [tenant, subscription, planOptions, plans] = await Promise.all([
    getTenant(tenantId),
    getSubscription(tenantId),
    listPlanOptions(),
    listPlans(),
  ]);

  if (!tenant || !subscription) notFound();

  const plan = subscription.planId
    ? (plans.find((row) => row.id === subscription.planId) ?? null)
    : null;

  const paying = subscription.status === 'active' || subscription.status === 'past_due';

  const commercial: [string, string][] = [
    ['Plan', subscription.planName ?? 'No plan assigned'],
    ['Billing cycle', subscription.billingCycle],
    [
      'Amount',
      subscription.amount > 0
        ? `₹${formatNumber(subscription.amount)} per ${subscription.billingCycle === 'yearly' ? 'year' : 'month'}`
        : '—',
    ],
    [
      'Counts as revenue',
      paying && subscription.mrr > 0
        ? `₹${formatNumber(Math.round(subscription.mrr))} per month`
        : 'Not counted — only active and past-due subscriptions are revenue',
    ],
    ['Started', subscription.startedOn ? formatDate(subscription.startedOn) : '—'],
    [
      'Trial ends',
      subscription.trialEndsOn
        ? `${formatDate(subscription.trialEndsOn)} · ${describeDays(subscription.daysToTrialEnd)}`
        : '—',
    ],
    [
      'Renews',
      subscription.renewsOn
        ? `${formatDate(subscription.renewsOn)} · ${describeDays(subscription.daysToRenewal)}`
        : '—',
    ],
    ['Cancelled', subscription.cancelledOn ? formatDate(subscription.cancelledOn) : '—'],
  ];

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="space-y-6 lg:col-span-2">
        <ConsoleSection
          module="subscriptions"
          title="Current subscription"
          description={
            subscription.hasSubscription
              ? undefined
              : 'This school has no subscription yet. Changing the subscription creates one.'
          }
        >
          <div className="space-y-4 rounded-none border bg-card p-4">
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill status={subscription.status} />
              {subscription.planIsActive === false && (
                <span className="rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                  Plan archived — grandfathered
                </span>
              )}
              {!subscription.schoolIsActive && (
                <span className="rounded bg-destructive-subtle px-2 py-0.5 text-xs font-medium text-destructive">
                  School switched off
                </span>
              )}
            </div>

            <dl className="divide-y">
              {commercial.map(([label, value]) => (
                <div key={label} className="flex items-baseline justify-between gap-4 py-2">
                  <dt className="shrink-0 text-sm text-muted-foreground">{label}</dt>
                  <dd className="text-right text-sm font-medium capitalize">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </ConsoleSection>

        <ConsoleSection
          module="subscriptions"
          title="Limits, and how much is used"
          description={
            plan
              ? `Limits come from the ${plan.name} plan. Per-school overrides are not built yet.`
              : 'No plan is assigned, so this school has no limits and no paid features.'
          }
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

        {plan && (
          <ConsoleSection
            module="subscriptions"
            title="Modules unlocked"
            actions={
              can({ role: operator.role }, 'plans', 'view') ? (
                <Link
                  href="/master/plans"
                  className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                >
                  Edit the plan
                </Link>
              ) : undefined
            }
          >
            <div className="flex flex-wrap gap-1.5 rounded-none border bg-card p-4">
              {moduleLabels(plan.modules).map((label) => (
                <span key={label} className="rounded bg-muted px-2 py-1 text-xs">
                  {label}
                </span>
              ))}
            </div>
          </ConsoleSection>
        )}

        {subscription.notes && (
          <ConsoleSection
            module="subscriptions"
            title="Note trail"
            description="This list shows changes to the school’s subscription. Migration P11 will move it to an audit log that cannot be edited."
          >
            <pre className="overflow-x-auto rounded-none border bg-card p-4 font-sans text-sm whitespace-pre-wrap text-muted-foreground">
              {subscription.notes}
            </pre>
          </ConsoleSection>
        )}
      </div>

      <div>
        <ConsoleSection module="subscriptions" title="Actions">
          <SubscriptionActions
            row={subscription}
            plans={planOptions}
            canEdit={can({ role: operator.role }, 'subscriptions', 'edit')}
          />
        </ConsoleSection>
      </div>
    </div>
  );
}
