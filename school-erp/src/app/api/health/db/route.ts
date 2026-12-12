import { NextResponse } from 'next/server';

import { createClient } from '@/lib/supabase/server';

/**
 * The database half of "why is this slow?".
 *
 * The action watchdog calls this only after `/api/health/ping` has come back
 * quickly — so the person's internet is already known to be fine — and asks
 * how long one trivial query takes right now. The answer splits the remaining
 * cases: a slow query means the database is the bottleneck; a fast one means
 * the database is healthy and the action itself is simply doing a lot of work.
 *
 * `dbMs` is measured HERE, around the query alone, rather than by the browser.
 * The browser's clock would also include the network (already measured by the
 * ping) and, in development, the seconds Turbopack spends compiling this route
 * on first use — either would be reported as a slow database.
 *
 * The query is the smallest thing that still reaches Postgres: a HEAD request
 * for the caller's own profile row, so nothing is returned and RLS keeps it to
 * a row they could read anyway. It runs as the caller, not the service role.
 * The session middleware already turns away a request without a session; the
 * claims check below is the route guarding itself as well, so it never
 * depends on that list staying as it is.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Past this the probe gives up — the watchdog has stopped waiting by then. */
const QUERY_LIMIT_MS = 8_000;

const HEADERS = { 'cache-control': 'no-store, max-age=0' };

export async function GET() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) {
    return NextResponse.json({ ok: false, error: 'Sign in first.' }, { status: 401, headers: HEADERS });
  }

  const startedAt = performance.now();
  const { error } = await supabase
    .from('profiles')
    .select('id', { head: true })
    .eq('id', userId)
    .abortSignal(AbortSignal.timeout(QUERY_LIMIT_MS));
  const dbMs = Math.round(performance.now() - startedAt);

  // A failed or abandoned query is the database not answering, which is the
  // answer the caller came for — so it is a 503 carrying the time, not a 500.
  return NextResponse.json(
    { ok: !error, dbMs },
    { status: error ? 503 : 200, headers: HEADERS },
  );
}
