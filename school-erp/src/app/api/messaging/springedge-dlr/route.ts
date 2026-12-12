import { NextResponse } from 'next/server';

import {
  deliveryOutcome,
  operatorReason,
  verifyDeliveryLabel,
} from '@/lib/messaging/springedge-dlr';
import { createAdminClient } from '@/lib/supabase/server';

/**
 * Where Spring Edge says what happened to an SMS (2026-12-02).
 *
 *   GET /api/messaging/springedge-dlr
 *       ?status=DELIVRD&label=<ours>&recipient=919800000000&messageid=123456-1
 *
 * ── What it records ─────────────────────────────────────────────────────────
 * A FAILED / UNDELIV / REJECTD / DNDNUMB / INVLD-NUM / EXPIRED report turns the
 * `message_log` row from `sent` into `failed`, carrying the reason. That is the
 * column's own meaning: `sent` was only ever "the provider accepted it" (0051),
 * and a report that it was not delivered is a provider-side failure.
 *
 * `DELIVRD` leaves the status `sent` and stamps `delivered_at` (0633), so the
 * log can show which messages a phone actually confirmed.
 *
 * ── Why there is no session ─────────────────────────────────────────────────
 * Spring Edge has none to offer. The proof is the `label`, which only this
 * server can mint (see `springedge-dlr.ts`). Anything without a valid one is
 * answered 403 and touches nothing, so guessing the sequential message ids
 * buys an attacker nothing.
 *
 * ── Status codes ────────────────────────────────────────────────────────────
 *   200  understood, including reports deliberately ignored
 *   400  not a delivery report at all
 *   403  the label was not ours
 *   500  we failed to record a failure. Please send it again.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Reports arrive within seconds; two days is the documented ceiling. A week is ample. */
const LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;

async function handle(params: URLSearchParams): Promise<NextResponse> {
  const messageId = params.get('messageid')?.trim() ?? '';
  const status = params.get('status')?.trim() ?? '';
  const label = params.get('label')?.trim() ?? '';

  if (!messageId || !status) {
    return NextResponse.json({ ok: false, error: 'Not a delivery report' }, { status: 400 });
  }

  if (!verifyDeliveryLabel(label)) {
    return NextResponse.json({ ok: false, error: 'Unrecognised label' }, { status: 403 });
  }

  const outcome = deliveryOutcome(status, operatorReason(params));

  // `message_log` is partitioned by month (0424), so the time bound is what
  // keeps this to one or two partitions instead of all of them.
  const since = new Date(Date.now() - LOOKBACK_MS).toISOString();

  /*
   * Delivered: stamp WHEN, and leave the status alone (0633).
   *
   * `sent` stays the word — it has meant "the provider accepted it" since 0051
   * and every count in the product reads it that way. `delivered_at` is the
   * second fact beside it: a phone confirmed it. The log can then tell "sent,
   * and arrived at 10:04:07" from "sent, and nobody has said anything since",
   * which are the two answers to "did the OTP go?".
   *
   * Best effort, always answered 200: a report we fail to stamp costs one
   * green tick, and asking Spring Edge to retry it buys nothing. It also keeps
   * this route harmless on a database that has not had 0633 applied yet.
   */
  if (outcome.kind === 'delivered') {
    const { data } = await createAdminClient()
      .from('message_log')
      .update({ delivered_at: new Date().toISOString() })
      .eq('channel', 'sms')
      .eq('provider', 'springedge')
      .eq('provider_ref', messageId)
      .eq('status', 'sent')
      .is('delivered_at', null)
      .gte('created_at', since)
      .select('id');
    return NextResponse.json({ ok: true, recorded: (data?.length ?? 0) > 0 });
  }

  if (outcome.kind !== 'failed') return NextResponse.json({ ok: true, recorded: false });

  const { data, error } = await createAdminClient()
    .from('message_log')
    .update({ status: 'failed', error: outcome.detail })
    .eq('channel', 'sms')
    .eq('provider', 'springedge')
    .eq('provider_ref', messageId)
    .eq('status', 'sent')
    .gte('created_at', since)
    .select('id');

  if (error) {
    return NextResponse.json({ ok: false, error: 'Could not record it' }, { status: 500 });
  }
  // No row is still a 200: a report for a message this log never held (sent
  // from another environment, or older than the lookback) is not worth a retry.
  return NextResponse.json({ ok: true, recorded: (data?.length ?? 0) > 0 });
}

/** The documented shape. */
export async function GET(request: Request): Promise<NextResponse> {
  return handle(new URL(request.url).searchParams);
}

/** Not documented, and accepted anyway: the same fields as a form, should they ever POST. */
export async function POST(request: Request): Promise<NextResponse> {
  const params = new URL(request.url).searchParams;
  const form = await request.formData().catch(() => null);
  form?.forEach((value, name) => {
    if (typeof value === 'string' && !params.has(name)) params.set(name, value);
  });
  return handle(params);
}
