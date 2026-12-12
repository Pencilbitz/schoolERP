/**
 * The internet half of "why is this slow?" — answered in a few milliseconds.
 *
 * When a save hangs, the action watchdog (`components/feedback/action-watchdog`)
 * asks two questions: can this device reach the server at all, and how long
 * does one round trip take? This route is the thing it times. It does no work
 * of any kind — no session, no database, no body — so the time it takes is the
 * network and nothing else. A slow answer here means the person's connection is
 * slow; a fast one means the delay is somewhere behind the server.
 *
 * That only holds while nothing runs in front of it, which is why `proxy.ts`
 * leaves this path out of its matcher. Passing through the session middleware
 * would put a token check and a `my_session_gate` database call in front of
 * every ping, and a slow database would then read as a slow internet — the
 * exact confusion this route exists to remove. It would also stamp the idle
 * cookie, so a probe could keep an abandoned session alive.
 *
 * Safe to expose without a session: it reads nothing, writes nothing and
 * returns nothing but a status code.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const HEADERS = { 'cache-control': 'no-store, max-age=0' };

export function GET() {
  return new Response(null, { status: 204, headers: HEADERS });
}

export function HEAD() {
  return new Response(null, { status: 204, headers: HEADERS });
}
