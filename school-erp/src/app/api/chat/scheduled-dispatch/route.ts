import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';

import { pushChatMessage } from '@/features/chat/push';
import { createAdminClient } from '@/lib/supabase/server';

/**
 * The sweeper for scheduled chat messages (0385).
 *
 * `chat_scheduled_messages` records "send this at 8am" and, like
 * `communications.scheduled_for` before CM-2, nothing would read it without
 * this. The clock lives outside the application — `npm run sweep` signs and
 * calls it, on whatever timer the deploy has — and the only thing that has to
 * be true is that a stranger cannot.
 *
 * ── Why the work is a Postgres function and not a loop here ────────────────
 * Unlike the campaign sweeper, nothing about this needs the Node process: a
 * chat message is a row, not an SMS to a vendor. So the whole decision —
 * is it due, is the sender still in the conversation, has the group gone
 * admins-only since, has this already been posted — lives in
 * `chat_dispatch_scheduled`, one statement, inside the database. This route is
 * the doorway and the signature check.
 *
 *   CHAT_SCHEDULED_DISPATCH_SECRET=…           (server env, never NEXT_PUBLIC_)
 *   X-Dispatch-Timestamp: <unix seconds>
 *   X-Dispatch-Signature: hex hmac-sha256 of the timestamp
 *
 * Unset secret answers 503 and sends nothing — "not turned on yet" rather than
 * "broken", the same distinction the other four sweepers make.
 *
 * ── A note on cadence ──────────────────────────────────────────────────────
 * The other sweeps are happy hourly; the alert sweep is BUILT for it. This one
 * is not. A message scheduled for 08:00 goes out whenever the sweep next runs,
 * so on an hourly timer "8am" can mean 08:59, which is not what the person who
 * picked 8am meant. Run this one every five minutes — it is a single indexed
 * query against one partial index when there is nothing to do:
 *
 *     *\/5 * * * *  npm run sweep -- --only=chat
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/**
 * Not in the four the plan named — found by reading scripts/dispatch-sweep.mjs,
 * which has always swept five. It has the same shape and the same exposure, so
 * it gets the same ceiling.
 */
export const maxDuration = 300;

/** How far out of step a caller's clock may be. */
const TOLERANCE_SECONDS = 300;

/** One sweep will not post more than this, so a runaway cannot flood a school's threads. */
const MAX_PER_SWEEP = 200;

export async function POST(request: Request) {
  const secret = process.env.CHAT_SCHEDULED_DISPATCH_SECRET;
  if (!secret) {
    return NextResponse.json({ error: 'Scheduled chat messages are not configured.' }, { status: 503 });
  }

  const timestamp = request.headers.get('x-dispatch-timestamp');
  const signature = request.headers.get('x-dispatch-signature');
  if (!timestamp || !signature) {
    return NextResponse.json({ error: 'unauthorised' }, { status: 401 });
  }

  // A replayed signature is only good for five minutes.
  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
  if (!Number.isFinite(age) || age > TOLERANCE_SECONDS) {
    return NextResponse.json({ error: 'unauthorised' }, { status: 401 });
  }

  const expected = createHmac('sha256', secret).update(timestamp).digest('hex');
  const given = Buffer.from(signature, 'utf8');
  const want = Buffer.from(expected, 'utf8');
  // Length-check first: `timingSafeEqual` throws on a mismatch, and throwing is
  // itself a signal about the secret's length.
  if (given.length !== want.length || !timingSafeEqual(given, want)) {
    return NextResponse.json({ error: 'unauthorised' }, { status: 401 });
  }

  // The service role, because this request carries no session — there is no
  // user behind a scheduler. `chat_dispatch_scheduled` is revoked from
  // `authenticated` precisely so this is the only way in.
  const admin = createAdminClient();

  const { data, error } = await admin.rpc('chat_dispatch_scheduled', { p_limit: MAX_PER_SWEEP });
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const rows = data ?? [];
  const tally = rows.reduce<Record<string, number>>((counts, row) => {
    counts[row.outcome] = (counts[row.outcome] ?? 0) + 1;
    return counts;
  }, {});

  /*
   * A scheduled message is a chat message, and the people it is for should hear
   * about it the way they hear about any other.
   *
   * This used to be skipped: the only sender was an edge function that
   * authenticated its caller's JWT, which a scheduler does not have (and which
   * was never deployed). `pushChatMessage` runs in-process with the service
   * role. One message at a time, so a full sweep (`MAX_PER_SWEEP`) is a steady
   * trickle rather than a burst, well inside `maxDuration`.
   *
   * Only `sent`. `already-sent` is a message an earlier sweep posted and then
   * failed to mark; its people may already have been told.
   */
  let pushed = 0;
  for (const row of rows) {
    if (row.outcome !== 'sent' || !row.message_id) continue;
    const outcome = await pushChatMessage(row.message_id);
    pushed += outcome.reached;
  }

  return NextResponse.json({ dispatched: rows.length, pushed, ...tally });
}
