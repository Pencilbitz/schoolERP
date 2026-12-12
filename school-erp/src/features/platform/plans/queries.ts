import 'server-only';

import { cache } from 'react';

import { listTenants } from '@/features/platform/tenants/queries';
import type {
  PlanFilters,
  PlanRow,
  PlanSummary,
} from '@/features/platform/plans/types';
import { createAdminClient } from '@/lib/supabase/server';

/**
 * The product catalogue, with the commercial reality attached.
 *
 * A plan row on its own says what the vendor *offers*; what an operator needs
 * before touching it is what the offer is currently *carrying* — how many
 * schools are on it and how much revenue moves if it changes. So every plan is
 * enriched from the tenant list rather than shown bare.
 *
 * `listTenants()` is already `cache()`d, so a page rendering both the catalogue
 * and a tenant count pays for the underlying queries once.
 */

/** How much cheaper a year is than twelve months. Null when there is no pair to compare. */
function yearlyDiscount(monthly: number, yearly: number): number | null {
  if (monthly <= 0 || yearly <= 0) return null;
  const twelveMonths = monthly * 12;
  const saving = ((twelveMonths - yearly) / twelveMonths) * 100;
  return Math.round(saving * 10) / 10;
}

function toModuleArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string');
  return [];
}

export const listPlans = cache(async (): Promise<PlanRow[]> => {
  const admin = createAdminClient();

  const [{ data: plans }, tenants] = await Promise.all([
    admin
      .from('subscription_plans')
      .select('*')
      .order('sort_order', { ascending: true })
      .order('price_monthly', { ascending: true }),
    listTenants(),
  ]);

  return (plans ?? []).map((plan) => {
    const subscribers = tenants.filter((tenant) => tenant.planCode === plan.code);
    // Only tenants that are actually paying contribute revenue, exactly as the
    // tenant summary counts it — the two numbers must never disagree.
    const paying = subscribers.filter(
      (tenant) => tenant.status === 'active' || tenant.status === 'past_due',
    );

    return {
      id: plan.id,
      name: plan.name,
      code: plan.code,
      description: plan.description,

      priceMonthly: Number(plan.price_monthly ?? 0),
      priceHalfYearly: Number(plan.price_half_yearly ?? 0),
      priceYearly: Number(plan.price_yearly ?? 0),
      yearlyDiscountPercent: yearlyDiscount(
        Number(plan.price_monthly ?? 0),
        Number(plan.price_yearly ?? 0),
      ),

      maxStudents: plan.max_students,
      maxStaff: plan.max_staff,
      storageQuotaMb: plan.storage_quota_mb,
      smsQuota: plan.sms_quota,
      emailQuota: plan.email_quota,

      modules: toModuleArray(plan.modules),
      isActive: plan.is_active,
      sortOrder: plan.sort_order,
      createdAt: plan.created_at,
      updatedAt: plan.updated_at,

      subscriberCount: subscribers.length,
      payingCount: paying.length,
      trialCount: subscribers.filter((tenant) => tenant.status === 'trial').length,
      mrr: paying.reduce((sum, tenant) => sum + tenant.mrr, 0),
      studentsCovered: subscribers.reduce((sum, tenant) => sum + tenant.studentCount, 0),
    } satisfies PlanRow;
  });
});

export const getPlan = cache(async (id: string): Promise<PlanRow | null> => {
  const plans = await listPlans();
  return plans.find((plan) => plan.id === id) ?? null;
});

export async function summarisePlans(plans: PlanRow[]): Promise<PlanSummary> {
  const tenants = await listTenants();

  return {
    total: plans.length,
    active: plans.filter((plan) => plan.isActive).length,
    archived: plans.filter((plan) => !plan.isActive).length,
    subscribers: plans.reduce((sum, plan) => sum + plan.subscriberCount, 0),
    // Tenants pointing at no plan at all. They are the sales queue, and they are
    // invisible on any per-plan view, which is exactly why they are counted here.
    unassignedTenants: tenants.filter((tenant) => !tenant.planCode).length,
    mrr: plans.reduce((sum, plan) => sum + plan.mrr, 0),
  };
}

export function filterPlans(plans: PlanRow[], filters: PlanFilters): PlanRow[] {
  const query = filters.q?.trim().toLowerCase() ?? '';

  const filtered = plans.filter((plan) => {
    if (filters.status === 'active' && !plan.isActive) return false;
    if (filters.status === 'archived' && plan.isActive) return false;
    if (filters.status === 'unused' && plan.subscriberCount > 0) return false;
    if (query) {
      const haystack = [plan.name, plan.code, plan.description]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });

  return sortPlans(filtered, filters.sort);
}

function sortPlans(plans: PlanRow[], sort: string | undefined): PlanRow[] {
  const rows = [...plans];
  switch (sort) {
    case 'name':
      return rows.sort((a, b) => a.name.localeCompare(b.name));
    case 'price':
      return rows.sort((a, b) => b.priceMonthly - a.priceMonthly);
    case 'subscribers':
      return rows.sort((a, b) => b.subscriberCount - a.subscriberCount);
    case 'mrr':
      return rows.sort((a, b) => b.mrr - a.mrr);
    case 'order':
    default:
      // The catalogue's own order, which is how the tenant-facing upgrade screen
      // will render it — so the console shows the customer's view by default.
      return rows.sort(
        (a, b) => a.sortOrder - b.sortOrder || a.priceMonthly - b.priceMonthly,
      );
  }
}
