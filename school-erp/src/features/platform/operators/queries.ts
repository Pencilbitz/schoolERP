import 'server-only';

import { cache } from 'react';

import { createAdminClient } from '@/lib/supabase/server';
import type { OperatorRole } from '@/features/platform/permissions';

/**
 * Who can get into this console, and what they have been doing.
 *
 * ── Where the list comes from, and why that is temporary ────────────────────
 * There is no `platform.operators` table yet — migration P1 introduces it, with
 * per-operator roles and enforced MFA. Until then an operator is exactly a
 * `profiles` row with `role = 'super_admin'` and no school, which is what
 * `is_super_admin()` reads and therefore what every RLS policy in the product
 * actually trusts.
 *
 * That makes this list the truth rather than an approximation of it: these are
 * precisely the accounts that can open every school's payment keys. When P1
 * lands, `role` stops being derived here and nothing else on the screen moves.
 *
 * ── Why the sign-in history matters more than it looks ──────────────────────
 * The console has no session store of its own, so "revoke this operator's
 * sessions" is not a thing this screen can offer honestly. What it CAN do is
 * show every sign-in and every device — which is how somebody notices an
 * account being used from somewhere it should not be. Deactivating is the
 * lever that exists, and it is real: `is_active = false` is checked by the
 * middleware on every request and by the sign-in path before it hands out a
 * session.
 */

export interface OperatorSummary {
  id: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  role: OperatorRole;
  isActive: boolean;
  createdAt: string;
  lastSeenAt: string | null;
  lastSignInAt: string | null;
  /** Sign-ins that were refused, in the window below. Zero is the normal case. */
  failedSignIns: number;
  deviceCount: number;
  /** Changes this operator made inside a school, in the window below. */
  tenantChanges: number;
}

/** How far back the counters look. Long enough to be meaningful, short enough to be current. */
export const OPERATOR_WINDOW_DAYS = 30;

function windowStart(): string {
  const from = new Date();
  from.setDate(from.getDate() - OPERATOR_WINDOW_DAYS);
  return from.toISOString();
}

export const listOperators = cache(async (): Promise<OperatorSummary[]> => {
  const supabase = createAdminClient();
  const since = windowStart();

  const { data: profiles } = await supabase
    .from('profiles')
    .select('id, full_name, email, phone, is_active, created_at, last_seen_at')
    .eq('role', 'super_admin')
    .order('created_at');

  const operators = profiles ?? [];
  if (operators.length === 0) return [];

  const ids = operators.map((o) => o.id);
  const emails = operators.map((o) => o.email).filter((e): e is string => Boolean(e));

  const [{ data: logins }, { data: devices }, { data: changes }] = await Promise.all([
    emails.length
      ? supabase
          .from('login_history')
          .select('email, status, created_at')
          .in('email', emails.map((e) => e.toLowerCase()))
          .gte('created_at', since)
      : Promise.resolve({
          data: [] as { email: string | null; status: string; created_at: string }[],
        }),
    supabase.from('user_devices').select('user_id').in('user_id', ids).is('revoked_at', null),
    supabase.from('audit_logs').select('actor_id').in('actor_id', ids).gte('created_at', since),
  ]);

  const lastSignIn = new Map<string, string>();
  const failed = new Map<string, number>();
  for (const row of logins ?? []) {
    // `login_history.email` is nullable, and a row with no address cannot be
    // attributed to anybody — counting it against an operator would be worse
    // than dropping it.
    if (!row.email) continue;
    const key = row.email.toLowerCase();
    if (row.status === 'success') {
      const current = lastSignIn.get(key);
      if (!current || row.created_at > current) lastSignIn.set(key, row.created_at);
    } else if (row.status === 'failed' || row.status === 'locked') {
      failed.set(key, (failed.get(key) ?? 0) + 1);
    }
  }

  const deviceCount = new Map<string, number>();
  for (const row of devices ?? []) {
    deviceCount.set(row.user_id, (deviceCount.get(row.user_id) ?? 0) + 1);
  }

  const changeCount = new Map<string, number>();
  for (const row of changes ?? []) {
    if (row.actor_id) changeCount.set(row.actor_id, (changeCount.get(row.actor_id) ?? 0) + 1);
  }

  return operators.map((operator): OperatorSummary => {
    const key = operator.email?.toLowerCase() ?? '';
    return {
      id: operator.id,
      fullName: operator.full_name ?? operator.email ?? 'Operator',
      email: operator.email,
      phone: operator.phone,
      // Every operator is an owner until P1 gives them individual roles. Stated
      // rather than hidden: pretending there is a role hierarchy that nothing
      // enforces would be worse than one honest column that says "owner".
      role: 'owner',
      isActive: operator.is_active,
      createdAt: operator.created_at,
      lastSeenAt: operator.last_seen_at,
      lastSignInAt: lastSignIn.get(key) ?? null,
      failedSignIns: failed.get(key) ?? 0,
      deviceCount: deviceCount.get(operator.id) ?? 0,
      tenantChanges: changeCount.get(operator.id) ?? 0,
    };
  });
});

export interface OperatorDevice {
  id: string;
  label: string | null;
  platform: string | null;
  ip: string | null;
  lastSeenAt: string | null;
  isCurrent: boolean;
}

export interface OperatorSignIn {
  id: string;
  status: string;
  reason: string | null;
  schoolCode: string | null;
  ip: string | null;
  createdAt: string;
}

export interface OperatorDetail extends OperatorSummary {
  devices: OperatorDevice[];
  signIns: OperatorSignIn[];
}

export const getOperatorDetail = cache(
  async (operatorId: string): Promise<OperatorDetail | null> => {
    const summary = (await listOperators()).find((o) => o.id === operatorId);
    if (!summary) return null;

    const supabase = createAdminClient();

    const [{ data: devices }, { data: signIns }] = await Promise.all([
      supabase
        .from('user_devices')
        .select('id, label, platform, ip_address, last_seen_at, is_current')
        .eq('user_id', operatorId)
        .is('revoked_at', null)
        .order('last_seen_at', { ascending: false }),
      summary.email
        ? supabase
            .from('login_history')
            .select('id, status, reason, school_code, ip_address, created_at')
            .eq('email', summary.email.toLowerCase())
            .order('created_at', { ascending: false })
            .limit(50)
        : Promise.resolve({ data: [] as never[] }),
    ]);

    return {
      ...summary,
      devices: (devices ?? []).map((d) => ({
        id: d.id,
        label: d.label,
        platform: d.platform,
        ip: d.ip_address,
        lastSeenAt: d.last_seen_at,
        isCurrent: d.is_current,
      })),
      signIns: (signIns ?? []).map((s) => ({
        id: s.id,
        status: s.status,
        reason: s.reason,
        schoolCode: s.school_code,
        ip: s.ip_address,
        createdAt: s.created_at,
      })),
    };
  },
);
