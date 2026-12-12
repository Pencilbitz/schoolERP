import type { SlowCause } from '@/lib/actions/failure-copy';

/**
 * Finds out WHY a request is slow, by measuring instead of guessing.
 *
 * `navigator.onLine` alone cannot answer it. It only says whether the device
 * has a network adapter that is up — a laptop on Wi-Fi with no internet behind
 * the router reads `true`, and so does a 2G phone that takes eight seconds per
 * request. So this asks the server directly, in two steps:
 *
 *   1. **Internet.** Time a ping to `/api/health/ping`, a route that does no
 *      work and is kept out of the session middleware. No answer → the internet
 *      (or the server) is unreachable. A slow answer → the internet is slow.
 *   2. **Database.** Only if the ping was quick. Ask `/api/health/db` to run one
 *      trivial query and report how long it took on the server. Slow or no
 *      answer → the database. Quick → nothing is wrong; the job is just big.
 *
 * At most three small requests, and only while something is already slow —
 * never on a timer, never on page load in production.
 */

export interface ConnectionReport {
  cause: SlowCause;
  /** Best round trip to the server, in ms. Absent when it never answered. */
  pingMs?: number;
  /** One trivial query, timed on the server, in ms. Absent when not measured. */
  dbMs?: number;
}

/** One ping longer than this is a slow connection, not a slow server. */
const SLOW_PING_MS = 1_500;
/** A one-row lookup on a healthy database is tens of milliseconds. */
const SLOW_DB_MS = 1_000;
/** How long one ping may take before it counts as no answer. */
const PING_TIMEOUT_MS = 4_000;
/** How long the database check may take before it counts as no answer. */
const DB_TIMEOUT_MS = 6_000;

export const PING_URL = '/api/health/ping';
export const DB_URL = '/api/health/db';

interface Timed {
  response?: Response;
  ms: number;
  timedOut: boolean;
}

async function timedFetch(url: string, timeoutMs: number, init: RequestInit = {}): Promise<Timed> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = performance.now();
  try {
    const response = await fetch(url, {
      ...init,
      cache: 'no-store',
      credentials: 'same-origin',
      signal: controller.signal,
    });
    return { response, ms: Math.round(performance.now() - startedAt), timedOut: false };
  } catch {
    return { ms: Math.round(performance.now() - startedAt), timedOut: controller.signal.aborted };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The best of up to two pings, or `null` if the server never answered.
 *
 * Two because the first can be unrepresentative — a cold connection, or in
 * development the route compiling — and the faster of two is the honest
 * figure. A first ping that already came back fast is enough on its own, and
 * one that timed out is not retried: four seconds of silence is the answer.
 */
async function measurePing(): Promise<number | null> {
  let best: number | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    // The query string defeats any cache between here and the server.
    const result = await timedFetch(`${PING_URL}?t=${Date.now()}`, PING_TIMEOUT_MS);
    if (result.response?.ok) {
      best = best === null ? result.ms : Math.min(best, result.ms);
      if (best < SLOW_PING_MS) break;
    } else if (result.timedOut) {
      break;
    }
  }
  return best;
}

/** Is the server reachable right now? Used after a request has already failed. */
export async function serverReachable(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  return (await measurePing()) !== null;
}

export async function checkConnection(): Promise<ConnectionReport> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { cause: 'offline' };
  }

  const pingMs = await measurePing();
  if (pingMs === null) return { cause: 'unreachable' };
  if (pingMs >= SLOW_PING_MS) return { cause: 'slow_internet', pingMs };

  /*
   * `redirect: 'manual'` because a login the session middleware does not let
   * through here (a family portal, a public page) is answered with a 307 to
   * its own front page — and following that would time the portal's HTML as if
   * it were the database. A redirect is "could not check", nothing more.
   */
  const db = await timedFetch(DB_URL, DB_TIMEOUT_MS, { redirect: 'manual' });

  // The internet just answered quickly, so silence now is behind the server.
  if (db.timedOut) return { cause: 'slow_database', pingMs };
  if (!db.response || db.response.type === 'opaqueredirect') return { cause: 'slow_server', pingMs };

  let body: { ok?: boolean; dbMs?: number } | null = null;
  try {
    body = (await db.response.json()) as { ok?: boolean; dbMs?: number };
  } catch {
    body = null;
  }
  if (!body || typeof body.dbMs !== 'number') return { cause: 'slow_server', pingMs };

  const dbMs = body.dbMs;
  if (body.ok === false || dbMs >= SLOW_DB_MS) return { cause: 'slow_database', pingMs, dbMs };
  return { cause: 'busy_task', pingMs, dbMs };
}

/**
 * Development only: touch both probe routes once, so Turbopack has compiled
 * them before they are needed. Otherwise the first real check would spend
 * seconds compiling and report a perfectly good connection as slow.
 */
export function warmConnectionCheck() {
  void timedFetch(PING_URL, PING_TIMEOUT_MS);
  void timedFetch(DB_URL, DB_TIMEOUT_MS, { redirect: 'manual' });
}

/** "120 ms" / "2.4 s" — short enough for one muted line. */
export function formatMs(ms: number): string {
  return ms < 1_000 ? `${ms} ms` : `${(ms / 1_000).toFixed(1)} s`;
}
