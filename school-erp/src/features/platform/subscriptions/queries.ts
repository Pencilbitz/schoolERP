import 'server-only';

import { cache } from 'react';

import {
  daysUntil,
  monthlyValue,
  RENEWAL_WINDOW_DAYS,
  TRIAL_WINDOW_DAYS,
  type BillingCycle,
  type PlanOption,
  type SubscriptionFilters,
  type SubscriptionRow,
  type SubscriptionStatus,
  type SubscriptionSummary,
} from '@/features/platform/subscriptions/types';
import { createAdminClient } from '@/lib/supabase/server';

/**
 * Every tenant's commercial state in one list.
 *
 * Deliberately driven from `schools` rather than `school_subscriptions`: a
 * tenant with no subscription row is not an absence to be filtered out, it is
 * the single most actionable row on the screen. Those tenants appear here with
 * `hasSubscription: false` and land in the "No plan" view.
 */

export const listSubscriptions = cache(async (): Promise<SubscriptionRow[]> => {
  const admin = createAdminClient();

  const [{ data: schools }, { data: subscriptions }, { data: plans }, { data: students }] =
    await Promise.all([
      admin
        .from('schools')
        .select('id, name, code, subdomain, is_active, created_at')
        .order('name', { ascending: true }),
      admin.from('school_subscriptions').select('*'),
      admin.from('subscription_plans').select('id, name, code, is_active'),
      admin.from('students').select('school_id').eq('status', 'active'),
    ]);

  const subscriptionBySchool = new Map((subscriptions ?? []).map((row) => [row.school_id, row]));
  const planById = new Map((plans ?? []).map((plan) => [plan.id, plan]));

  const studentCounts = new Map<string, number>();
  for (const student of students ?? []) {
    if (!student.school_id) continue;
    studentCounts.set(student.school_id, (studentCounts.get(student.school_id) ?? 0) + 1);
  }

  return (schools ?? []).map((school) => {
    const subscription = subscriptionBySchool.get(school.id) ?? null;
    const plan = subscription?.plan_id ? (planById.get(subscription.plan_id) ?? null) : null;
    const cycle = (subscription?.billing_cycle as BillingCycle | undefined) ?? 'yearly';
    const amount = Number(subscription?.amount ?? 0);

    return {
      schoolId: school.id,
      schoolName: school.name,
      schoolCode: school.code,
      subdomain: school.subdomain ?? null,
      schoolIsActive: school.is_active,

      planId: subscription?.plan_id ?? null,
      planName: plan?.name ?? null,
      planCode: plan?.code ?? null,
      planIsActive: plan?.is_active ?? null,

      hasSubscription: subscription !== null,
      // No row means nothing has been sold yet, which is a trial in every sense
      // that matters here — it is certainly not revenue.
      status: (subscription?.status as SubscriptionStatus | undefined) ?? 'trial',
      billingCycle: cycle,
      startedOn: subscription?.started_on ?? null,
      trialEndsOn: subscription?.trial_ends_on ?? null,
      renewsOn: subscription?.renews_on ?? null,
      cancelledOn: subscription?.cancelled_on ?? null,
      notes: subscription?.notes ?? null,

      amount,
      mrr: monthlyValue(amount, cycle),

      studentCount: studentCounts.get(school.id) ?? 0,
      daysToRenewal: daysUntil(subscription?.renews_on ?? null),
      daysToTrialEnd: daysUntil(subscription?.trial_ends_on ?? null),
    } satisfies SubscriptionRow;
  });
});

export const getSubscription = cache(
  async (schoolId: string): Promise<SubscriptionRow | null> => {
    const rows = await listSubscriptions();
    return rows.find((row) => row.schoolId === schoolId) ?? null;
  },
);

/** The catalogue, for a change-plan dialog. Archived plans come last. */
export const listPlanOptions = cache(async (): Promise<PlanOption[]> => {
  const admin = createAdminClient();
  const { data } = await admin
    .from('subscription_plans')
    .select('id, name, code, price_monthly, price_half_yearly, price_yearly, is_active')
    .order('sort_order', { ascending: true });

  return (data ?? [])
    .map((plan) => ({
      id: plan.id,
      name: plan.name,
      code: plan.code,
      priceMonthly: Number(plan.price_monthly ?? 0),
      priceHalfYearly: Number(plan.price_half_yearly ?? 0),
      priceYearly: Number(plan.price_yearly ?? 0),
      isActive: plan.is_active,
    }))
    .sort((a, b) => Number(b.isActive) - Number(a.isActive));
});

export function summariseSubscriptions(rows: SubscriptionRow[]): SubscriptionSummary {
  const summary = rows.reduce<SubscriptionSummary>(
    (acc, row) => {
      const paying = row.status === 'active' || row.status === 'past_due';

      return {
        total: acc.total + 1,
        active: acc.active + (row.status === 'active' ? 1 : 0),
        trial: acc.trial + (row.status === 'trial' ? 1 : 0),
        pastDue: acc.pastDue + (row.status === 'past_due' ? 1 : 0),
        suspended: acc.suspended + (row.status === 'suspended' ? 1 : 0),
        cancelled: acc.cancelled + (row.status === 'cancelled' ? 1 : 0),
        unassigned: acc.unassigned + (row.planId ? 0 : 1),
        // Only money that is actually being collected. A trial or a cancelled
        // subscription carrying an amount is a quote, not revenue.
        mrr: acc.mrr + (paying ? row.mrr : 0),
        arr: 0,
        renewingSoon:
          acc.renewingSoon +
          (paying &&
          row.daysToRenewal !== null &&
          row.daysToRenewal >= 0 &&
          row.daysToRenewal <= RENEWAL_WINDOW_DAYS
            ? 1
            : 0),
        trialsExpiringSoon:
          acc.trialsExpiringSoon +
          (row.status === 'trial' &&
          row.daysToTrialEnd !== null &&
          row.daysToTrialEnd <= TRIAL_WINDOW_DAYS
            ? 1
            : 0),
      };
    },
    {
      total: 0,
      active: 0,
      trial: 0,
      pastDue: 0,
      suspended: 0,
      cancelled: 0,
      unassigned: 0,
      mrr: 0,
      arr: 0,
      renewingSoon: 0,
      trialsExpiringSoon: 0,
    },
  );

  return { ...summary, arr: summary.mrr * 12 };
}

export function filterSubscriptions(
  rows: SubscriptionRow[],
  filters: SubscriptionFilters,
): SubscriptionRow[] {
  const query = filters.q?.trim().toLowerCase() ?? '';

  const filtered = rows.filter((row) => {
    if (filters.status && filters.status !== 'all' && row.status !== filters.status) return false;
    if (filters.plan && filters.plan !== 'all' && (row.planCode ?? 'none') !== filters.plan) {
      return false;
    }
    if (filters.cycle && filters.cycle !== 'all' && row.billingCycle !== filters.cycle) return false;

    switch (filters.window) {
      case 'renewing':
        if (
          row.daysToRenewal === null ||
          row.daysToRenewal < 0 ||
          row.daysToRenewal > RENEWAL_WINDOW_DAYS
        ) {
          return false;
        }
        break;
      case 'trial_ending':
        if (
          row.status !== 'trial' ||
          row.daysToTrialEnd === null ||
          row.daysToTrialEnd > TRIAL_WINDOW_DAYS
        ) {
          return false;
        }
        break;
      case 'overdue_renewal':
        if (row.daysToRenewal === null || row.daysToRenewal >= 0) return false;
        break;
      case 'no_plan':
        if (row.planId) return false;
        break;
      default:
        break;
    }

    if (query) {
      const haystack = [row.schoolName, row.schoolCode, row.subdomain, row.planName, row.notes]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });

  return sortSubscriptions(filtered, filters.sort);
}

function sortSubscriptions(
  rows: SubscriptionRow[],
  sort: string | undefined,
): SubscriptionRow[] {
  const list = [...rows];

  switch (sort) {
    case 'name':
      return list.sort((a, b) => a.schoolName.localeCompare(b.schoolName));
    case 'mrr':
      return list.sort((a, b) => b.mrr - a.mrr);
    case 'students':
      return list.sort((a, b) => b.studentCount - a.studentCount);
    case 'trial_end':
      return list.sort((a, b) => nullsLast(a.daysToTrialEnd) - nullsLast(b.daysToTrialEnd));
    case 'renewal':
    default:
      // Soonest renewal first, so the top of the list is the work to do today.
      // Rows with no renewal date sink rather than sorting as "overdue".
      return list.sort((a, b) => nullsLast(a.daysToRenewal) - nullsLast(b.daysToRenewal));
  }
}

function nullsLast(value: number | null): number {
  return value === null ? Number.MAX_SAFE_INTEGER : value;
}
