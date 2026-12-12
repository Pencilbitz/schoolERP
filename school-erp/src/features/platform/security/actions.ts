'use server';

import { createHash, randomBytes } from 'node:crypto';
import { revalidatePath } from 'next/cache';

import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requireModule } from '@/lib/platform/auth';
import { createAdminClient } from '@/lib/supabase/server';
import {
  createApiKeySchema,
  createIpRuleSchema,
  markSecretRotatedSchema,
  removeIpRuleSchema,
  revokeApiKeySchema,
  toggleIpRuleSchema,
} from '@/features/platform/security/schema';

/**
 * Security mutations.
 *
 * ── The key is returned ONCE and never stored ─────────────────────────────
 * `createApiKey` generates 32 random bytes, hands the caller the only copy, and
 * keeps a SHA-256 plus the first eight characters. There is deliberately no way
 * to read it back: a console that can show an existing key is a console whose
 * database contains every key, and the first thing worth stealing.
 *
 * The prefix exists so a key can be recognised in a log or named in a support
 * call without the log or the call containing a credential.
 */

function revalidateSecurity() {
  revalidatePath('/master/security');
}

function nullIfBlank(value: string | undefined | null): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export async function createApiKey(
  input: unknown,
): Promise<ActionResult<{ id: string; secret: string }>> {
  const parsed = createApiKeySchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  let operator;
  try {
    operator = await requireModule('security', 'create');
  } catch {
    return fail('You do not have permission to create an API key.');
  }

  const v = parsed.data;

  /*
    32 bytes of CSPRNG, base64url. `randomBytes`, never `Math.random()` — the
    latter is seeded predictably and a key generated from it is guessable by
    anybody who knows roughly when it was made.

    The `sr_` prefix makes a leaked key searchable: secret scanners match on
    known prefixes, and a bare base64 string in a public repository looks like
    every other base64 string.
  */
  const secret = `sr_${randomBytes(32).toString('base64url')}`;
  const keyHash = createHash('sha256').update(secret).digest('hex');
  const keyPrefix = secret.slice(0, 11);

  const admin = createAdminClient();
  const { data, error } = await admin
    .from('platform_api_keys')
    .insert({
      name: v.name,
      key_prefix: keyPrefix,
      key_hash: keyHash,
      school_id: nullIfBlank(v.schoolId),
      scopes: v.scopes ?? [],
      expires_on: nullIfBlank(v.expiresOn),
      rate_limit: v.rateLimit ?? null,
      created_by: operator.operatorId,
    })
    .select('id')
    .single();

  if (error) return failed(error, { action: 'createApiKey', table: 'platform_api_keys' });

  revalidateSecurity();
  return ok({ id: data.id, secret });
}

export async function revokeApiKey(input: unknown): Promise<ActionResult<null>> {
  const parsed = revokeApiKeySchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('security', 'edit');
  } catch {
    return fail('You do not have permission to revoke an API key.');
  }

  const admin = createAdminClient();
  const { error } = await admin
    .from('platform_api_keys')
    .update({
      status: 'revoked',
      revoked_at: new Date().toISOString(),
      revoked_reason: parsed.data.reason,
    })
    .eq('id', parsed.data.id);

  if (error) return failed(error, { action: 'revokeApiKey', table: 'platform_api_keys' });

  revalidateSecurity();
  return ok(null);
}

export async function createIpRule(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = createIpRuleSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  let operator;
  try {
    operator = await requireModule('security', 'create');
  } catch {
    return fail('You do not have permission to add an address rule.');
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from('platform_ip_rules')
    .insert({
      kind: parsed.data.kind,
      cidr: parsed.data.cidr,
      note: parsed.data.note,
      created_by: operator.operatorId,
    })
    .select('id')
    .single();

  // A malformed CIDR — host bits set, usually — arrives here from the column
  // type, and `failed` keeps the database's own sentence.
  if (error) return failed(error, { action: 'createIpRule', table: 'platform_ip_rules' });

  revalidateSecurity();
  return ok({ id: data.id });
}

export async function toggleIpRule(input: unknown): Promise<ActionResult<null>> {
  const parsed = toggleIpRuleSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('security', 'edit');
  } catch {
    return fail('You do not have permission to change an address rule.');
  }

  const admin = createAdminClient();
  const { error } = await admin
    .from('platform_ip_rules')
    .update({ is_active: parsed.data.active })
    .eq('id', parsed.data.id);

  if (error) return failed(error, { action: 'toggleIpRule', table: 'platform_ip_rules' });

  revalidateSecurity();
  return ok(null);
}

export async function removeIpRule(input: unknown): Promise<ActionResult<null>> {
  const parsed = removeIpRuleSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('security', 'edit');
  } catch {
    return fail('You do not have permission to remove an address rule.');
  }

  const admin = createAdminClient();
  const { error } = await admin.from('platform_ip_rules').delete().eq('id', parsed.data.id);

  if (error) return failed(error, { action: 'removeIpRule', table: 'platform_ip_rules' });

  revalidateSecurity();
  return ok(null);
}

/**
 * Record that a secret was changed.
 *
 * It records the FACT, not the secret — the value lives in the deployment's
 * environment and nothing here should be able to read it. What this answers is
 * "when did we last change the SES password", which otherwise nobody knows.
 */
export async function markSecretRotated(input: unknown): Promise<ActionResult<null>> {
  const parsed = markSecretRotatedSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('security', 'edit');
  } catch {
    return fail('You do not have permission to record a rotation.');
  }

  const admin = createAdminClient();
  const { error } = await admin
    .from('platform_secret_rotations')
    .update({
      rotated_on: parsed.data.rotatedOn,
      note: nullIfBlank(parsed.data.note),
      updated_at: new Date().toISOString(),
    })
    .eq('id', parsed.data.id);

  if (error) {
    return failed(error, { action: 'markSecretRotated', table: 'platform_secret_rotations' });
  }

  revalidateSecurity();
  return ok(null);
}
