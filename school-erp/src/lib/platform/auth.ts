import 'server-only';

import { cache } from 'react';
import { redirect } from 'next/navigation';

import {
  can,
  type ConsoleAction,
  type ConsoleModule,
  type OperatorRole,
} from '@/features/platform/permissions';
import { requireSuperAdmin, type SessionContext } from '@/lib/auth/session';

export interface OperatorSession {
  operatorId: string;
  email: string | null;
  fullName: string;
  role: OperatorRole;
  /** True once `platform.operators` exists and this row came from it. */
  isProvisioned: boolean;
  session: SessionContext;
}

/**
 * Resolves the console's operator context.
 *
 * Migration P1 introduces `platform.operators`, at which point the role is read
 * from that table and MFA state is enforced here. Until then the sole source of
 * truth is `profiles.role = 'super_admin'`, which maps to `owner` — the console
 * is therefore fully gated but has exactly one role in practice. Everything
 * downstream already asks `can()` rather than checking for a super admin, so
 * P1 changes this function and nothing else.
 *
 * `cache()` dedupes across every server component in one render, the same way
 * `getSession()` does for the tenant app.
 */
export const getOperator = cache(async (): Promise<OperatorSession> => {
  const session = await requireSuperAdmin();

  return {
    operatorId: session.userId,
    email: session.email,
    fullName: session.profile.full_name ?? session.email ?? 'Operator',
    role: 'owner',
    isProvisioned: false,
    session,
  };
});

/** Console session or bust. Every `(super)` route calls this or `requireModule`. */
export async function requireOperator(): Promise<OperatorSession> {
  return getOperator();
}

/**
 * Operator session that additionally holds a grant on `module`.
 *
 * Rendering is blocked here as well as by RLS once the platform schema lands —
 * defence in depth, and it produces a clean redirect instead of an empty screen.
 */
export async function requireModule(
  module: ConsoleModule,
  action: ConsoleAction = 'view',
): Promise<OperatorSession> {
  const operator = await requireOperator();

  if (!can({ role: operator.role }, module, action)) {
    redirect(`/master?denied=${module}`);
  }
  return operator;
}

/** Non-redirecting check, for conditionally rendering an action. */
export async function operatorCan(
  module: ConsoleModule,
  action: ConsoleAction = 'view',
): Promise<boolean> {
  const operator = await getOperator();
  return can({ role: operator.role }, module, action);
}
