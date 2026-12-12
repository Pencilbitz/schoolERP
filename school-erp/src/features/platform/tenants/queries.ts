import 'server-only';

import { cache } from 'react';

import { publicStorageUrl } from '@/lib/storage/public';
import { createAdminClient } from '@/lib/supabase/server';
import type {
  TenantFilters,
  TenantRow,
  TenantStatus,
  TenantSummary,
} from '@/features/platform/tenants/types';

/**
 * Cross-tenant reads deliberately bypass RLS: the console is the one place
 * allowed to see every tenant at once. Migration P1 moves this behind
 * `platform.is_operator()`; until then the service-role client plus the
 * `requireModule()` guard on every route is the boundary.
 *
 * Every function here is `cache()`d, so a page that renders a stat strip, a
 * table and a command palette issues one set of queries, not three.
 */

/**
 * Derives the lifecycle status the console displays.
 *
 * `schools.status` arrives with migration P3. Until then the honest answer is a
 * function of the two facts we actually have — the `is_active` flag and the
 * subscription row — rather than a column that does not exist yet. When P3
 * lands, this collapses to `school.status` and the call sites do not change.
 */
function deriveStatus(
  isActive: boolean,
  subscriptionStatus: string | null,
  trialEndsOn: string | null,
): TenantStatus {
  if (!isActive) return 'suspended';

  switch (subscriptionStatus) {
    case 'suspended':
      return 'suspended';
    case 'past_due':
      return 'past_due';
    case 'cancelled':
      return 'cancelled';
    case 'trial': {
      const expired = trialEndsOn ? new Date(trialEndsOn) < new Date() : false;
      return expired ? 'expired' : 'trial';
    }
    case 'active':
      return 'active';
    default:
      // No subscription row at all — the tenant exists but was never sold
      // anything. Treated as a trial so it shows up in the sales queue rather
      // than silently counting as revenue.
      return 'trial';
  }
}

/** Normalises any billing cycle to a monthly figure so tenants compare. */
function monthlyValue(amount: number | null, cycle: string | null): number {
  const value = amount ?? 0;
  if (value <= 0) return 0;
  return cycle === 'yearly' ? value / 12 : value;
}

function countBySchool(rows: { school_id: string | null }[] | null): Map<string, number> {
  const map = new Map<string, number>();
  for (const row of rows ?? []) {
    if (!row.school_id) continue;
    map.set(row.school_id, (map.get(row.school_id) ?? 0) + 1);
  }
  return map;
}

export const listTenants = cache(async (): Promise<TenantRow[]> => {
  const admin = createAdminClient();
  const period = new Date();
  period.setUTCDate(1);
  const periodStart = period.toISOString().slice(0, 10);

  const [
    { data: schools },
    { data: subscriptions },
    { data: plans },
    { data: usage },
    { data: profiles },
    { data: students },
    { data: staff },
  ] = await Promise.all([
    admin
      .from('schools')
      .select('id, name, code, board, subdomain, logo_url, is_active, created_at')
      .order('created_at', { ascending: false }),
    admin
      .from('school_subscriptions')
      .select('school_id, plan_id, status, billing_cycle, amount, trial_ends_on, renews_on'),
    admin
      .from('subscription_plans')
      .select('id, name, code, max_students, max_staff, storage_quota_mb, sms_quota, email_quota'),
    admin
      .from('tenant_usage')
      .select('school_id, storage_mb, sms_count, email_count, push_count')
      .eq('period', periodStart),
    admin.from('profiles').select('school_id'),
    admin.from('students').select('school_id').eq('status', 'active'),
    admin.from('staff').select('school_id').eq('status', 'active'),
  ]);

  const subscriptionBySchool = new Map((subscriptions ?? []).map((s) => [s.school_id, s]));
  const planById = new Map((plans ?? []).map((p) => [p.id, p]));
  const usageBySchool = new Map((usage ?? []).map((u) => [u.school_id, u]));
  const userCounts = countBySchool(profiles);
  const studentCounts = countBySchool(students);
  const staffCounts = countBySchool(staff);

  return (schools ?? []).map((school) => {
    const subscription = subscriptionBySchool.get(school.id) ?? null;
    const plan = subscription?.plan_id ? (planById.get(subscription.plan_id) ?? null) : null;
    const tenantUsage = usageBySchool.get(school.id);

    return {
      id: school.id,
      name: school.name,
      code: school.code,
      board: school.board,
      subdomain: school.subdomain ?? null,
      logoUrl: publicStorageUrl('logos', school.logo_url),
      isActive: school.is_active,
      status: deriveStatus(
        school.is_active,
        subscription?.status ?? null,
        subscription?.trial_ends_on ?? null,
      ),
      createdAt: school.created_at,

      planName: plan?.name ?? null,
      planCode: plan?.code ?? null,
      billingCycle: (subscription?.billing_cycle as 'monthly' | 'yearly' | undefined) ?? null,
      mrr: monthlyValue(subscription?.amount ?? null, subscription?.billing_cycle ?? null),
      subscriptionAmount: subscription?.amount ?? 0,
      trialEndsOn: subscription?.trial_ends_on ?? null,
      renewsOn: subscription?.renews_on ?? null,

      studentCount: studentCounts.get(school.id) ?? 0,
      staffCount: staffCounts.get(school.id) ?? 0,
      userCount: userCounts.get(school.id) ?? 0,
      usage: {
        storageMb: Number(tenantUsage?.storage_mb ?? 0),
        smsCount: tenantUsage?.sms_count ?? 0,
        emailCount: tenantUsage?.email_count ?? 0,
        pushCount: tenantUsage?.push_count ?? 0,
      },
      quota: plan
        ? {
            maxStudents: plan.max_students,
            maxStaff: plan.max_staff,
            storageQuotaMb: plan.storage_quota_mb,
            smsQuota: plan.sms_quota,
            emailQuota: plan.email_quota,
          }
        : null,
    } satisfies TenantRow;
  });
});

export const getTenant = cache(async (id: string): Promise<TenantRow | null> => {
  const tenants = await listTenants();
  return tenants.find((tenant) => tenant.id === id) ?? null;
});

export interface UsagePeriod {
  period: string;
  storageMb: number;
  smsCount: number;
  emailCount: number;
  pushCount: number;
  activeUsers: number;
}

/** Metered usage by month, newest first. Empty until the tenant sends anything. */
export const getTenantUsageHistory = cache(
  async (tenantId: string, months = 12): Promise<UsagePeriod[]> => {
    const admin = createAdminClient();
    const { data } = await admin
      .from('tenant_usage')
      .select('period, storage_mb, sms_count, email_count, push_count, active_users')
      .eq('school_id', tenantId)
      .order('period', { ascending: false })
      .limit(months);

    return (data ?? []).map((row) => ({
      period: row.period,
      storageMb: Number(row.storage_mb ?? 0),
      smsCount: row.sms_count ?? 0,
      emailCount: row.email_count ?? 0,
      pushCount: row.push_count ?? 0,
      activeUsers: row.active_users ?? 0,
    }));
  },
);

export interface TenantUser {
  id: string;
  fullName: string | null;
  email: string | null;
  phone: string | null;
  role: string;
  roleName: string | null;
  isActive: boolean;
  createdAt: string;
}

/**
 * The tenant's own users. Personal data, so the route that renders this must
 * hold `tenant_pii` — and once P3 lands, reading it writes an access-log row.
 */
export const getTenantUsers = cache(async (tenantId: string): Promise<TenantUser[]> => {
  const admin = createAdminClient();

  const [{ data: profiles }, { data: roles }] = await Promise.all([
    admin
      .from('profiles')
      .select('id, full_name, email, phone, role, role_id, is_active, created_at')
      .eq('school_id', tenantId)
      .order('created_at', { ascending: false }),
    admin.from('roles').select('id, name').eq('school_id', tenantId),
  ]);

  const roleById = new Map((roles ?? []).map((role) => [role.id, role.name]));

  return (profiles ?? []).map((profile) => ({
    id: profile.id,
    fullName: profile.full_name,
    email: profile.email,
    phone: profile.phone,
    role: profile.role,
    roleName: profile.role_id ? (roleById.get(profile.role_id) ?? null) : null,
    isActive: profile.is_active,
    createdAt: profile.created_at,
  }));
});

export function summariseTenants(tenants: TenantRow[]): TenantSummary {
  return tenants.reduce<TenantSummary>(
    (acc, tenant) => ({
      total: acc.total + 1,
      active: acc.active + (tenant.status === 'active' ? 1 : 0),
      trial: acc.trial + (tenant.status === 'trial' ? 1 : 0),
      pastDue: acc.pastDue + (tenant.status === 'past_due' ? 1 : 0),
      suspended:
        acc.suspended + (tenant.status === 'suspended' || tenant.status === 'cancelled' ? 1 : 0),
      // Only tenants that are actually paying contribute to MRR. A trial or a
      // suspended school with an amount on its row is not revenue.
      mrr: acc.mrr + (tenant.status === 'active' || tenant.status === 'past_due' ? tenant.mrr : 0),
      students: acc.students + tenant.studentCount,
      staff: acc.staff + tenant.staffCount,
      users: acc.users + tenant.userCount,
      storageMb: acc.storageMb + tenant.usage.storageMb,
    }),
    {
      total: 0,
      active: 0,
      trial: 0,
      pastDue: 0,
      suspended: 0,
      mrr: 0,
      students: 0,
      staff: 0,
      users: 0,
      storageMb: 0,
    },
  );
}

/** Server-side filtering, so the browser only ever receives the visible page. */
export function filterTenants(tenants: TenantRow[], filters: TenantFilters): TenantRow[] {
  const query = filters.q?.trim().toLowerCase() ?? '';

  const filtered = tenants.filter((tenant) => {
    if (filters.status && filters.status !== 'all' && tenant.status !== filters.status) return false;
    if (filters.plan && filters.plan !== 'all') {
      const planKey = tenant.planCode ?? 'none';
      if (planKey !== filters.plan) return false;
    }
    if (filters.board && filters.board !== 'all' && (tenant.board ?? '—') !== filters.board) {
      return false;
    }
    if (query) {
      const haystack = [tenant.name, tenant.code, tenant.subdomain, tenant.board]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });

  return sortTenants(filtered, filters.sort);
}

function sortTenants(tenants: TenantRow[], sort: string | undefined): TenantRow[] {
  const rows = [...tenants];
  switch (sort) {
    case 'name':
      return rows.sort((a, b) => a.name.localeCompare(b.name));
    case 'students':
      return rows.sort((a, b) => b.studentCount - a.studentCount);
    case 'mrr':
      return rows.sort((a, b) => b.mrr - a.mrr);
    case 'oldest':
      return rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    case 'newest':
    default:
      return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
}
