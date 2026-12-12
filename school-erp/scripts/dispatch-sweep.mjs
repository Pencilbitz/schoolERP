/**
 * The scheduler's hand on the seven sweepers.
 *
 * ── Why this script exists ──────────────────────────────────────────────────
 * Seven routes in this application run on a clock rather than in response to
 * something a person did:
 *
 *   /api/communication/dispatch            scheduled campaigns + exam results
 *   /api/communication/alerts-dispatch     birthdays, absence runs, expiries
 *   /api/library/notifications-dispatch    due, overdue, reservation-ready
 *   /api/attendance/report-dispatch        the monthly report email
 *   /api/chat/scheduled-dispatch           chat written now, sent later
 *   /api/billing/invoice-sweep             schools billed, then partners owed
 *   /api/communication/outbox-drain        everything the five above queued
 *
 * Every one of them refuses an unsigned call, and rightly — an open sweeper can
 * spend a school's SMS balance. Each expects the same three things: its own
 * secret in the server environment, a unix timestamp, and an HMAC-SHA256 of
 * that timestamp in hex. Signing it is four lines, and writing those four lines
 * into a crontab by hand is how one of them ends up unscheduled for a year.
 *
 * So: one entry point, called on a timer.
 *
 *   npm run sweep                        # localhost:3000
 *   npm run sweep -- https://erp.example.com
 *   npm run sweep -- --only=alerts
 *   npm run sweep -- --only=outbox     # just empty the queue
 *
 * ── Why hourly, and not more often ──────────────────────────────────────────
 * The alert sweep reads each rule's `send_hour` and does nothing in any other
 * hour, so calling it more often than hourly cannot send anything twice — but
 * it also cannot send anything sooner. Every other route is guarded against
 * repeats by its own log table rather than by the interval. Hourly is the
 * cheapest schedule that keeps the "at 09:00" promise the alerts screen makes.
 *
 * The outbox drain is the exception and does NOT want hourly: a queue is only
 * as fast as the thing that empties it, and an hour of latency on an absence
 * message is an absence message nobody wants. It runs here as well, so that a
 * message queued by the sweep above it goes out in the same run, and on its own
 * five-minute schedule the rest of the time. Calling it twice at once is safe —
 * claims are `for update skip locked`, so the second run steps over what the
 * first is holding.
 *
 * ── What a missing secret means ─────────────────────────────────────────────
 * A route whose secret is unset answers 503 and sends nothing. That is reported
 * here as SKIPPED rather than as a failure, because "we have not turned this on
 * yet" and "the sweep is broken" are different states and a scheduler that
 * alerts on the first will be muted before it can report the second.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';

const args = process.argv.slice(2);
const only = args.find((a) => a.startsWith('--only='))?.slice('--only='.length) ?? null;

/**
 * The real environment wins.
 *
 * `.env.local` is the developer's copy and is absent on a deploy host, where
 * the secrets arrive as real environment variables. Reading the file second and
 * only as a fallback means the same script serves both without a flag.
 */
const fileEnv = (() => {
  const path = new URL('../.env.local', import.meta.url);
  if (!existsSync(path)) return {};
  return Object.fromEntries(
    readFileSync(path, 'utf8')
      .split('\n')
      .filter((l) => l.includes('=') && !l.trimStart().startsWith('#'))
      .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]),
  );
})();

const env = (name) => process.env[name] || fileEnv[name] || null;

const BASE =
  args.find((a) => a.startsWith('http')) ??
  env('DISPATCH_BASE_URL') ??
  'http://localhost:3000';

const SWEEPS = [
  {
    name: 'campaigns',
    path: '/api/communication/dispatch',
    secret: 'COMMUNICATION_DISPATCH_SECRET',
    what: 'scheduled campaigns and exam results',
  },
  {
    name: 'alerts',
    path: '/api/communication/alerts-dispatch',
    secret: 'ALERTS_DISPATCH_SECRET',
    what: 'birthdays, absence runs, document expiry',
  },
  {
    name: 'library',
    path: '/api/library/notifications-dispatch',
    secret: 'LIBRARY_NOTIFICATIONS_DISPATCH_SECRET',
    what: 'due, overdue, reservation ready',
  },
  {
    name: 'attendance',
    path: '/api/attendance/report-dispatch',
    secret: 'ATTENDANCE_REPORT_DISPATCH_SECRET',
    what: 'the monthly attendance report',
  },
  {
    name: 'chat',
    path: '/api/chat/scheduled-dispatch',
    secret: 'CHAT_SCHEDULED_DISPATCH_SECRET',
    what: 'chat messages written now and sent later',
  },
  {
    name: 'billing',
    path: '/api/billing/invoice-sweep',
    secret: 'BILLING_INVOICE_DISPATCH_SECRET',
    what: 'schools billed on their own cycle, then each partner owed their share',
  },
  /**
   * 0647. Signs with the alerts secret on purpose — see the route. It rings the
   * bell and the phone itself rather than queueing, so its place before the
   * drain is not load-bearing.
   */
  {
    name: 'tasks',
    path: '/api/tasks/report-reminders',
    secret: 'ALERTS_DISPATCH_SECRET',
    what: 'progress updates a task asks for, due or overdue (15:00–19:59 school time)',
  },
  /**
   * 0649. Nightly on pg_cron; here so it can be run by hand. Alerts secret on
   * purpose, as above. It only deletes photos no record names that are more
   * than a day old, so an extra run any hour of the day is harmless.
   */
  {
    name: 'face-photos',
    path: '/api/attendance/face-photo-sweep',
    secret: 'ALERTS_DISPATCH_SECRET',
    what: 'face photos no record names, more than a day old',
  },
  /**
   * LAST on purpose.
   *
   * The four sweeps above no longer send anything: since 0430 they queue, and
   * this is what empties the queue. Running it last means a birthday alert
   * found at 09:17 goes out in the same run rather than waiting for the next
   * one — which is also why this entry exists here at all, when the drain has
   * its own five-minute schedule in .github/workflows/outbox-drain.yml.
   */
  {
    name: 'outbox',
    path: '/api/communication/outbox-drain',
    secret: 'OUTBOX_DRAIN_SECRET',
    what: 'everything the other sweeps queued',
  },
];

let failed = 0;
let ran = 0;

for (const sweep of SWEEPS) {
  if (only && only !== sweep.name) continue;

  const secret = env(sweep.secret);
  if (!secret) {
    console.log(`  ─ ${sweep.name.padEnd(11)} SKIPPED — ${sweep.secret} is not set`);
    continue;
  }

  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac('sha256', secret).update(timestamp).digest('hex');

  try {
    const response = await fetch(`${BASE}${sweep.path}`, {
      method: 'POST',
      headers: {
        'x-dispatch-timestamp': timestamp,
        'x-dispatch-signature': signature,
        'content-type': 'application/json',
      },
      body: '{}',
    });

    const raw = await response.text();
    let body = raw;
    try {
      body = JSON.stringify(JSON.parse(raw));
    } catch {
      // A load balancer's HTML, or nothing at all. Bounded either way.
      body = raw.slice(0, 200);
    }

    ran += 1;
    if (response.ok) {
      console.log(`  ✓ ${sweep.name.padEnd(11)} ${body}`);
    } else {
      failed += 1;
      console.log(`  ✗ ${sweep.name.padEnd(11)} ${response.status} ${body}`);
    }
  } catch (error) {
    failed += 1;
    console.log(`  ✗ ${sweep.name.padEnd(11)} could not reach ${BASE} — ${error.message}`);
  }
}

console.log(`\n${ran} swept, ${failed} failed — ${BASE}`);

/**
 * Nothing ran at all is a FAILURE, not a quiet success.
 *
 * A single SKIPPED sweep is a choice — a school estate that has not turned on
 * library notifications should not page anybody every hour. But every sweep
 * skipped means the runner is holding none of the secrets, and the exit code
 * is the only thing a scheduler looks at. Exiting 0 there is precisely how
 * this system spent months with every scheduled alert dead while the alerts
 * screen showed them armed: nothing was failing, because nothing was running.
 */
if (ran === 0) {
  console.log(
    only
      ? `  ! --only=${only} matched nothing that could run — is its secret set?`
      : '  ! every sweep was skipped — this runner holds none of the dispatch secrets',
  );
}

process.exit(failed > 0 || ran === 0 ? 1 : 0);
