import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';

import { createAdminClient } from '@/lib/supabase/server';

/**
 * Clears away the face photos no record names (0649).
 *
 * Every face photo goes into the private `face-captures` bucket before the row
 * that names it is written, so some outlive their reason: a registration or a
 * check the server refused, a sample that rotated out, a kiosk photo that was
 * never attached, a retention purge whose storage half failed. No screen shows
 * them and no purge can find them. 0649's header has the full list.
 *
 * pg_cron calls this once a night (22:11 UTC) through `dispatch_sweep_now`,
 * signed the way every sweeper here is:
 *
 *   X-Dispatch-Timestamp: <unix seconds>
 *   X-Dispatch-Signature: hex hmac-sha256 of the timestamp
 *
 * with the ALERTS sweep's secret, as /api/tasks/report-reminders is — nothing
 * new has to be put in the vault or on Vercel for this to run. Without the
 * secret set the endpoint refuses everything.
 *
 * ── Who decides what ───────────────────────────────────────────────────────
 * `face_unreferenced_photos()` decides WHICH: objects in the bucket more than
 * a day old that no enrolment, sample or check names. The day is the grace an
 * upload needs to be joined by its row. This route only deletes, through the
 * Storage API — Supabase refuses a direct DELETE on storage.objects, and the
 * file itself lives outside the database.
 *
 * Batches until the list comes back short, a batch deletes nothing (something
 * is refusing; tomorrow will find the same ones), or the time budget is spent.
 * Whatever is left is the next night's.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const TOLERANCE_SECONDS = 300;

const BUCKET = 'face-captures';

/** Paths per Storage delete. The API takes at most 1,000. */
const BATCH = 500;

const MAX_BATCHES = 20;

/** Stop starting new batches well before `maxDuration`. */
const TIME_BUDGET_MS = 40_000;

function unauthorised() {
  return NextResponse.json({ error: 'unauthorised' }, { status: 401 });
}

export async function POST(request: Request) {
  const secret = process.env.ALERTS_DISPATCH_SECRET;
  if (!secret) {
    return NextResponse.json({ error: 'The face photo sweep is not configured.' }, { status: 503 });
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

  const admin = createAdminClient();
  const started = Date.now();
  let found = 0;
  let removed = 0;

  for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
    const { data, error } = await admin.rpc('face_unreferenced_photos', { p_limit: BATCH });
    if (error) {
      console.error('[face] unreferenced photo list failed:', error.message);
      return NextResponse.json(
        { error: 'The leftover face photos could not be listed.', found, removed },
        { status: 500 },
      );
    }

    const paths = (data ?? []).filter((path): path is string => typeof path === 'string' && path !== '');
    if (paths.length === 0) break;
    found += paths.length;

    const { data: gone, error: removeError } = await admin.storage.from(BUCKET).remove(paths);
    if (removeError) {
      console.error('[face] leftover photo delete failed:', removeError.message);
      return NextResponse.json(
        { error: 'The leftover face photos could not be deleted.', found, removed },
        { status: 500 },
      );
    }

    const deleted = gone?.length ?? 0;
    removed += deleted;

    if (deleted === 0 || paths.length < BATCH || Date.now() - started > TIME_BUDGET_MS) break;
  }

  return NextResponse.json({ found, removed });
}
