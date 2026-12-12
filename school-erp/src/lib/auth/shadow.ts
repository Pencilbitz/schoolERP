import 'server-only';

import { after } from 'next/server';

import { createAdminClient } from '@/lib/supabase/server';
import type { PageKey, PermissionAction, PermissionMap } from '@/lib/auth/permissions';
import { can } from '@/lib/auth/permissions';
import {
  IAM_ACTION_FOR_LEGACY,
  RESOURCE_FOR_PAGE,
  iamCanLegacy,
  type IamContext,
} from '@/lib/auth/iam';

/**
 * Shadow mode — phase I-1 of the permission cutover.
 *
 * Both engines answer every permission question. The OLD engine decides; the
 * new one's answer is compared and, when it differs, recorded. Nothing a user
 * experiences depends on `iamCan()` until the flag flips in I-2.
 *
 * Why this exists rather than a fixture suite: a permission cutover cannot be
 * tested into confidence with fixtures, because the interesting cases are the
 * ones nobody thought to write a fixture for. A week of real traffic answering
 * both ways, with every disagreement written down, is the only evidence worth
 * flipping on. The exit gate for I-2 is `iam_shadow_report()` returning zero
 * rows for seven consecutive days.
 *
 * Cost control: the recording call is deferred with `after()`, so it runs once
 * the response has been streamed and adds nothing to time-to-first-byte. It is
 * also skipped entirely when the two engines agree, which after the first week
 * should be every call.
 */

const ENABLED = process.env.IAM_SHADOW_MODE !== 'off';

export interface ShadowSubject {
  role: string;
  permissions: PermissionMap;
  iam: IamContext;
}

/**
 * Ask both engines, return the legacy answer, record any disagreement.
 *
 * Always returns what `can()` returns. That is the contract — a bug in the new
 * engine during I-1 must be invisible to users, or shadow mode has changed the
 * thing it was built to observe.
 */
export function shadowCan(
  subject: ShadowSubject,
  page: PageKey,
  action: PermissionAction = 'view',
  route?: string,
): boolean {
  const legacy = can({ role: subject.role, permissions: subject.permissions }, page, action);

  if (!ENABLED) return legacy;

  let candidate: boolean;
  try {
    candidate = iamCanLegacy(subject.iam, page, action);
  } catch {
    // A throw in the new engine is itself a disagreement worth recording, but
    // it must not propagate: the old answer is the one in force.
    candidate = !legacy;
  }

  if (candidate !== legacy) {
    report(page, action, legacy, candidate, route);
  }

  return legacy;
}

/**
 * Fire-and-forget the disagreement.
 *
 * Deferred to `after()` so it never sits in the request's critical path, and
 * swallowed on failure — the database function is itself exception-proof, and a
 * lost sample is a lost sample, not a broken page. (The audit trail in M15 takes
 * the opposite trade for the opposite reason: there, a lost row is a hole in
 * evidence.)
 */
function report(
  page: PageKey,
  action: PermissionAction,
  legacy: boolean,
  candidate: boolean,
  route?: string,
): void {
  const path = RESOURCE_FOR_PAGE[page];
  const iamAction = IAM_ACTION_FOR_LEGACY[action];

  const task = async () => {
    try {
      // Not `createClient()`: that reads cookies, which `after()` callbacks run
      // too late in the response lifecycle to do. This is a system-level
      // telemetry write anyway, not a request on the caller's behalf, so the
      // service-role client is also the more honest tool for it.
      const supabase = createAdminClient();
      await supabase.rpc('iam_record_shadow', {
        p_resource_path: path,
        p_action: iamAction,
        p_legacy_says: legacy,
        p_iam_says: candidate,
        p_legacy_page: page,
        p_route: route ?? null,
      });
    } catch (error) {
      console.error('[iam-shadow] failed to record disagreement:', error);
    }
  };

  try {
    after(task);
  } catch {
    // `after()` throws outside a request scope (a script, a job). Fall back to
    // running it inline rather than dropping the sample.
    void task();
  }
}
