'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { recordAudit } from '@/lib/audit';
import { requireModule } from '@/lib/platform/auth';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import type { Json } from '@/types/database';

/**
 * The SchoolRadar Razorpay partner key (0721).
 *
 * One credential for the whole platform. A school's payment account set to
 * "SchoolRadar partner key" is reached with it, naming the school's own
 * Razorpay account (`acc_…`) on every call, so the money is the school's.
 *
 * Same rules as every other credential here: the secrets are never sent to a
 * browser (the view says only WHICH are set), blank means unchanged, and the
 * audit row records config only.
 */

export interface PartnerKeyView {
  isEnabled: boolean;
  keyId: string;
  mode: 'test' | 'live';
  secretsSet: string[];
  lastError: string | null;
  verifiedAt: string | null;
  /** Payment accounts currently set to use the partner key, across all schools. */
  accountsUsing: number;
}

const partnerKeySchema = z.object({
  key_id: z
    .string()
    .trim()
    .regex(/^rzp_(test|live)_[A-Za-z0-9]+$/, 'A Razorpay Key ID starts with rzp_live_ or rzp_test_'),
  mode: z.enum(['test', 'live']),
  key_secret: z.string().max(400).optional().nullable(),
  webhook_secret: z.string().max(400).optional().nullable(),
  is_enabled: z.boolean(),
});

function str(bag: Record<string, Json | undefined>, key: string): string | null {
  const value = bag[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

export async function readPartnerKey(): Promise<ActionResult<PartnerKeyView>> {
  try {
    await requireModule('integrations', 'view');
    const admin = createAdminClient();

    const [{ data, error }, { count }] = await Promise.all([
      admin
        .from('platform_integrations')
        .select('is_enabled, config, secrets, last_error, verified_at')
        .eq('kind', 'payment_partner')
        .maybeSingle(),
      admin
        .from('payment_gateways')
        .select('id', { count: 'exact', head: true })
        .is('archived_at', null)
        .eq('config->>connection', 'partner'),
    ]);
    if (error) return failed(error, { action: 'readPartnerKey' });

    const config = (data?.config ?? {}) as Record<string, Json | undefined>;
    const secrets = (data?.secrets ?? {}) as Record<string, Json | undefined>;

    return ok({
      isEnabled: data?.is_enabled ?? false,
      keyId: str(config, 'key_id') ?? '',
      mode: str(config, 'mode') === 'test' ? 'test' : 'live',
      secretsSet: Object.keys(secrets).filter((key) => str(secrets, key) !== null),
      lastError: data?.last_error ?? null,
      verifiedAt: data?.verified_at ?? null,
      accountsUsing: count ?? 0,
    });
  } catch (error) {
    return failed(error, { action: 'readPartnerKey' });
  }
}

export async function savePartnerKey(input: unknown): Promise<ActionResult<null>> {
  const parsed = partnerKeySchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('integrations', 'edit');
    const supabase = await createClient();
    const { key_id, mode, key_secret, webhook_secret, is_enabled } = parsed.data;

    if (!key_id.startsWith(`rzp_${mode}_`)) {
      return fail(`That is a ${mode === 'live' ? 'test' : 'live'} key, but the mode is set to ${mode}.`);
    }

    const { data: existing } = await supabase
      .from('platform_integrations')
      .select('id, is_enabled, config, secrets')
      .eq('kind', 'payment_partner')
      .maybeSingle();

    const incoming: Record<string, string> = {};
    if (key_secret && key_secret.trim()) incoming.key_secret = key_secret.trim();
    if (webhook_secret && webhook_secret.trim()) incoming.webhook_secret = webhook_secret.trim();

    const previousKeyId = str((existing?.config ?? {}) as Record<string, Json | undefined>, 'key_id');
    // A different Key ID with the old secret kept would pair two halves of
    // different keys, and every school on the partner key would fail at once.
    if (previousKeyId && previousKeyId !== key_id && !incoming.key_secret) {
      return fail('A new Key ID needs its Key Secret entered with it.');
    }

    const secrets = {
      ...((existing?.secrets ?? {}) as Record<string, Json | undefined>),
      ...incoming,
    };
    if (is_enabled && !str(secrets, 'key_secret')) {
      return fail('Enter the partner Key Secret before switching it on.');
    }

    const { error } = await supabase.from('platform_integrations').upsert(
      {
        kind: 'payment_partner',
        provider: 'razorpay',
        is_enabled,
        config: { key_id, mode },
        secrets,
        is_verified: Object.keys(incoming).length > 0 ? false : undefined,
        last_error: null,
      },
      { onConflict: 'kind' },
    );
    if (error) return failed(error, { action: 'savePartnerKey' });

    await recordAudit({
      action: existing ? 'update' : 'create',
      entityType: 'platform_integration',
      entityId: existing?.id ?? null,
      entityLabel: 'Razorpay partner key',
      before: existing ? { is_enabled: existing.is_enabled, config: existing.config } : null,
      after: { is_enabled, config: { key_id, mode } },
      summary: `Razorpay partner key ${is_enabled ? 'enabled' : 'disabled'} (${mode})${
        Object.keys(incoming).length ? ' · credentials updated' : ''
      }`,
    });

    revalidatePath('/master/integrations');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'savePartnerKey' });
  }
}

/**
 * Ask Razorpay whether the stored key works.
 *
 * A read (`GET /v1/payments?count=1`) on the partner's own account: it moves
 * nothing and creates nothing, and a wrong key answers 401.
 */
export async function testPartnerKey(): Promise<ActionResult<{ detail: string }>> {
  try {
    await requireModule('integrations', 'edit');
    const admin = createAdminClient();
    const { data } = await admin
      .from('platform_integrations')
      .select('config, secrets')
      .eq('kind', 'payment_partner')
      .maybeSingle();

    const keyId = str((data?.config ?? {}) as Record<string, Json | undefined>, 'key_id');
    const keySecret = str((data?.secrets ?? {}) as Record<string, Json | undefined>, 'key_secret');
    if (!keyId || !keySecret) return fail('Save the partner Key ID and Key Secret first.');

    const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    const response = await fetch('https://api.razorpay.com/v1/payments?count=1', {
      headers: { authorization: `Basic ${auth}` },
      signal: AbortSignal.timeout(15_000),
    });

    const now = new Date().toISOString();
    if (!response.ok) {
      const reason = response.status === 401 ? 'Razorpay refused the key (401).' : `Razorpay answered ${response.status}.`;
      await admin
        .from('platform_integrations')
        .update({ is_verified: false, last_error: reason })
        .eq('kind', 'payment_partner');
      revalidatePath('/master/integrations');
      return fail(reason);
    }

    await admin
      .from('platform_integrations')
      .update({ is_verified: true, verified_at: now, last_error: null })
      .eq('kind', 'payment_partner');
    revalidatePath('/master/integrations');
    return ok({ detail: 'Razorpay accepted the partner key.' });
  } catch (error) {
    return failed(error, { action: 'testPartnerKey' });
  }
}
