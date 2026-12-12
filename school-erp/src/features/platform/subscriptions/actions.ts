'use server';

import { revalidatePath } from 'next/cache';

import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requireModule } from '@/lib/platform/auth';
import { createAdminClient } from '@/lib/supabase/server';
import {
  changeSubscriptionSchema,
  extendTrialSchema,
  setSubscriptionStatusSchema,
} from '@/features/platform/subscriptions/schema';
import type { SubscriptionStatus } from '@/features/platform/subscriptions/types';

/**
 * Subscription mutations.
 *
 * Two invariants hold across all of them:
 *
 *  1. **Status and access stay in step.** `deriveStatus()` in the tenant queries
 *     reads a school as suspended if *either* its `is_active` flag is off or its
 *     subscription says suspended. Writing only one of the two would produce a
 *     console that shows "active" while the school is locked out. So every
 *     status write here moves both.
 *  2. **Nothing changes silently.** Each action records why in the subscription's
 *     note trail. That trail is a stopgap: migration P11 introduces the immutable
 *     audit log and P4 the `subscription_events` ledger that makes MRR derivable
 *     rather than recomputed. Until then a dated line in `notes` is the only
 *     durable record, and it is better than none.
 */

function revalidateSubscription(schoolId: string) {
  revalidatePath('/master/subscriptions');
  revalidatePath('/master/plans');
  revalidatePath('/master/tenants');
  revalidatePath(`/master/tenants/${schoolId}`);
  revalidatePath(`/master/tenants/${schoolId}/subscription`);
}

/** Keeps the most recent ~4,000 characters, newest entry first. */
function appendNote(existing: string | null, entry: string | undefined): string | null {
  if (!entry) return existing;
  const stamped = `[${new Date().toISOString().slice(0, 10)}] ${entry}`;
  const combined = existing ? `${stamped}\n${existing}` : stamped;
  return combined.slice(0, 4000);
}

async function readSubscription(schoolId: string) {
  const admin = createAdminClient();
  const { data } = await admin
    .from('school_subscriptions')
    .select('*')
    .eq('school_id', schoolId)
    .maybeSingle();
  return data;
}

/** Suspension is the only status that takes the school's access away. */
async function syncSchoolAccess(schoolId: string, status: SubscriptionStatus) {
  const admin = createAdminClient();
  await admin
    .from('schools')
    .update({ is_active: status !== 'suspended' })
    .eq('id', schoolId);
}

export async function changeSubscription(input: unknown): Promise<ActionResult<null>> {
  const parsed = changeSubscriptionSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('subscriptions', 'edit');
  } catch {
    return fail('You do not have permission to change subscriptions.');
  }

  const values = parsed.data;
  const admin = createAdminClient();
  const existing = await readSubscription(values.schoolId);
  const status = values.status as SubscriptionStatus;

  const { error } = await admin.from('school_subscriptions').upsert(
    {
      school_id: values.schoolId,
      plan_id: values.planId || null,
      status,
      billing_cycle: values.billingCycle,
      amount: values.amount,
      renews_on: values.renewsOn || null,
      trial_ends_on: values.trialEndsOn || null,
      // Cancelling stamps the date; any other status clears a stale one, so a
      // reactivated tenant does not keep reading as cancelled-on-a-past-date.
      cancelled_on:
        status === 'cancelled'
          ? (existing?.cancelled_on ?? new Date().toISOString().slice(0, 10))
          : null,
      notes: appendNote(existing?.notes ?? null, values.note),
    },
    { onConflict: 'school_id' },
  );

  if (error) return failed(error, { action: 'changeSubscription' });

  await syncSchoolAccess(values.schoolId, status);
  revalidateSubscription(values.schoolId);
  return ok(null);
}

export async function extendTrial(input: unknown): Promise<ActionResult<null>> {
  const parsed = extendTrialSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('subscriptions', 'edit');
  } catch {
    return fail('You do not have permission to change subscriptions.');
  }

  const { schoolId, trialEndsOn, note } = parsed.data;
  const admin = createAdminClient();
  const existing = await readSubscription(schoolId);

  const { error } = await admin.from('school_subscriptions').upsert(
    {
      school_id: schoolId,
      // Extending a trial puts the tenant back *on* trial — an expired or
      // past-due row that gets more time is a trial again, not a paying one.
      status: 'trial',
      trial_ends_on: trialEndsOn,
      cancelled_on: null,
      plan_id: existing?.plan_id ?? null,
      billing_cycle: existing?.billing_cycle ?? 'yearly',
      amount: existing?.amount ?? 0,
      notes: appendNote(existing?.notes ?? null, note ?? `Trial extended to ${trialEndsOn}.`),
    },
    { onConflict: 'school_id' },
  );

  if (error) return failed(error, { action: 'extendTrial' });

  await syncSchoolAccess(schoolId, 'trial');
  revalidateSubscription(schoolId);
  return ok(null);
}

export async function setSubscriptionStatus(input: unknown): Promise<ActionResult<null>> {
  const parsed = setSubscriptionStatusSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('subscriptions', 'edit');
  } catch {
    return fail('You do not have permission to change subscriptions.');
  }

  const { schoolId, reason } = parsed.data;
  const status = parsed.data.status as SubscriptionStatus;
  const admin = createAdminClient();
  const existing = await readSubscription(schoolId);

  const { error } = await admin.from('school_subscriptions').upsert(
    {
      school_id: schoolId,
      status,
      plan_id: existing?.plan_id ?? null,
      billing_cycle: existing?.billing_cycle ?? 'yearly',
      amount: existing?.amount ?? 0,
      trial_ends_on: existing?.trial_ends_on ?? null,
      renews_on: existing?.renews_on ?? null,
      cancelled_on:
        status === 'cancelled'
          ? (existing?.cancelled_on ?? new Date().toISOString().slice(0, 10))
          : null,
      notes: appendNote(existing?.notes ?? null, `Status → ${status}: ${reason}`),
    },
    { onConflict: 'school_id' },
  );

  if (error) return failed(error, { action: 'setSubscriptionStatus' });

  await syncSchoolAccess(schoolId, status);
  revalidateSubscription(schoolId);
  return ok(null);
}
