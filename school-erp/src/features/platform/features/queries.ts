import 'server-only';

import { createHash } from 'node:crypto';

import { createAdminClient } from '@/lib/supabase/server';
import { flagReach, type FeatureFlag, type FeatureOverride } from '@/features/platform/features/types';

/**
 * Feature flags, with how far each one actually reaches.
 *
 * The reach figure is the reason this is not a plain `select`: a switch set to
 * "30% rollout" tells an operator nothing about whether that is four schools
 * or four hundred, and the number they need before flipping it is the one the
 * resolver would arrive at.
 */

/**
 * The same bucket `feature_enabled` computes, in Node.
 *
 * `md5(school || ':' || key)`, first 8 hex characters, mod 100 — character for
 * character what the SQL does. Salting by the flag key is what stops the same
 * unlucky tenth of tenants being the guinea pig for every rollout at once, and
 * getting the salt wrong here would make the console's preview disagree with
 * what schools actually see.
 */
function bucket(schoolId: string, key: string): number {
  const hex = createHash('md5').update(`${schoolId}:${key}`).digest('hex').slice(0, 8);
  /*
    `parseInt` on 8 hex characters, not BigInt: the value is at most 2^32-1,
    which is exact in a double, and the tsconfig target predates BigInt
    literals. The SQL casts the same 8 characters to `bit(32)::bigint`, so both
    sides take the modulus of the same 32-bit number.
  */
  return parseInt(hex, 16) % 100;
}

export async function listFeatureFlags(): Promise<FeatureFlag[]> {
  const admin = createAdminClient();

  const [{ data: flags }, { data: overrides }, { data: schools }, { data: subs }, { data: plans }] =
    await Promise.all([
      admin
        .from('platform_feature_flags')
        .select('*')
        .order('is_archived', { ascending: true })
        .order('key', { ascending: true }),
      admin.from('platform_feature_overrides').select('*'),
      admin.from('schools').select('id, name, code, is_active'),
      admin.from('school_subscriptions').select('school_id, plan_id'),
      admin.from('subscription_plans').select('id, code'),
    ]);

  const schoolById = new Map((schools ?? []).map((s) => [s.id, s]));
  const planById = new Map((plans ?? []).map((p) => [p.id, p.code]));
  const planBySchool = new Map(
    (subs ?? []).map((s) => [s.school_id, s.plan_id ? (planById.get(s.plan_id) ?? null) : null]),
  );

  const live = (schools ?? [])
    .filter((s) => s.is_active)
    .map((s) => ({ id: s.id, planCode: planBySchool.get(s.id) ?? null }));

  const today = new Date().toISOString().slice(0, 10);

  const byFlag = new Map<string, FeatureOverride[]>();
  for (const o of overrides ?? []) {
    const school = schoolById.get(o.school_id);
    const list = byFlag.get(o.flag_id) ?? [];
    list.push({
      id: o.id,
      schoolId: o.school_id,
      schoolName: school?.name ?? 'Unknown school',
      schoolCode: school?.code ?? null,
      enabled: o.enabled,
      reason: o.reason,
      expiresOn: o.expires_on,
      lapsed: Boolean(o.expires_on && o.expires_on < today),
      createdAt: o.created_at,
    });
    byFlag.set(o.flag_id, list);
  }

  return (flags ?? []).map((f) => {
    const flagOverrides = byFlag.get(f.id) ?? [];
    return {
      id: f.id,
      key: f.key,
      name: f.name,
      description: f.description,
      status: f.status,
      rolloutPercent: f.rollout_percent,
      targetPlans: f.target_plans ?? [],
      lastReadAt: f.last_read_at,
      isArchived: f.is_archived,
      overrides: flagOverrides.sort((a, b) => a.schoolName.localeCompare(b.schoolName)),
      reach: flagReach(
        {
          status: f.status,
          rolloutPercent: f.rollout_percent,
          targetPlans: f.target_plans ?? [],
        },
        flagOverrides,
        live,
        (schoolId) => bucket(schoolId, f.key),
      ),
      createdAt: f.created_at,
      updatedAt: f.updated_at,
    };
  });
}

/** How many live schools there are, as the denominator for every reach figure. */
export async function countLiveSchools(): Promise<number> {
  const admin = createAdminClient();
  const { count } = await admin
    .from('schools')
    .select('id', { count: 'exact', head: true })
    .eq('is_active', true);
  return count ?? 0;
}

/** Plan codes a flag can target, for the picker. */
export async function listPlanCodes(): Promise<{ code: string; name: string }[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from('subscription_plans')
    .select('code, name')
    .order('sort_order', { ascending: true });
  return (data ?? []).map((p) => ({ code: p.code, name: p.name }));
}

/** Schools, for the override picker. */
export async function listSchoolOptions(): Promise<{ id: string; label: string }[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from('schools')
    .select('id, name, code')
    .eq('is_active', true)
    .order('name', { ascending: true });
  return (data ?? []).map((s) => ({ id: s.id, label: s.code ? `${s.name} (${s.code})` : s.name }));
}
