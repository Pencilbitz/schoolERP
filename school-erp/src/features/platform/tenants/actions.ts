'use server';

import { revalidatePath } from 'next/cache';

import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requireModule } from '@/lib/platform/auth';
import { createAdminClient } from '@/lib/supabase/server';
import { addTenantDomain, removeTenantDomain, tenantHostFor } from '@/lib/vercel-domains';
import {
  bulkTenantStatusSchema,
  provisionTenantSchema,
  setTenantActiveSchema,
  tenantDomainSchema,
} from '@/features/platform/tenants/schema';

/**
 * Console mutations for tenant lifecycle.
 *
 * Every one re-checks the operator's grant server-side — the UI hiding a button
 * is a courtesy, not a control. Migration P1 adds `withPlatformAudit()` around
 * these bodies and P3 replaces the `is_active` writes with the real lifecycle
 * state machine; the signatures are already shaped for both.
 */

function revalidateTenants(tenantId?: string) {
  revalidatePath('/master/tenants');
  if (tenantId) revalidatePath(`/master/tenants/${tenantId}`);
}

export async function setTenantActive(input: unknown): Promise<ActionResult<null>> {
  const parsed = setTenantActiveSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('tenants', 'edit');
  } catch {
    return fail('You do not have permission to change a school’s status.');
  }

  const { tenantId, isActive } = parsed.data;
  const admin = createAdminClient();

  const { error } = await admin
    .from('schools')
    .update({ is_active: isActive })
    .eq('id', tenantId);

  if (error) return failed(error, { action: 'setTenantActive' });

  revalidateTenants(tenantId);
  return ok(null);
}

export async function bulkSetTenantActive(
  input: unknown,
): Promise<ActionResult<{ updated: number }>> {
  const parsed = bulkTenantStatusSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('tenants', 'edit');
  } catch {
    return fail('You do not have permission to change a school’s status.');
  }

  const { tenantIds, isActive } = parsed.data;
  const admin = createAdminClient();

  const { error, count } = await admin
    .from('schools')
    .update({ is_active: isActive }, { count: 'exact' })
    .in('id', tenantIds);

  if (error) return failed(error, { action: 'bulkSetTenantActive' });

  revalidateTenants();
  return ok({ updated: count ?? tenantIds.length });
}

/**
 * Create a tenant in one step.
 *
 * ── Retired by 0588, and kept refusing on purpose ─────────────────────────
 * A school code may now only be created from an application that has been
 * approved and that carries an APPROVED purchase order — see
 * `provisionFromApplication` in `features/platform/onboarding/actions.ts`.
 * This function is the door that used to bypass all of that: name, code,
 * password, done, with nothing recorded about who asked, what was agreed or
 * what it would cost.
 *
 * It is not deleted, because a server action is addressable by whoever already
 * holds its id — a stale browser tab, a bookmarked form, a replayed request —
 * and deleting the export would turn those into an unexplained 500 rather than
 * a sentence. It refuses, and says where the door moved to.
 */
export async function provisionTenant(
  input: unknown,
): Promise<ActionResult<{ tenantId: string; adminId: string }>> {
  const parsed = provisionTenantSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('tenants', 'create');
  } catch {
    return fail('You do not have permission to create schools.');
  }

  // Unreachable below the guard, so it is not kept: dead code drifts out of
  // step with the live path and then misleads whoever reads it next. The
  // sequence this used to perform now lives in `provisionFromApplication`,
  // sourced from the approved application rather than from a form.
  return fail(
    'A school code is created from its approved purchase order now. Start at Onboarding \u2192 New school.',
  );
}

/* -------------------------------------------------------------------------- */
/* Vanity hosts                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Set, change or remove a tenant's subdomain.
 *
 * ── Three ways this can fail, and why each gets its own sentence ───────────
 * A raw Postgres error here is unusually unhelpful, because all three failures
 * arrive as the same shape of database complaint about a column the operator
 * never sees:
 *
 *   * The name is taken. `idx_schools_subdomain` is a unique index on
 *     `lower(subdomain)`, so this is a 23505 — and "duplicate key value
 *     violates unique constraint" tells the operator nothing about WHICH school
 *     has it, which is the only thing they want to know.
 *   * The name is reserved. Refused by `schools_subdomain_format` (0153) as a
 *     23514, indistinguishable from a malformed one.
 *   * The name is malformed. Same constraint, same code.
 *
 * The schema catches the last two before the round trip. This catches the
 * first, and names the school that holds it.
 *
 * ── Why removing is allowed ────────────────────────────────────────────────
 * A school that never had a vanity host is normal — the code-based sign-in works
 * without one. So blank is a legitimate value, not a validation failure, and it
 * has to be distinguishable from "unchanged". It is: the form always submits.
 */
export async function setTenantDomain(input: unknown): Promise<ActionResult<null>> {
  const parsed = tenantDomainSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('domains', 'edit');
  } catch {
    return fail('You do not have permission to change a school\u2019s web address.');
  }

  const { tenantId, subdomain } = parsed.data;
  const admin = createAdminClient();

  const next = subdomain === '' ? null : subdomain;

  if (next) {
    const { data: taken } = await admin
      .from('schools')
      .select('id, name')
      .ilike('subdomain', next)
      .neq('id', tenantId)
      .maybeSingle();

    if (taken) {
      return fail(`${taken.name} already uses that hostname.`, {
        subdomain: [`${taken.name} already uses that hostname.`],
      });
    }
  }

  const { data: before } = await admin
    .from('schools')
    .select('subdomain')
    .eq('id', tenantId)
    .maybeSingle();
  const previous = before?.subdomain?.toLowerCase() ?? null;

  const { error } = await admin
    .from('schools')
    .update({ subdomain: next })
    .eq('id', tenantId);

  if (error) return failed(error, { action: 'setTenantDomain' });

  /*
   * Keep the Vercel project in step with the column. Saving the SAME name
   * re-registers it, which is the way to repair a host whose registration
   * failed at provisioning. The database is already right by this point, so a
   * Vercel failure is reported, not rolled back.
   */
  if (next) {
    const added = await addTenantDomain(next);
    if (added.status === 'failed') {
      return fail(`Saved, but Vercel did not accept ${tenantHostFor(next)}: ${added.error}`);
    }
  }
  if (previous && previous !== next) {
    const removed = await removeTenantDomain(previous);
    if (removed.status === 'failed') {
      console.error(`[domains] ${tenantHostFor(previous)} not removed from Vercel — ${removed.error}`);
    }
  }

  revalidateTenants(tenantId);
  revalidatePath('/master/domains');
  revalidatePath(`/master/tenants/${tenantId}/domains`);
  return ok(null);
}
