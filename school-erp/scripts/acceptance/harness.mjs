/**
 * The acceptance harness: real logins, real request scopes, real measurements.
 *
 * An ACTOR is one member of staff with a real `auth.users` row, a real signed
 * session, and a cookie jar of their own. `actor.run(fn)` executes `fn` inside
 * a request scope carrying that jar, so anything it calls — a server action, a
 * query module, `getSession()` — behaves exactly as it does behind a browser:
 * the Zod schema runs, `requirePage()` checks the grant, and every read goes
 * out under the actor's own JWT with RLS applied.
 *
 * Two things this deliberately does NOT do, because pretending otherwise would
 * make the numbers dishonest:
 *
 *   * It does not render. A page's React work is not in these timings, so a
 *     figure here is the DATA cost of a screen, not the screen. The page-level
 *     numbers come from `04-concurrency.mjs`, which requests real URLs.
 *   * It does not share a client between actors. Each holds its own, because a
 *     shared one would hide exactly the cross-tenant bleed the run is looking
 *     for.
 */
import { admin, anonClient, PROJECT_REF, SUPABASE_URL } from './env.mjs';
import { makeCookieJar, withRequest } from './request-context.mjs';

const AUTH_COOKIE = `sb-${PROJECT_REF}-auth-token`;
const CHUNK = 3180;

/** The cookie `@supabase/ssr` would have written for this session. */
export function sessionCookies(session) {
  const value = 'base64-' + Buffer.from(JSON.stringify(session)).toString('base64url');
  if (value.length <= CHUNK) return { [AUTH_COOKIE]: value };
  const jar = {};
  for (let i = 0; i * CHUNK < value.length; i += 1) {
    jar[`${AUTH_COOKIE}.${i}`] = value.slice(i * CHUNK, (i + 1) * CHUNK);
  }
  return jar;
}

/* -------------------------------------------------------------------------- */
/* Actors                                                                     */
/* -------------------------------------------------------------------------- */

export async function signInActor({ email, password, label, school }) {
  const client = anonClient();
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`${label} (${email}) could not sign in: ${error.message}`);

  const cookies = makeCookieJar(sessionCookies(data.session));

  return {
    label,
    email,
    school,
    userId: data.user.id,
    accessToken: data.session.access_token,
    cookies,
    /** Point this actor at one academic year, as the year picker does. */
    selectYear(sessionId) {
      cookies.set('erp_ay', sessionId);
    },
    /** Run `fn` inside this actor's request. */
    run(fn) {
      return withRequest(cookies, fn);
    },
    /** The cookie header a real browser would send. */
    cookieHeader() {
      return cookies.toString();
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Timing                                                                     */
/* -------------------------------------------------------------------------- */

export function stats(samples) {
  if (samples.length === 0) return { n: 0 };
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  return {
    n: sorted.length,
    min: +sorted[0].toFixed(1),
    p50: +at(0.5).toFixed(1),
    p95: +at(0.95).toFixed(1),
    max: +sorted[sorted.length - 1].toFixed(1),
    mean: +(sorted.reduce((a, b) => a + b, 0) / sorted.length).toFixed(1),
  };
}

/**
 * Call a server action and keep the run alive whatever it does.
 *
 * `requirePage()` answers a denial with `redirect()`, which THROWS — that is
 * correct behaviour in a request and fatal in a script, because one denied
 * action would end the stage and take every later step's evidence with it. So a
 * redirect is unwrapped into a value: `{ ok: false, denied: '<page>' }`, which
 * is a finding rather than a crash, and tells the report exactly which grant
 * was missing.
 */
export async function attempt(fn) {
  try {
    return await fn();
  } catch (error) {
    const digest = String(error?.digest ?? '');
    if (digest.startsWith('NEXT_REDIRECT')) {
      const to = error.redirectTo ?? digest.split(';')[2] ?? '';
      const denied = /[?&]denied=([^&]+)/.exec(to)?.[1] ?? null;
      return { ok: false, redirected: to, denied, error: denied ? `denied: ${denied}` : `redirected to ${to}` };
    }
    if (digest.startsWith('NEXT_HTTP_ERROR_FALLBACK')) {
      return { ok: false, error: 'notFound()' };
    }
    return { ok: false, error: error?.message ?? String(error), threw: true };
  }
}

export async function timed(label, fn) {
  const started = performance.now();
  try {
    const value = await fn();
    return { label, ms: performance.now() - started, ok: true, value };
  } catch (error) {
    return { label, ms: performance.now() - started, ok: false, error };
  }
}

/* -------------------------------------------------------------------------- */
/* Findings                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * One list, collected across every stage, written out as JSON at the end.
 *
 * A finding is not a failed assertion — it is anything the run learned that a
 * person should read. `severity` is the only thing that decides whether the
 * launch verdict can be "go".
 */
export class Report {
  constructor(stage) {
    this.stage = stage;
    this.findings = [];
    this.metrics = {};
    this.started = new Date().toISOString();
  }

  finding(severity, title, detail, extra = {}) {
    const row = { severity, title, detail, stage: this.stage, ...extra };
    this.findings.push(row);
    const mark = { blocker: '✖', major: '▲', minor: '·', info: 'ℹ' }[severity] ?? '?';
    console.log(`  ${mark} [${severity}] ${title}`);
    if (detail) console.log(`      ${String(detail).split('\n').join('\n      ')}`);
    return row;
  }

  metric(key, value) {
    this.metrics[key] = value;
    return value;
  }

  get blockers() {
    return this.findings.filter((f) => f.severity === 'blocker');
  }
}

/* -------------------------------------------------------------------------- */
/* Small helpers                                                              */
/* -------------------------------------------------------------------------- */

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Refuse to start until the database is answering normally.
 *
 * Applying DDL makes PostgREST reload its schema cache — a recursive
 * `base_types` query plus a `pg_timezone_names` scan — and on two burstable
 * vCPUs that saturates the instance. Anything measured in that window looks
 * broken: on 2026-09-18 a run immediately after migration 0487 produced nine
 * "major" findings across the admission funnel and the composer, every one of
 * them `canceling statement due to statement timeout` or `Could not query the
 * database for the schema cache`. Re-run on a settled instance, all nine were
 * gone and both schools walked an enquiry to admission.
 *
 * That is the worst possible failure for a test suite: it does not go red, it
 * goes CONFIDENTLY WRONG, and the findings read like product defects. So the
 * stages ask first, and say plainly when they are waiting.
 *
 * ── Why the threshold is 400ms and not 600ms ───────────────────────────────
 * 600 was too loose. A concurrency ramp run straight after the scale stage's
 * bulk writes passed the guard at ~500ms and then measured a p95 of 18.7
 * SECONDS at 16 concurrent — 22x the single-user p95, which reads as a scale
 * cliff. Two further runs behind a 400ms gate measured 2.5x and 3.5x. The
 * cliff was the database still catching up, and it would have gone into the
 * report as a property of the product.
 */
export async function awaitSettledDatabase({ probes = 12, gapMs = 15_000, goodMs = 400 } = {}) {
  for (let i = 0; i < probes; i += 1) {
    const started = performance.now();
    const { error } = await admin.from('schools').select('id').limit(1);
    const ms = performance.now() - started;

    if (!error && ms < goodMs) {
      if (i > 0) console.log(`  database settled after ${i} wait(s) (${ms.toFixed(0)}ms)`);
      return { settled: true, ms: +ms.toFixed(0), waits: i };
    }
    console.log(
      `  waiting for the database — ${error ? error.message.slice(0, 60) : `${ms.toFixed(0)}ms`}` +
      ` (probe ${i + 1}/${probes})`,
    );
    if (i < probes - 1) await sleep(gapMs);
  }
  console.log('  the database is still slow; results from this run are not trustworthy');
  return { settled: false };
}

/** Run `items` through `fn` with at most `limit` in flight. */
export async function pooled(items, limit, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (cursor < items.length) {
        const index = cursor++;
        results[index] = await fn(items[index], index);
      }
    }),
  );
  return results;
}

/**
 * A read whose failure cannot be mistaken for an empty table.
 *
 * `const { data } = await admin.from(...)` is the shape every one of these
 * scripts reached for first, and it is a trap: on error `data` is null, the
 * loop that follows runs zero times, and the stage reports "0 saved" with no
 * finding at all. That is exactly how one school in this run recorded zero
 * attendance while the other recorded 1,210 — an 8-second statement timeout on
 * one read, silently swallowed, and the difference looked like a tenant bug.
 *
 * It is the same mistake `scripts/ci/number-series.mjs` made with a discarded
 * delete error, which leaked 56 probe schools over eighteen days. So reads that
 * drive work go through here, and a failure is thrown rather than counted as
 * nothing.
 */
export async function mustRead(label, query) {
  const { data, error } = await query;
  if (error) throw new Error(`${label}: ${error.message}${error.code ? ` (${error.code})` : ''}`);
  return data ?? [];
}

export { admin, anonClient, SUPABASE_URL, PROJECT_REF };
