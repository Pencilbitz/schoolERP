'use server';

import { revalidatePath } from 'next/cache';

import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requireModule } from '@/lib/platform/auth';
import { createAdminClient } from '@/lib/supabase/server';
import {
  createPlanSchema,
  deletePlanSchema,
  duplicatePlanSchema,
  setPlanActiveSchema,
  updatePlanSchema,
} from '@/features/platform/plans/schema';

/**
 * Catalogue mutations.
 *
 * Every one re-checks the operator's grant server-side; the UI hiding a button
 * is a courtesy, not a control. Migration P4 splits pricing into a versioned
 * price book with grandfathering, at which point editing a price stops rewriting
 * history and starts appending to it — these signatures are already shaped for
 * that, which is why the plan's `code` is immutable here.
 */

function revalidatePlans() {
  revalidatePath('/master/plans');
  revalidatePath('/master/subscriptions');
  revalidatePath('/master/tenants');
}

async function countSubscribers(planId: string): Promise<number> {
  const admin = createAdminClient();
  const { count } = await admin
    .from('school_subscriptions')
    .select('school_id', { count: 'exact', head: true })
    .eq('plan_id', planId);
  return count ?? 0;
}

export async function createPlan(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = createPlanSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('plans', 'create');
  } catch {
    return fail('You do not have permission to create plans.');
  }

  const values = parsed.data;
  const admin = createAdminClient();

  const { data, error } = await admin
    .from('subscription_plans')
    .insert({
      name: values.name,
      code: values.code,
      description: values.description || null,
      price_monthly: values.priceMonthly,
      price_half_yearly: values.priceHalfYearly,
      price_yearly: values.priceYearly,
      max_students: values.maxStudents,
      max_staff: values.maxStaff,
      storage_quota_mb: values.storageQuotaMb,
      sms_quota: values.smsQuota,
      email_quota: values.emailQuota,
      modules: values.modules,
      is_active: values.isActive,
      sort_order: values.sortOrder,
    })
    .select('id')
    .single();

  if (error) {
    if (error.code === '23505') {
      return fail(`A plan named “${values.name}” or coded “${values.code}” already exists.`, {
        code: ['Already in use.'],
      });
    }
    return failed(error, { action: 'createPlan' });
  }

  revalidatePlans();
  return ok({ id: data.id });
}

export async function updatePlan(input: unknown): Promise<ActionResult<null>> {
  const parsed = updatePlanSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('plans', 'edit');
  } catch {
    return fail('You do not have permission to change plans.');
  }

  const values = parsed.data;
  const admin = createAdminClient();

  // `code` is deliberately absent: it is the key every saved filter link and
  // export column uses, so it is set once at creation.
  const { error } = await admin
    .from('subscription_plans')
    .update({
      name: values.name,
      description: values.description || null,
      price_monthly: values.priceMonthly,
      price_half_yearly: values.priceHalfYearly,
      price_yearly: values.priceYearly,
      max_students: values.maxStudents,
      max_staff: values.maxStaff,
      storage_quota_mb: values.storageQuotaMb,
      sms_quota: values.smsQuota,
      email_quota: values.emailQuota,
      modules: values.modules,
      is_active: values.isActive,
      sort_order: values.sortOrder,
    })
    .eq('id', values.id);

  if (error) {
    if (error.code === '23505') {
      return fail(`Another plan is already named “${values.name}”.`, {
        name: ['Already in use.'],
      });
    }
    return failed(error, { action: 'updatePlan' });
  }

  revalidatePlans();
  return ok(null);
}

/**
 * Archive or restore.
 *
 * Archiving removes the plan from the catalogue but leaves every existing
 * subscriber exactly where they are — that is the whole point of a soft state,
 * and it is what makes retiring a price safe.
 */
export async function setPlanActive(input: unknown): Promise<ActionResult<null>> {
  const parsed = setPlanActiveSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('plans', 'edit');
  } catch {
    return fail('You do not have permission to change plans.');
  }

  const admin = createAdminClient();
  const { error } = await admin
    .from('subscription_plans')
    .update({ is_active: parsed.data.isActive })
    .eq('id', parsed.data.id);

  if (error) return failed(error, { action: 'setPlanActive' });

  revalidatePlans();
  return ok(null);
}

/**
 * Copies a plan, including its quotas and entitlements, as a draft.
 *
 * The copy always lands archived: a new price appearing live in the tenant
 * upgrade screen the instant an operator clicks "Duplicate" is not what anybody
 * means by that button.
 */
export async function duplicatePlan(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = duplicatePlanSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('plans', 'create');
  } catch {
    return fail('You do not have permission to create plans.');
  }

  const admin = createAdminClient();

  const { data: source, error: readError } = await admin
    .from('subscription_plans')
    .select('*')
    .eq('id', parsed.data.id)
    .single();

  if (readError || !source) return fail('That plan no longer exists.');

  const { data, error } = await admin
    .from('subscription_plans')
    .insert({
      name: parsed.data.name,
      code: parsed.data.code,
      description: source.description,
      price_monthly: source.price_monthly,
      price_half_yearly: source.price_half_yearly,
      price_yearly: source.price_yearly,
      max_students: source.max_students,
      max_staff: source.max_staff,
      storage_quota_mb: source.storage_quota_mb,
      sms_quota: source.sms_quota,
      email_quota: source.email_quota,
      modules: source.modules,
      is_active: false,
      sort_order: source.sort_order,
    })
    .select('id')
    .single();

  if (error) {
    if (error.code === '23505') {
      return fail('A plan with that name or code already exists.', {
        code: ['Already in use.'],
      });
    }
    return failed(error, { action: 'duplicatePlan' });
  }

  revalidatePlans();
  return ok({ id: data.id });
}

/**
 * Hard delete, allowed only while nothing points at the plan.
 *
 * The foreign key is `on delete set null`, so the database would happily accept
 * this and quietly strand every subscriber on no plan at all. Refusing here is
 * the difference between a guard and a footgun; archiving is the answer for a
 * plan that has ever been sold.
 */
export async function deletePlan(input: unknown): Promise<ActionResult<null>> {
  const parsed = deletePlanSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('plans', 'delete');
  } catch {
    return fail('You do not have permission to delete plans.');
  }

  const subscribers = await countSubscribers(parsed.data.id);
  if (subscribers > 0) {
    return fail(
      `${subscribers} school${subscribers === 1 ? ' is' : 's are'} on this plan. Move them first, or archive the plan instead.`,
    );
  }

  const admin = createAdminClient();
  const { error } = await admin.from('subscription_plans').delete().eq('id', parsed.data.id);
  if (error) return failed(error, { action: 'deletePlan' });

  revalidatePlans();
  return ok(null);
}
