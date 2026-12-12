/**
 * How many people can read from this database at the same time?
 *
 * ── Why this measures PostgREST and not the app ────────────────────────────
 * Nothing in this codebase opens a Postgres socket. There is no `pg`, no
 * Prisma, no connection string — every query in 521 pages and 120 action files
 * goes out as HTTPS to PostgREST, which holds its own small pool of real
 * connections and hands them out request by request. So "the app's connection
 * pool" is not a thing this repository owns, and `max_connections = 60` is not
 * a wall the app can walk into by opening too many sockets. The wall it CAN
 * walk into is PostgREST's pool: ten connections, shared by every reader.
 *
 * Firing N requests at a page would measure Next.js rendering. Firing them at
 * PostgREST measures the thing under question. That is what this does.
 *
 *   node scripts/load/rest-concurrency.mjs               # 200 at once
 *   node scripts/load/rest-concurrency.mjs 50
 *   node scripts/load/rest-concurrency.mjs 200 --rounds=3
 *
 * ── Reading the output ─────────────────────────────────────────────────────
 * Saturation does NOT look like errors. A saturated pool looks like every
 * request succeeding and the tail getting longer — requests queue inside
 * PostgREST rather than being refused. So compare p95 against the single-
 * request baseline: a p95 of 8x the baseline at 200 concurrent means roughly
 * 8 requests deep in a queue, and the next page load waits behind them.
 *
 * An actual refusal shows up as a 503 with a PGRST message, or as a socket
 * error. Those are counted separately and named.
 */
import { existsSync, readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const N = Number(args.find((a) => /^\d+$/.test(a)) ?? 200);
const ROUNDS = Number(args.find((a) => a.startsWith('--rounds='))?.slice(9) ?? 1);
const TABLE = args.find((a) => a.startsWith('--table='))?.slice(8) ?? 'schools';
/**
 * The whole rest path, when a one-row read is too cheap to say anything. Ten
 * connections serve a sub-millisecond query thousands of times a second; the
 * pool only becomes a ceiling when each query HOLDS a connection for a while,
 * and that needs a query that does work.
 *
 *   --path='attendance?select=student_id,status&order=date.desc&limit=2000'
 */
const PATH = args.find((a) => a.startsWith('--path='))?.slice(7) ?? null;

const fileEnv = (() => {
  const path = new URL('../../.env.local', import.meta.url);
  if (!existsSync(path)) return {};
  return Object.fromEntries(
    readFileSync(path, 'utf8')
      .split('\n')
      .filter((l) => l.includes('=') && !l.trimStart().startsWith('#'))
      .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]),
  );
})();
const env = (name) => process.env[name] || fileEnv[name] || null;

const URL_BASE = env('NEXT_PUBLIC_SUPABASE_URL');
const KEY = env('SUPABASE_SERVICE_ROLE_KEY') || env('NEXT_PUBLIC_SUPABASE_ANON_KEY');
if (!URL_BASE || !KEY) {
  console.error('NEXT_PUBLIC_SUPABASE_URL and a key are required (.env.local or the environment).');
  process.exit(1);
}

const target = `${URL_BASE}/rest/v1/${PATH ?? `${TABLE}?select=id&limit=1`}`;

async function one() {
  const started = performance.now();
  try {
    const response = await fetch(target, {
      headers: { apikey: KEY, authorization: `Bearer ${KEY}` },
    });
    const body = await response.text();
    return {
      ms: performance.now() - started,
      status: response.status,
      // PostgREST says so in the body when it cannot get a connection.
      refused: response.status >= 500 && /connection|pool|PGRST/i.test(body),
      note: response.ok ? null : body.slice(0, 160),
    };
  } catch (error) {
    return { ms: performance.now() - started, status: 0, refused: true, note: error.message };
  }
}

const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];

console.log(`target   ${target}`);
console.log(`baseline (one request at a time, 5 samples)`);
const base = [];
for (let i = 0; i < 5; i += 1) base.push((await one()).ms);
base.sort((a, b) => a - b);
const baseline = base[2];
console.log(`  median ${baseline.toFixed(0)} ms\n`);

for (let round = 1; round <= ROUNDS; round += 1) {
  const started = performance.now();
  const results = await Promise.all(Array.from({ length: N }, () => one()));
  const wall = performance.now() - started;

  const times = results.map((r) => r.ms).sort((a, b) => a - b);
  const statuses = results.reduce((acc, r) => ({ ...acc, [r.status]: (acc[r.status] ?? 0) + 1 }), {});
  const refused = results.filter((r) => r.refused);

  console.log(`round ${round}: ${N} concurrent`);
  console.log(`  status      ${Object.entries(statuses).map(([s, c]) => `${s}×${c}`).join('  ')}`);
  console.log(`  connection errors  ${refused.length}${refused.length ? ` — e.g. ${refused[0].note}` : ''}`);
  console.log(
    `  p50 ${pct(times, 50).toFixed(0)}  p95 ${pct(times, 95).toFixed(0)}  p99 ${pct(times, 99).toFixed(0)}  max ${times.at(-1).toFixed(0)} ms` +
      `   (p95 is ${(pct(times, 95) / baseline).toFixed(1)}x the baseline)`,
  );
  console.log(`  wall ${wall.toFixed(0)} ms — ${(N / (wall / 1000)).toFixed(0)} req/s\n`);
}
