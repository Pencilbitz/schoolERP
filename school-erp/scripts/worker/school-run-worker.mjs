/**
 * The process that does five hundred schools' hourly work at the same time.
 *
 * ── What it is ─────────────────────────────────────────────────────────────
 * A loop. It asks the database for a school nobody else is holding, does that
 * school's work, writes down how it went, and asks again. Run two of these and
 * two schools are swept at once; run twenty and twenty are. There is no broker,
 * no Redis, no queue library and nothing to configure when the number changes —
 * `claim_school_runs` uses FOR UPDATE SKIP LOCKED, so workers that have never
 * heard of each other cannot take the same row.
 *
 * ── Why it is not on Vercel ────────────────────────────────────────────────
 * Vercel kills a function at 60 seconds, and the thing this replaces died of
 * exactly that. But note what is NOT being moved here: the sweep itself still
 * runs in the Next.js app, over HTTP, one request per school. That is the point
 * of the split. A single school's sweep finishes in seconds and fits inside a
 * function's budget comfortably; it was only ever the five hundred of them in
 * series that could not. What needs to be always-on is the thing that keeps
 * asking — a few MB of loop — and that is all that lives in the container.
 *
 * The alternative, moving the sending into the worker, would mean a second copy
 * of the templates, the audience resolution and the messaging adapters, in a
 * process with a different deploy cadence to the app that owns them. Two copies
 * of the sentence a parent receives is not a scaling design.
 *
 * ── Running it ─────────────────────────────────────────────────────────────
 *   npm run worker                       # against DISPATCH_BASE_URL
 *   npm run worker -- --once             # claim what is pending, then exit
 *   npm run worker -- --job-types=alerts
 *
 * Environment (real env wins; `.env.local` is the developer's fallback):
 *   NEXT_PUBLIC_SUPABASE_URL      the project
 *   SUPABASE_SERVICE_ROLE_KEY     school_runs is service-role only, by design
 *   DISPATCH_BASE_URL             where the app is
 *   ALERTS_DISPATCH_SECRET        the same secret the route already checks
 *   WORKER_ID                     defaults to the hostname
 *   WORKER_CONCURRENCY            schools in flight at once (default 10)
 *   WORKER_POLL_MS                pause when there is nothing to do (default 5000)
 */
import { existsSync, readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { hostname } from 'node:os';

import { createClient } from '@supabase/supabase-js';

const args = process.argv.slice(2);
const flag = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=').slice(1).join('=');
const ONCE = args.includes('--once');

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
const SERVICE_KEY = env('SUPABASE_SERVICE_ROLE_KEY');
const BASE = flag('base') ?? env('DISPATCH_BASE_URL') ?? 'http://localhost:3000';
const WORKER_ID = env('WORKER_ID') ?? `${hostname()}:${process.pid}`;
const CONCURRENCY = Number(flag('concurrency') ?? env('WORKER_CONCURRENCY') ?? 10);
const POLL_MS = Number(env('WORKER_POLL_MS') ?? 5000);
const JOB_TYPES = (flag('job-types') ?? 'alerts').split(',').map((s) => s.trim()).filter(Boolean);

/**
 * Every job type this worker knows how to carry out.
 *
 * A job type with no entry here is left in the queue rather than claimed and
 * failed — a worker on an old image must not consume and bury work that a
 * newer one would have done. Sessions after this one add a line each.
 */
const JOBS = {
  alerts: {
    path: '/api/communication/alerts-dispatch',
    secret: 'ALERTS_DISPATCH_SECRET',
  },
};

function die(message) {
  console.error(`worker: ${message}`);
  process.exit(1);
}

if (!SUPABASE_URL || !SERVICE_KEY) {
  die('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');
}

const unknown = JOB_TYPES.filter((t) => !JOBS[t]);
if (unknown.length > 0) die(`no job body for: ${unknown.join(', ')}`);

for (const type of JOB_TYPES) {
  if (!env(JOBS[type].secret)) die(`${JOBS[type].secret} is not set — ${type} would 503 every time.`);
}

const db = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

/**
 * One school's work, as an HTTP call the app already knows how to authenticate.
 *
 * The signature is over the timestamp alone, which is what the route has
 * checked since it was written. It is a replay window of five minutes against
 * an endpoint that is idempotent within an hour, not a message authentication
 * of the body — worth saying plainly rather than implying otherwise by signing
 * something more and changing what the route verifies.
 */
async function runSchool(run) {
  const job = JOBS[run.job_type];
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac('sha256', env(job.secret)).update(timestamp).digest('hex');

  const response = await fetch(`${BASE}${job.path}`, {
    method: 'POST',
    headers: {
      'x-dispatch-timestamp': timestamp,
      'x-dispatch-signature': signature,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ school_id: run.school_id, run_at: run.run_at }),
  });

  const raw = await response.text();
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    // A load balancer's HTML, or nothing at all. Bounded either way — this
    // string ends up in `school_runs.error`, five hundred rows at a time.
    body = { error: raw.slice(0, 500) };
  }

  if (!response.ok) {
    throw new Error(`${response.status} ${typeof body.error === 'string' ? body.error : raw.slice(0, 200)}`);
  }

  return body;
}

/**
 * How a run is named in the log.
 *
 * The hour is not decoration. Two rows for the same school in one batch is the
 * normal state — they are different hours, one of them probably a catch-up —
 * and a line that printed only the school id made that look exactly like the
 * same row claimed twice, which is the one thing this design must never do.
 */
function label(run) {
  const hour = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(run.run_at));
  return `${run.job_type} ${run.school_id} @${hour}IST`;
}

/** Claim, carry out, and record — one school, all the way through. */
async function carryOut(run) {
  const started = Date.now();
  try {
    const result = await runSchool(run);
    const { error } = await db.rpc('finish_school_run', {
      p_id: run.id,
      p_run_at: run.run_at,
      p_result: result,
    });
    if (error) throw new Error(`finish failed: ${error.message}`);
    console.log(`  ✓ ${label(run)} ${Date.now() - started}ms`);
    return 'done';
  } catch (failure) {
    /**
     * A school that failed must not take the worker with it.
     *
     * This catch is the acceptance test's second half: corrupt one school's
     * data and the other 499 still finish. The only way that holds is if
     * everything from the fetch to the bookkeeping is inside it — including
     * the bookkeeping, because a database hiccup while recording a failure is
     * itself a failure that would otherwise escape the loop.
     */
    const { data: status, error } = await db.rpc('fail_school_run', {
      p_id: run.id,
      p_run_at: run.run_at,
      p_error: String(failure?.message ?? failure),
    });
    const settled = error ? 'unrecorded' : status;
    console.log(
      `  ✗ ${label(run)} ${Date.now() - started}ms — ${failure?.message ?? failure}` +
        ` [${settled === 'pending' ? 'will retry' : settled}]`,
    );
    return 'failed';
  }
}

/**
 * Stopping without dropping anything.
 *
 * On SIGTERM the loop stops claiming and waits for the schools already in
 * flight. A run abandoned anyway — SIGKILL, an OOM — is not lost either: it
 * sits in `running` until `reap_stale_school_runs` returns it, three minutes
 * later. Both paths exist because only one of them is polite.
 */
let draining = false;
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    if (draining) process.exit(130);
    draining = true;
    console.log(`\nworker: ${signal} — finishing what is in flight, not claiming more`);
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  console.log(
    `worker ${WORKER_ID} — ${JOB_TYPES.join(',')} · ${CONCURRENCY} at a time · ${BASE}`,
  );

  let done = 0;
  let failed = 0;

  while (!draining) {
    const { data: claimed, error } = await db.rpc('claim_school_runs', {
      p_worker: WORKER_ID,
      p_job_types: JOB_TYPES,
      p_limit: CONCURRENCY,
    });

    if (error) {
      // A database that cannot be reached is not a reason to exit — it is
      // almost always a reason to wait. Exiting makes the container restart
      // loop, which is the same wait with worse logs.
      console.error(`worker: claim failed — ${error.message}`);
      if (ONCE) break;
      await sleep(POLL_MS);
      continue;
    }

    const runs = claimed ?? [];
    if (runs.length === 0) {
      if (ONCE) break;
      await sleep(POLL_MS);
      continue;
    }

    /**
     * The whole batch at once. Repo rule 1 — no `await` inside a loop over
     * school data — is not a style preference here: awaiting each school in
     * turn would rebuild, inside this file, precisely the queue this session
     * removed from the route.
     */
    const outcomes = await Promise.all(runs.map(carryOut));
    done += outcomes.filter((o) => o === 'done').length;
    failed += outcomes.filter((o) => o === 'failed').length;
  }

  console.log(`\nworker ${WORKER_ID} — ${done} done, ${failed} failed`);
  process.exit(0);
}

main().catch((error) => die(error?.stack ?? String(error)));
