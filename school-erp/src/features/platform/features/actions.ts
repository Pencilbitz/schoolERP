'use server';

import { revalidatePath } from 'next/cache';

import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requireModule } from '@/lib/platform/auth';
import { createAdminClient } from '@/lib/supabase/server';
import {
  archiveFlagSchema,
  createFlagSchema,
  explainFlagSchema,
  killFlagSchema,
  removeOverrideSchema,
  updateFlagSchema,
  upsertOverrideSchema,
} from '@/features/platform/features/schema';

/**
 * Feature-flag mutations.
 *
 * Every one re-checks the grant. The kill switch especially: it is the action
 * most likely to be reached from a phone at an awkward hour, and "the UI hid
 * the button" is not a control.
 */

function revalidateFeatures() {
  revalidatePath('/master/features');
  // A flag decides what a tenant sees, so the tenant screens are stale too.
  revalidatePath('/master/tenants');
}

function nullIfBlank(value: string | undefined | null): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export async function createFlag(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = createFlagSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  let operator;
  try {
    operator = await requireModule('features', 'create');
  } catch {
    return fail('You do not have permission to create a feature flag.');
  }

  const v = parsed.data;
  const admin = createAdminClient();

  const { data, error } = await admin
    .from('platform_feature_flags')
    .insert({
      key: v.key,
      name: v.name,
      description: nullIfBlank(v.description),
      status: v.status,
      rollout_percent: v.rolloutPercent,
      target_plans: v.targetPlans ?? [],
      created_by: operator.operatorId,
    })
    .select('id')
    .single();

  if (error) {
    return failed(error, { action: 'createFlag', table: 'platform_feature_flags' });
  }

  revalidateFeatures();
  return ok({ id: data.id });
}

export async function updateFlag(input: unknown): Promise<ActionResult<null>> {
  const parsed = updateFlagSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('features', 'edit');
  } catch {
    return fail('You do not have permission to change a feature flag.');
  }

  const v = parsed.data;
  const admin = createAdminClient();

  const { error } = await admin
    .from('platform_feature_flags')
    .update({
      name: v.name,
      description: nullIfBlank(v.description),
      status: v.status,
      rollout_percent: v.rolloutPercent,
      target_plans: v.targetPlans ?? [],
    })
    .eq('id', v.id);

  if (error) return failed(error, { action: 'updateFlag', table: 'platform_feature_flags' });

  revalidateFeatures();
  return ok(null);
}

/**
 * Off, everywhere, now.
 *
 * `status = 'off'` is absolute in the resolver — it is checked before the
 * overrides, before the plans, before the percentage — so this one write turns
 * the feature off for every school including the ones holding an override
 * saying otherwise. That is what makes it a kill switch rather than a setting.
 */
export async function killFlag(input: unknown): Promise<ActionResult<null>> {
  const parsed = killFlagSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('features', 'edit');
  } catch {
    return fail('You do not have permission to change a feature flag.');
  }

  const admin = createAdminClient();
  const { error } = await admin
    .from('platform_feature_flags')
    .update({ status: 'off' })
    .eq('id', parsed.data.id);

  if (error) return failed(error, { action: 'killFlag', table: 'platform_feature_flags' });

  revalidateFeatures();
  return ok(null);
}

export async function archiveFlag(input: unknown): Promise<ActionResult<null>> {
  const parsed = archiveFlagSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('features', 'edit');
  } catch {
    return fail('You do not have permission to archive a feature flag.');
  }

  const admin = createAdminClient();
  const { error } = await admin
    .from('platform_feature_flags')
    .update({ is_archived: parsed.data.archived })
    .eq('id', parsed.data.id);

  if (error) return failed(error, { action: 'archiveFlag', table: 'platform_feature_flags' });

  revalidateFeatures();
  return ok(null);
}

export async function upsertOverride(input: unknown): Promise<ActionResult<null>> {
  const parsed = upsertOverrideSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  let operator;
  try {
    operator = await requireModule('features', 'edit');
  } catch {
    return fail('You do not have permission to override a feature flag.');
  }

  const v = parsed.data;
  const admin = createAdminClient();

  const { error } = await admin
    .from('platform_feature_overrides')
    .upsert(
      {
        flag_id: v.flagId,
        school_id: v.schoolId,
        enabled: v.enabled,
        reason: v.reason,
        expires_on: nullIfBlank(v.expiresOn),
        created_by: operator.operatorId,
      },
      { onConflict: 'flag_id,school_id' },
    );

  if (error) return failed(error, { action: 'upsertOverride', table: 'platform_feature_overrides' });

  revalidateFeatures();
  return ok(null);
}

export async function removeOverride(input: unknown): Promise<ActionResult<null>> {
  const parsed = removeOverrideSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('features', 'edit');
  } catch {
    return fail('You do not have permission to change a feature flag.');
  }

  const admin = createAdminClient();
  const { error } = await admin
    .from('platform_feature_overrides')
    .delete()
    .eq('id', parsed.data.id);

  if (error) return failed(error, { action: 'removeOverride', table: 'platform_feature_overrides' });

  revalidateFeatures();
  return ok(null);
}

/**
 * "Why does this school see this?"
 *
 * Asks the database's own resolver rather than re-deriving the answer, so what
 * the console reports is what the application would actually do — including
 * the branch it took to get there.
 */
export async function explainFlag(
  input: unknown,
): Promise<ActionResult<{ on: boolean; because: string }>> {
  const parsed = explainFlagSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('features', 'view');
  } catch {
    return fail('You do not have permission to read feature flags.');
  }

  const admin = createAdminClient();
  const { data, error } = await admin.rpc('feature_enabled', {
    p_key: parsed.data.key,
    p_school: parsed.data.schoolId ?? null,
  });

  if (error) return failed(error, { action: 'explainFlag', table: 'platform_feature_flags' });

  const verdict = (data ?? {}) as { on?: boolean; because?: string };
  return ok({ on: Boolean(verdict.on), because: verdict.because ?? 'no answer' });
}
