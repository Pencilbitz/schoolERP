import 'server-only';

import { createAdminClient } from '@/lib/supabase/server';
import {
  UNUSED_AFTER_DAYS,
  type ApiKey,
  type IpRule,
  type SecretRotation,
} from '@/features/platform/security/types';

/**
 * Keys, address rules and secret ages.
 *
 * ── The key itself is never read, because it is never stored ──────────────
 * `platform_api_keys` holds a SHA-256 and the first eight characters. A console
 * that can show an operator an existing key is a console whose database
 * contains every key, and the first thing an attacker reads. The prefix is
 * enough to recognise one in a log; nothing here can reconstruct the secret.
 */

const DAY = 86_400_000;

function daysSince(value: string | null): number | null {
  if (!value) return null;
  return Math.floor((Date.now() - new Date(value).getTime()) / DAY);
}

export async function listApiKeys(): Promise<ApiKey[]> {
  const admin = createAdminClient();

  const [{ data: keys }, { data: schools }] = await Promise.all([
    admin
      .from('platform_api_keys')
      .select('id, name, key_prefix, school_id, scopes, status, expires_on, last_used_at, rate_limit, revoked_reason, created_at')
      .order('created_at', { ascending: false }),
    admin.from('schools').select('id, name'),
  ]);

  const schoolById = new Map((schools ?? []).map((s) => [s.id, s.name]));
  const today = new Date().toISOString().slice(0, 10);

  return (keys ?? []).map((k) => ({
    id: k.id,
    name: k.name,
    keyPrefix: k.key_prefix,
    schoolId: k.school_id,
    schoolName: k.school_id ? (schoolById.get(k.school_id) ?? 'Unknown school') : null,
    scopes: k.scopes ?? [],
    status: k.status,
    expiresOn: k.expires_on,
    lastUsedAt: k.last_used_at,
    rateLimit: k.rate_limit,
    revokedReason: k.revoked_reason,
    createdAt: k.created_at,
    lapsed: Boolean(k.expires_on && k.expires_on < today),
    unused: !k.last_used_at && (daysSince(k.created_at) ?? 0) > UNUSED_AFTER_DAYS,
  }));
}

export async function listIpRules(): Promise<IpRule[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from('platform_ip_rules')
    .select('*')
    .order('kind', { ascending: true })
    .order('created_at', { ascending: false });

  return (data ?? []).map((r) => ({
    id: r.id,
    kind: r.kind,
    cidr: String(r.cidr),
    note: r.note,
    isActive: r.is_active,
    createdAt: r.created_at,
  }));
}

export async function listSecretRotations(): Promise<SecretRotation[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from('platform_secret_rotations')
    .select('*')
    .order('label', { ascending: true });

  return (data ?? []).map((s) => {
    const age = daysSince(s.rotated_on);
    return {
      id: s.id,
      secretKey: s.secret_key,
      label: s.label,
      rotatedOn: s.rotated_on,
      intervalDays: s.interval_days,
      note: s.note,
      ageDays: age,
      /*
        Never rotated counts as overdue once there is an interval at all. A
        secret that has been in place since the day the product shipped is the
        one most worth changing, and "no record" is not "recently done".
      */
      overdue: s.interval_days !== null && (age === null || age > s.interval_days),
    };
  });
}

export async function listSchoolOptions(): Promise<{ id: string; label: string }[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from('schools')
    .select('id, name, code')
    .eq('is_active', true)
    .order('name');
  return (data ?? []).map((s) => ({ id: s.id, label: s.code ? `${s.name} (${s.code})` : s.name }));
}
