/**
 * Session E's acceptance test.
 *
 *   "Queue 10,000 messages, kill the worker mid-run, restart it.
 *    Every message sends EXACTLY ONCE. Paste the counts."
 *
 *   node scripts/load/outbox-exactly-once.mjs [--count=10000]
 *
 * ── What is real here and what is a fixture ─────────────────────────────────
 * REAL: the table, its partitions, the claim (`for update skip locked`), the
 * lease, the stale-claim recovery, the backoff, the per-school fan-out, and the
 * kill — this script SIGKILLs the worker's process group mid-batch, which is as
 * close to "the platform reclaimed the invocation" as a laptop gets. The worker
 * it kills runs `drainOutbox` itself, not a copy of it.
 *
 * A FIXTURE: the provider. `deliverToSink` writes the `message_log` row and
 * calls no gateway. Ten thousand real emails is not a test anybody runs twice,
 * and the question being asked — was anything lost, was anything sent twice —
 * is a question about the claim machinery, not about SMTP. The sink throws on a
 * production build.
 *
 * ── Why it kills a worker process and not the dev server ───────────────────
 * Because Next 16 refuses to start a second dev server in a checkout that
 * already has one, and this checkout usually does: other sessions work in it.
 * The route is a twenty-line HMAC wrapper around `drainOutbox`; the worker is
 * the thing worth killing. `scripts/load/outbox-worker.mjs` is that worker.
 *
 * ── How "exactly once" is counted ───────────────────────────────────────────
 * Every delivery writes one `message_log` row carrying the outbox row's id in
 * `outbox_id` (0435) — the real production column, not a fixture. So:
 *
 *   deliveries        = rows in message_log for this run
 *   distinct messages = distinct entity_id among them
 *
 * Lost   = queued − distinct.  Duplicated = deliveries − distinct.
 * Exactly once means both are nought.
 *
 * ── Why a throwaway school ─────────────────────────────────────────────────
 * So that a drain fired by anything else while this is running cannot send
 * these to a person. The probe school has no integration rows of its own, and
 * the platform's shared mail account is switched off, so the real sender would
 * refuse them before touching a network — twice over, since the channel is
 * email and nothing in this deployment can send email at all today.
 *
 * Its MESSAGES are deleted at the end and at the start; the school row is not.
 * See `emptyProbe` for why, and for the one line that removes it for good.
 */
import { spawn } from 'node:child_process';

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

/* -------------------------------------------------------------------------- */

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};

const COUNT = Number(flag('count', 10_000));
/** Messages per second per channel the worker is allowed while this runs. */
const RATE = Number(flag('rate', 10_000));
/** How many of one school's messages are in flight at once. */
const CONCURRENCY = Number(flag('concurrency', 32));
const PURPOSE = 'loadtest.outbox.exactly-once';
const SCHOOL_CODE = 'ZZOUTBOX';

const env = Object.fromEntries(
  readFileSync(new URL('../../.env.local', import.meta.url), 'utf8')
    .split('\n')
    .filter((l) => l.includes('=') && !l.trimStart().startsWith('#'))
    .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]),
);

const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const say = (line) => console.log(line);

/* -------------------------------------------------------------------------- */
/* The school this run happens in                                             */
/* -------------------------------------------------------------------------- */

async function findProbe() {
  const { data } = await admin
    .from('schools')
    .select('id')
    .eq('code', SCHOOL_CODE)
    .maybeSingle();
  return data?.id ?? null;
}

/**
 * Empty the probe school. The SCHOOL ROW ITSELF IS LEFT BEHIND on purpose.
 *
 * Deleting a school cascades across three hundred and ninety tables and takes
 * longer than the eight-second `statement_timeout` PostgREST runs under, so a
 * script that tried would time out halfway and leave a half-deleted tenant —
 * much worse than an empty one. The message rows are what this run created and
 * the message rows are what it removes; they delete on an index in under a
 * second, and the next run reuses the school.
 *
 * To be rid of it entirely, when the load testing is done:
 *
 *   psql "$DB" -c "begin read write; select public.purge_school(
 *      (select id from public.schools where code = 'ZZOUTBOX')); commit;"
 */
async function emptyProbe(schoolId) {
  if (!schoolId) return;
  await admin.from('message_outbox').delete().eq('school_id', schoolId);
  await admin.from('message_log').delete().eq('school_id', schoolId);

  /**
   * And what the run TAUGHT the platform.
   *
   * Every staged WhatsApp refusal writes a `channel_unreachable` row, and that
   * table is platform-wide by design — so a 50,000-message run leaves ten
   * thousand invented numbers in it that every school would then read before
   * every message. Found by looking after a run rather than by reasoning about
   * one, which is the usual way.
   */
  await admin.from('channel_unreachable').delete().like('recipient', '+9190000%');
}

async function makeProbe() {
  const existing = await findProbe();
  if (existing) {
    await emptyProbe(existing);
    return existing;
  }
  const { data, error } = await admin
    .from('schools')
    .insert({ code: SCHOOL_CODE, name: 'Outbox load test (throwaway)' })
    .select('id')
    .single();
  if (error) throw new Error(`could not create the probe school: ${error.message}`);
  return data.id;
}

/* -------------------------------------------------------------------------- */
/* The worker                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * `fileURLToPath`, never `.pathname`.
 *
 * This repository lives at ".../Deepak Personal/SchoolRadar". `URL.pathname`
 * percent-encodes the space, so the cwd handed to spawn is a directory that
 * does not exist and the failure arrives as `spawn ENOENT` — which reads like a
 * missing binary. It has cost this codebase the driver and about fifteen CI
 * guards already.
 */
const REPO = fileURLToPath(new URL('../../', import.meta.url));

/**
 * The school every worker this harness starts is confined to.
 *
 * Set once the probe school exists, and passed to every worker. Unscoped, a
 * `--sink` worker claims whatever is pending ANYWHERE and marks it sent
 * without sending it — six of DEMO's real messages went that way on
 * 2026-09-17, while this very test was running. `outbox-worker.mjs` now
 * refuses `--sink` without a school, so this is belt and braces.
 */
let probeSchoolId = null;

function startWorker(extra = []) {
  if (!probeSchoolId) throw new Error('startWorker before the probe school exists');
  const child = spawn(
    process.execPath,
    [
      '--experimental-strip-types',
      '--no-warnings',
      '--import',
      './scripts/load/worker-register.mjs',
      'scripts/load/outbox-worker.mjs',
      '--sink',
      '--refuse-whatsapp',
      `--school=${probeSchoolId}`,
      `--concurrency=${CONCURRENCY}`,
      ...extra,
    ],
    {
      cwd: REPO,
      // Its own process group, so the kill takes everything the worker started
      // with it. That is the point of the exercise.
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        ...env,
        /**
         * The pace is lifted for this run, and that is the honest thing to do.
         *
         * `Pace` holds each channel just below the rate a real gateway would
         * start refusing at — 10/s for SMS, 14/s for SES. Those limits belong to
         * the PROVIDER, and there is no provider here: the sink is a database
         * insert. Leaving them in place would measure the limiter, print a
         * number governed by a constant, and say nothing about whether the
         * machinery can carry a backlog.
         *
         * So the run measures what this application can move, and the report
         * says separately what a real gateway's rate implies. Two numbers, both
         * true, neither pretending to be the other.
         */
        OUTBOX_RATE_SMS: String(RATE),
        OUTBOX_RATE_WHATSAPP: String(RATE),
        OUTBOX_RATE_EMAIL: String(RATE),
      },
    },
  );

  const lines = [];
  child.stdout.on('data', (chunk) => {
    for (const line of String(chunk).split('\n').filter(Boolean)) lines.push(line);
  });
  child.stderr.on('data', (chunk) => {
    const text = String(chunk).trim();
    if (text) console.error(`  worker: ${text.split('\n')[0]}`);
  });
  child.on('error', (error) => console.error(`  worker would not start: ${error.message}`));

  return { child, lines };
}

function killWorker(worker) {
  try {
    process.kill(-worker.child.pid, 'SIGKILL');
  } catch {
    // Already gone.
  }
}

function waitForExit(worker) {
  return new Promise((resolve) => worker.child.on('exit', resolve));
}

/* -------------------------------------------------------------------------- */
/* Counting                                                                   */
/* -------------------------------------------------------------------------- */

async function tally(schoolId) {
  const counts = {};
  for (const status of ['pending', 'sending', 'sent', 'failed', 'skipped']) {
    const { count } = await admin
      .from('message_outbox')
      .select('id', { count: 'exact', head: true })
      .eq('school_id', schoolId)
      .eq('status', status);
    counts[status] = count ?? 0;
  }
  return counts;
}

/* -------------------------------------------------------------------------- */

async function main() {
  say(`\n─── Session E acceptance — ${COUNT.toLocaleString('en-IN')} messages ───\n`);

  const schoolId = await makeProbe();
  probeSchoolId = schoolId;
  say(`probe school ${SCHOOL_CODE} = ${schoolId}`);

  /* 1. Queue */
  const started = Date.now();
  const CHUNK = 1000;
  for (let i = 0; i < COUNT; i += CHUNK) {
    const rows = [];
    for (let n = i; n < Math.min(i + CHUNK, COUNT); n += 1) {
      /**
       * One in five is queued the way a school on the channel policy queues
       * them: WhatsApp, with the SMS wording held ready underneath.
       *
       * The worker is told to refuse every WhatsApp message, so each of these
       * has to travel the whole fallback path — refused, swapped, re-claimed,
       * delivered by SMS — and still arrive exactly once. Without them the test
       * proves durability and says nothing about the cost lever.
       */
      const routed = n % 5 === 0;

      rows.push({
        school_id: schoolId,
        channel: routed ? 'whatsapp' : 'email',
        recipient: routed ? `+9190000${String(n).padStart(5, '0')}` : `probe-${n}@example.invalid`,
        subject: routed ? null : `probe ${n}`,
        body: routed
          ? `WhatsApp wording for message ${n}.`
          : `Message number ${n} of the outbox acceptance test.`,
        // A spread across the ladder, so the claim order is exercised rather
        // than assumed: one in ten is urgent, three in ten are today's.
        priority: n % 10 === 0 ? 1 : n % 10 < 4 ? 3 : 5,
        purpose: PURPOSE,
        fallback_channel: routed ? 'sms' : null,
        fallback_body: routed ? `SMS wording for message ${n}.` : null,
      });
    }
    const { error } = await admin.from('message_outbox').insert(rows);
    if (error) throw new Error(`queueing failed at ${i}: ${error.message}`);
  }
  say(`queued  ${COUNT} in ${((Date.now() - started) / 1000).toFixed(1)}s`);

  /* 2. First worker, killed mid-run */
  say('\nstarting the worker…');
  const first = startWorker();

  const killAfter = Math.floor(COUNT * 0.3);
  let killed = false;
  let stalled = 0;

  while (!killed) {
    await sleep(200);
    const counts = await tally(schoolId);

    if (counts.sent >= killAfter) {
      killWorker(first);
      killed = true;
      say(`\nKILLED the worker with ${counts.sent} sent and ${counts.sending} in flight`);
      break;
    }

    if (counts.pending === 0 && counts.sending === 0) {
      say('\n  the queue emptied before the kill could land — rerun with a larger --count');
      break;
    }

    // A worker that died on its own tells us nothing about a kill.
    if (first.child.exitCode !== null) {
      throw new Error(`the worker exited by itself: ${first.lines.slice(-3).join(' | ')}`);
    }
    if ((stalled += 1) > 900) throw new Error('the worker sent nothing for three minutes');
  }

  await waitForExit(first);
  say(`  it had finished ${first.lines.filter((l) => l.startsWith('round')).length} round(s)`);

  const afterKill = await tally(schoolId);
  say(
    `after the kill: ${afterKill.sent} sent · ${afterKill.pending} pending · ` +
      `${afterKill.sending} stranded on a lease · ${afterKill.failed} failed · ${afterKill.skipped} skipped`,
  );

  /* 3. A fresh worker, and the lease that lets it in */
  //
  // A lease of nought stands in for the five minutes production waits before
  // deciding a dead worker is not coming back. Everything else about the
  // recovery is the production path: the same RPC, the same requeue, the same
  // claim. Run with the default lease this step would simply sit for five
  // minutes and then do exactly this.
  say('\nrestarting…');
  const second = startWorker(['--lease=0']);
  await waitForExit(second);
  for (const line of second.lines) say(`  ${line}`);

  const afterRestart = await tally(schoolId);
  if (afterRestart.pending > 0 || afterRestart.sending > 0) {
    // A backed-off row is waiting on a clock, not on a worker. Give it one more
    // pass rather than calling a delay a loss.
    say('  one more pass for anything still backing off…');
    const third = startWorker(['--lease=0']);
    await waitForExit(third);
    for (const line of third.lines) say(`  ${line}`);
  }

  /* 4. The counts */
  const final = await tally(schoolId);
  const { count: deliveries } = await admin
    .from('message_log')
    .select('id', { count: 'exact', head: true })
    .eq('school_id', schoolId)
    .not('outbox_id', 'is', null);

  // Distinct outbox ids among the delivery rows. Counted in pages because
  // PostgREST has no `count(distinct)` and 10,000 uuids is ten requests.
  const seen = new Set();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin
      .from('message_log')
      .select('outbox_id')
      .eq('school_id', schoolId)
      .not('outbox_id', 'is', null)
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const row of data ?? []) seen.add(row.outbox_id);
    if ((data ?? []).length < 1000) break;
  }

  const lost = COUNT - seen.size;
  const duplicated = (deliveries ?? 0) - seen.size;

  /** How the 10,000 actually left the building, by channel. */
  const byChannel = {};
  for (const channel of ['sms', 'whatsapp', 'email']) {
    const { count } = await admin
      .from('message_log')
      .select('id', { count: 'exact', head: true })
      .eq('school_id', schoolId)
      .eq('channel', channel)
      .not('outbox_id', 'is', null);
    byChannel[channel] = count ?? 0;
  }

  say('\n─── counts ───────────────────────────────────────────');
  say(`  queued                 ${COUNT}`);
  say(`  outbox sent            ${final.sent}`);
  say(`  outbox failed          ${final.failed}`);
  say(`  outbox skipped         ${final.skipped}`);
  say(`  outbox still pending   ${final.pending}`);
  say(`  deliveries recorded    ${deliveries ?? 0}`);
  say(`    by SMS (fallen back) ${byChannel.sms}`);
  say(`    by WhatsApp          ${byChannel.whatsapp}`);
  say(`    by email             ${byChannel.email}`);
  say(`  distinct messages      ${seen.size}`);
  say(`  LOST                   ${lost}`);
  say(`  DUPLICATED             ${duplicated}`);
  say('──────────────────────────────────────────────────────');

  const passed = lost === 0 && duplicated === 0 && final.sent === COUNT;
  say(passed ? '\n  PASSED — every message sent exactly once.\n' : '\n  FAILED\n');

  await emptyProbe(schoolId);
  process.exit(passed ? 0 : 1);
}

main().catch(async (error) => {
  console.error(`\n  the run broke: ${error.message}\n`);
  try {
    await emptyProbe(await findProbe());
  } catch {
    console.error(`  wreckage left behind in the school with code ${SCHOOL_CODE}.`);
  }
  process.exit(1);
});
