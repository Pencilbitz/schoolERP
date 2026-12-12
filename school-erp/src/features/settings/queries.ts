import 'server-only';

import { cache } from 'react';

import { createClient } from '@/lib/supabase/server';
import { getSession } from '@/lib/auth/session';
import type {
  SchoolFeatures,
  SchoolIntegrationStatusRow,
  SchoolSettingsRow,
  SchoolSubscriptionRow,
  SubscriptionPlanRow,
  TenantUsageRow,
} from '@/types/database';

/** The shape used when a tenant has no settings row yet (should not happen — 0010 seeds one). */
const FALLBACK: Omit<SchoolSettingsRow, 'school_id' | 'created_at' | 'updated_at'> = {
  timezone: 'Asia/Kolkata',
  locale: 'en-IN',
  date_format: 'dd/MM/yyyy',
  currency: 'INR',
  currency_symbol: '₹',
  week_start: 1,
  session_start_month: 4,
  theme: {},
  branding: {},
  features: {},
  licensed_modules: null,
  storage_quota_mb: 1024,
  storage_used_mb: 0,
  whatsapp_ticket_menu: true,
};

/**
 * The caller's tenant settings.
 *
 * `cache()` dedupes across a render, so the layout, the header and a settings
 * panel all reading the timezone costs one query.
 */
export const getTenantSettings = cache(async (): Promise<SchoolSettingsRow | null> => {
  const session = await getSession();
  if (!session?.schoolId) return null;

  const supabase = await createClient();
  const { data } = await supabase
    .from('school_settings')
    .select('*')
    .eq('school_id', session.schoolId)
    .maybeSingle();

  if (data) return data;

  // A tenant created before 0010 ran, or a failed seed. Render defaults rather
  // than crashing the settings screen.
  return {
    school_id: session.schoolId,
    created_at: new Date(0).toISOString(),
    updated_at: new Date(0).toISOString(),
    ...FALLBACK,
  };
});

/**
 * Whether an optional module is switched on.
 *
 * Absent means enabled: adding a module to MODULE_CATALOGUE must not silently
 * switch it off for every existing tenant.
 */
export function isFeatureEnabled(features: SchoolFeatures | undefined, key: string): boolean {
  return features?.[key] !== false;
}

/** Integration status without the credentials — safe to hand to a client component. */
export const getIntegrationStatus = cache(
  async (): Promise<SchoolIntegrationStatusRow[]> => {
    const session = await getSession();
    if (!session?.schoolId) return [];

    const supabase = await createClient();
    const { data } = await supabase.from('school_integration_status').select('*');
    return data ?? [];
  },
);

export interface SubscriptionSummary {
  subscription: SchoolSubscriptionRow | null;
  plan: SubscriptionPlanRow | null;
  usage: TenantUsageRow | null;
  plans: SubscriptionPlanRow[];
  /**
   * What the standing entitlements are measured against.
   *
   * Counted the way the PROVIDER'S console counts them — active rows, every
   * academic year — rather than the current year's roll. The figure's whole job
   * on this screen is "how close am I to the ceiling", and a school that reads
   * 75 here while support reads 76 has found a discrepancy, not a nuance. See
   * `features/platform/tenants/queries.ts`, which uses the same two filters.
   */
  students: number;
  staff: number;
}

/** Current plan, this month's usage, the roll it is measured against and the
    upgrade catalogue — in one round trip. */
export const getSubscriptionSummary = cache(async (): Promise<SubscriptionSummary> => {
  const session = await getSession();
  if (!session?.schoolId) {
    return { subscription: null, plan: null, usage: null, plans: [], students: 0, staff: 0 };
  }

  const supabase = await createClient();
  const period = firstOfThisMonth();

  // One wave, not five. Every reader here is independent, and a page that
  // awaits them in sequence pays five round trips to Mumbai for one screen.
  const [subscriptionResult, plansResult, usageResult, studentsResult, staffResult] =
    await Promise.all([
      supabase
        .from('school_subscriptions')
        .select('*')
        .eq('school_id', session.schoolId)
        .maybeSingle(),
      supabase
        .from('subscription_plans')
        .select('*')
        .eq('is_active', true)
        .order('sort_order'),
      supabase
        .from('tenant_usage')
        .select('*')
        .eq('school_id', session.schoolId)
        .eq('period', period)
        .maybeSingle(),
      supabase
        .from('students')
        .select('id', { count: 'exact', head: true })
        .eq('school_id', session.schoolId)
        .eq('status', 'active'),
      supabase
        .from('staff')
        .select('id', { count: 'exact', head: true })
        .eq('school_id', session.schoolId)
        .eq('status', 'active'),
    ]);

  const subscription = subscriptionResult.data ?? null;
  const plans = plansResult.data ?? [];

  return {
    subscription,
    plan: plans.find((p) => p.id === subscription?.plan_id) ?? null,
    usage: usageResult.data ?? null,
    plans,
    // A reader whose role cannot see the roll gets null rather than an error,
    // and a headroom bar drawn at zero is the honest answer for them.
    students: studentsResult.count ?? 0,
    staff: staffResult.count ?? 0,
  };
});

/** `YYYY-MM-01` for the current month, matching `tenant_usage.period`. */
function firstOfThisMonth(): string {
  const now = new Date();
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${now.getUTCFullYear()}-${month}-01`;
}
