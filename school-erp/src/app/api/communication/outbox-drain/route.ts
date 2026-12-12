import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';

import { deliverToSink, drainOutbox } from '@/features/communication/outbox-drain';

/**
 * The sweeper that empties `message_outbox`.
 *
 * ── Why this is a route and not pg_cron ───────────────────────────────────
 * Same reason as its five neighbours: sending means calling out through
 * `lib/messaging`, which lives in the Node process, and Postgres cannot. What
 * calls this is a scheduler outside the app, and the only thing that matters is
 * that a stranger cannot.
 *
 *   OUTBOX_DRAIN_SECRET=…                      (server env, never NEXT_PUBLIC_)
 *   X-Dispatch-Timestamp: <unix seconds>
 *   X-Dispatch-Signature: hex hmac-sha256 of the timestamp
 *
 * ── What its schedule can and cannot promise ──────────────────────────────
 * The priority ladder decides the ORDER a drain sends in. It cannot make a
 * drain happen: an urgent message queued at 09:20 goes first in the 09:22 run
 * and not before it. With the GitHub Actions schedule this ships with — every
 * five minutes, which is that scheduler's floor and is itself best-effort — the
 * honest promise for rung 1 is minutes, not the seconds the plan asks for.
 * Closing that gap needs something that can be triggered the moment a row is
 * written, which is Session F's per-school job runner. Until then this is
 * stated plainly here rather than implied by a number in a column.
 *
 * ── Why it is safe to call twice at once ──────────────────────────────────
 * Claims are `for update skip locked`, so a second run steps over what the
 * first is holding rather than waiting for it or duplicating it. An overlapping
 * schedule costs round trips and sends nothing twice.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/**
 * A backlog is exactly when this route matters and exactly when it is slow.
 * Cut it off at the default and the drain dies mid-batch every time there is
 * anything to do, leaving every claim on a lease for the next run to recover —
 * which looks like a queue that never moves.
 */
export const maxDuration = 300;

/** How far out of step a caller's clock may be. */
const TOLERANCE_SECONDS = 300;

function unauthorised() {
  return NextResponse.json({ error: 'unauthorised' }, { status: 401 });
}

/* -------------------------------------------------------------------------- */

export async function POST(request: Request) {
  const secret = process.env.OUTBOX_DRAIN_SECRET;
  if (!secret) {
    return NextResponse.json({ error: 'The outbox drain is not configured.' }, { status: 503 });
  }

  const timestamp = request.headers.get('x-dispatch-timestamp');
  const signature = request.headers.get('x-dispatch-signature');
  if (!timestamp || !signature) return unauthorised();

  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
  if (!Number.isFinite(age) || age > TOLERANCE_SECONDS) return unauthorised();

  const expected = createHmac('sha256', secret).update(timestamp).digest('hex');
  const given = Buffer.from(signature, 'utf8');
  const want = Buffer.from(expected, 'utf8');
  if (given.length !== want.length || !timingSafeEqual(given, want)) return unauthorised();

  let body: {
    sink?: boolean;
    batch?: number;
    perSchool?: number;
    maxSchools?: number;
    /** Seconds. Omitted, the lease is the SQL default of five minutes. */
    leaseSeconds?: number;
  } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    // An empty body is the normal call. Every option below has a default.
  }

  /**
   * The sink writes the log row and calls no provider — the acceptance test's
   * fixture, and refused outright on a production build. `deliverToSink` throws
   * there as well; this is the polite half of the same rail, so a load test
   * pointed at the wrong host gets an answer rather than five hundred stack
   * traces.
   */
  if (body.sink && process.env.NODE_ENV === 'production') {
    return NextResponse.json(
      { error: 'The sink is a load-test fixture and is refused on a production build.' },
      { status: 400 },
    );
  }

  const report = await drainOutbox({
    batch: body.batch,
    perSchool: body.perSchool,
    maxSchools: body.maxSchools,
    leaseSeconds: body.leaseSeconds,
    deliver: body.sink ? deliverToSink : undefined,
  });

  return NextResponse.json(report);
}
