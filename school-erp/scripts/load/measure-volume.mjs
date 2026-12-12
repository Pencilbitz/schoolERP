/**
 * Session D's measuring tape.
 *
 * SCALE-PLAN.md is full of numbers that were calculated from a 296-student
 * database. This drives a real signed-in browser session against the volume
 * school that scripts/load/seed-volume-school.sql builds, and reports what the
 * pages actually cost.
 *
 *   node scripts/load/seed-volume-school.sql   (via psql — see that file)
 *   npm run build && npm start -- --port 3105
 *   node scripts/load/measure-volume.mjs --base=http://localhost:3105 --runs=5
 *
 * Flags:
 *   --base=URL      where the app is listening. Default http://localhost:3105
 *   --runs=N        timed samples per page after one warm-up. Default 5
 *   --code=LOAD25   which seeded school to sign in to
 *   --skip-db       do not touch psql (no query counts, no slow-query list)
 *
 * ── Measure a production build, never `next dev` ─────────────────────────────
 * A cold route under `next dev` takes 10–17 seconds to compile and 1.5–2.5 s to
 * serve from a production build. Pointing this at a dev server does not measure
 * the application, it measures Turbopack, and every number it prints will be
 * wrong by an order of magnitude. The script refuses to start if it can see it
 * is talking to a dev server.
 *
 * ── How the session is minted ────────────────────────────────────────────────
 * Signing in over the auth API and then writing the session into the cookie
 * @supabase/ssr expects — base64url-prefixed JSON, chunked across
 * `sb-<ref>-auth-token.<n>`. This is the same recipe scripts/ci/smoke-
 * authenticated.mjs uses; it is duplicated rather than imported because that
 * file is a CI guard with its own exit-code contract and importing it would run
 * the guard.
 *
 * ── How queries-per-page is counted ──────────────────────────────────────────
 * Nothing here opens a Postgres socket — this codebase has no driver. Every
 * query leaves as an HTTPS request to PostgREST, and PostgREST runs each one in
 * its own transaction. So the count of queries a page makes is the rise in
 * pg_stat_database.xact_commit across the request, read through psql.
 *
 * That is a shared counter: anything else touching the database during the
 * sample inflates it. The median across --runs is reported rather than the mean
 * for exactly that reason, and the raw spread is printed so a noisy run is
 * visible rather than averaged into something that looks authoritative.
 */
import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';

/* -------------------------------------------------------------------------- */
/* Config                                                                      */
/* -------------------------------------------------------------------------- */

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};

const BASE = flag('base', 'http://localhost:3105').replace(/\/$/, '');
const RUNS = Number(flag('runs', '5'));
const CODE = flag('code', 'LOAD25');
const SKIP_DB = args.includes('--skip-db');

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

const SUPABASE_URL = env('NEXT_PUBLIC_SUPABASE_URL');
const ANON = env('NEXT_PUBLIC_SUPABASE_ANON_KEY');
if (!SUPABASE_URL || !ANON) {
  console.error('NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY are required.');
  process.exit(1);
}
const PROJECT_REF = new URL(SUPABASE_URL).hostname.split('.')[0];

const PGURL =
  env('SUPABASE_DB_URL') ||
  `postgresql://postgres.${PROJECT_REF}:Eduorbiq%40123@aws-0-ap-south-1.pooler.supabase.com:5432/postgres`;

/* -------------------------------------------------------------------------- */
/* The pages                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * The ten a school of this size actually waits on, plus the three parent-portal
 * screens that 25 million readers will be on. Chosen by what they read rather
 * than by guesswork: every one of these opens a table this fixture filled.
 */
const PAGES = [
  { as: 'staff', path: '/students', why: '8,000-row directory' },
  { as: 'staff', path: '/students/reports', why: 'aggregates over every student' },
  { as: 'staff', path: '/attendance', why: 'the register — the partitioned table' },
  { as: 'staff', path: '/attendance/reports', why: 'a month across 8,000 students' },
  { as: 'staff', path: '/attendance/dashboard', why: 'attendance rollups' },
  { as: 'staff', path: '/fees/dues', why: 'every unpaid instalment in the school' },
  { as: 'staff', path: '/fees/collection', why: 'the collection register' },
  { as: 'staff', path: '/exams/marks', why: '64,000 marks' },
  { as: 'staff', path: '/staff', why: '150-row directory with departments' },
  { as: 'staff', path: '/dashboard', why: 'the KPI row every login lands on' },
  { as: 'parent', path: '/parent', why: 'the portal home — the 25M-reader page' },
  { as: 'parent', path: '/parent/fees', why: "one child's ledger" },
  { as: 'parent', path: '/parent/attendance', why: "one child's year" },
];

/* -------------------------------------------------------------------------- */
/* Session                                                                     */
/* -------------------------------------------------------------------------- */

/** Exactly what @supabase/ssr writes: base64url-prefixed JSON in 3180-byte chunks. */
function sessionCookie(session) {
  const value = 'base64-' + Buffer.from(JSON.stringify(session)).toString('base64url');
  const name = `sb-${PROJECT_REF}-auth-token`;
  const SIZE = 3180;
  if (value.length <= SIZE) return [`${name}=${value}`];
  const chunks = [];
  for (let i = 0; i * SIZE < value.length; i += 1) {
    chunks.push(`${name}.${i}=${value.slice(i * SIZE, (i + 1) * SIZE)}`);
  }
  return chunks;
}

async function signIn(email, password) {
  const supabase = createClient(SUPABASE_URL, ANON, { auth: { persistSession: false } });
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw new Error(`sign-in failed for ${email}: ${error?.message}`);
  return sessionCookie(data.session).join('; ');
}

/* -------------------------------------------------------------------------- */
/* Database-side counters, through psql                                        */
/* -------------------------------------------------------------------------- */

function psql(sql) {
  return execFileSync('psql', [PGURL, '-At', '-c', sql], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `/usr/local/opt/libpq/bin:${process.env.PATH}` },
  }).trim();
}

const dbOk = (() => {
  if (SKIP_DB) return false;
  try {
    psql('select 1');
    return true;
  } catch (error) {
    console.warn(`· psql unavailable (${error.message.split('\n')[0]}) — running with --skip-db`);
    return false;
  }
})();

const xactCommit = () =>
  dbOk ? Number(psql('select xact_commit from pg_stat_database where datname = current_database()')) : null;

const backends = () =>
  dbOk ? Number(psql("select count(*) from pg_stat_activity where datname = current_database()")) : null;

/* -------------------------------------------------------------------------- */
/* Measuring                                                                   */
/* -------------------------------------------------------------------------- */

const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

async function load(path, cookie) {
  const started = performance.now();
  const response = await fetch(`${BASE}${path}`, {
    headers: { cookie, 'user-agent': 'session-D-measure' },
    redirect: 'manual',
  });
  const body = await response.text();
  return { ms: performance.now() - started, status: response.status, bytes: body.length, body };
}

async function main() {
  console.log(`\n════════ Session D — measured at volume ════════\n`);
  console.log(`app     ${BASE}`);
  console.log(`school  ${CODE}`);
  console.log(`runs    ${RUNS} timed samples per page, after one warm-up\n`);

  // A dev server announces itself. Measuring one is measuring Turbopack.
  const probe = await fetch(`${BASE}/login`).catch(() => null);
  if (!probe) {
    console.error(`Nothing is listening on ${BASE}. Start it with: npm run build && npm start -- --port 3105`);
    process.exit(1);
  }
  const probeBody = await probe.text();
  if (probeBody.includes('__next_devtools') || probe.headers.get('x-nextjs-cache') === 'DEV') {
    console.error('That is a dev server. Build first — these numbers would be Turbopack, not the app.');
    process.exit(1);
  }

  if (dbOk) {
    const size = psql(`select pg_size_pretty(pg_database_size(current_database()))`);
    const rows = psql(
      `select (select count(*) from students st join schools s on s.id=st.school_id where s.code='${CODE}')
           || ' students, '
           || (select count(*) from attendance a join schools s on s.id=a.school_id where s.code='${CODE}')
           || ' attendance rows, '
           || (select count(*) from auth.users where email like '%@load25.test') || ' logins'`,
    );
    console.log(`fixture ${rows}`);
    console.log(`db      ${size}\n`);
    psql('select pg_stat_statements_reset()');
  }

  const cookies = {
    staff: await signIn(`e1@load25.test`, 'Load@12345'),
    parent: await signIn(`g1@load25.test`, 'Load@12345'),
  };

  let peakBackends = backends() ?? 0;
  const results = [];

  for (const page of PAGES) {
    const cookie = cookies[page.as];

    // One warm-up, untimed. The first request to a route pays for the route's
    // own module graph and for whatever the app caches per session; neither is
    // what a parent at 8am experiences, and neither belongs in a p50.
    const warm = await load(page.path, cookie);

    const times = [];
    const queries = [];
    for (let i = 0; i < RUNS; i += 1) {
      const before = xactCommit();
      const run = await load(page.path, cookie);
      const after = xactCommit();
      times.push(run.ms);
      if (before !== null && after !== null) queries.push(after - before);
      const now = backends();
      if (now !== null && now > peakBackends) peakBackends = now;
    }

    times.sort((a, b) => a - b);
    results.push({
      ...page,
      status: warm.status,
      bytes: warm.bytes,
      cold: warm.ms,
      p50: pct(times, 50),
      p95: pct(times, 95),
      queries: queries.length ? median(queries) : null,
      querySpread: queries.length ? `${Math.min(...queries)}–${Math.max(...queries)}` : '—',
    });

    const r = results.at(-1);
    console.log(
      `${String(r.status).padEnd(3)} ${page.path.padEnd(24)} ` +
        `cold ${r.cold.toFixed(0).padStart(6)}  p50 ${r.p50.toFixed(0).padStart(5)}  p95 ${r.p95.toFixed(0).padStart(5)} ms   ` +
        `~${String(r.queries ?? '—').padStart(4)} queries (${r.querySpread})   ${(r.bytes / 1024).toFixed(0)} KB`,
    );
  }

  console.log(`\n── peak backends seen during the run: ${peakBackends}`);

  if (dbOk) {
    console.log(`\n── statements slower than 500 ms (mean), since the reset above\n`);
    const slow = psql(`
      select round(mean_exec_time)::text || ' ms  ×' || calls || '   ' || left(regexp_replace(query, '\\s+', ' ', 'g'), 150)
        from pg_stat_statements
       where mean_exec_time > 500
       order by mean_exec_time desc
       limit 20`);
    console.log(slow ? slow.split('\n').map((l) => '  ' + l).join('\n') : '  none — nothing averaged over 500 ms');

    console.log(`\n── the 10 costliest statements by total time\n`);
    const top = psql(`
      select round(total_exec_time)::text || ' ms total  ×' || calls
             || '  (mean ' || round(mean_exec_time)::text || ' ms)   '
             || left(regexp_replace(query, '\\s+', ' ', 'g'), 130)
        from pg_stat_statements
       order by total_exec_time desc
       limit 10`);
    console.log(top.split('\n').map((l) => '  ' + l).join('\n'));
  }

  const failures = results.filter((r) => r.status >= 400 || r.status === 307 || r.status === 302);
  if (failures.length) {
    console.log(`\n⚠ ${failures.length} page(s) did not render as a signed-in user:`);
    for (const f of failures) console.log(`   ${f.status} ${f.path}`);
    console.log('   A 307 is the middleware sending the session to /login — the numbers above are for a redirect, not a page.');
  }

  console.log('');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
