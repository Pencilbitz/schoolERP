import { createClient } from '@/lib/supabase/server';

/**
 * The chat presence heartbeat — stamps `profiles.last_seen_at` (0111) for the
 * caller, and nothing else.
 *
 * ── Why a route handler and not a server action ────────────────────────────
 * It was the `touchLastSeen` server action, called by every open tab of the
 * staff, parent and student shells. A server action answers with a fresh render
 * of the page it was called from whenever a cookie changes during the request —
 * and the proxy's idle stamp (`sr-last-active`) is such a cookie, merged into
 * the action's cookie store by Next. So each heartbeat re-rendered the whole
 * page behind it: 44 database calls on /dashboard, 19 on /parent, to write one
 * timestamp (measured 2026-12-03). A route handler renders nothing, whatever the
 * proxy writes on its response.
 *
 * ── Who may call it ────────────────────────────────────────────────────────
 * Any signed-in session, which is why the proxy lists it among the portal API
 * doors. It identifies the caller from the token's verified claims (local JWKS
 * check, no round trip) and writes through the caller's own RLS-bound client;
 * `profiles_update` (0001) confines that UPDATE to `id = auth.uid()`, so there
 * is no row here anybody can reach but their own. It reads no body.
 *
 * 401 rather than a redirect when there is no session: this runs on a timer,
 * and a heartbeat must never move the page.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'cache-control': 'no-store, max-age=0' };

export async function POST() {
  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const userId = claimsData?.claims?.sub;
  if (!userId) return new Response(null, { status: 401, headers: NO_STORE });

  const { error } = await supabase
    .from('profiles')
    .update({ last_seen_at: new Date().toISOString() })
    .eq('id', userId);

  if (error) {
    console.error('[chat] last_seen_at heartbeat failed:', error.message);
    return new Response(null, { status: 500, headers: NO_STORE });
  }
  return new Response(null, { status: 204, headers: NO_STORE });
}
