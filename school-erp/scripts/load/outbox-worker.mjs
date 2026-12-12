/**
 * The outbox drain, as a process you can kill.
 *
 *   node --experimental-strip-types --no-warnings \
 *        --import ./scripts/load/worker-register.mjs \
 *        scripts/load/outbox-worker.mjs [--sink] [--rounds=N] [--lease=0]
 *
 * ── Why this exists beside the route ───────────────────────────────────────
 * The acceptance test has to kill a worker in the middle of sending and see
 * that nothing is lost and nothing is sent twice. Killing the Next dev server
 * would do it, except that Next 16 refuses to start a second dev server in a
 * checkout that already has one — and this checkout usually does, because other
 * sessions are working in it.
 *
 * More to the point, the dev server is not the thing being tested. `drainOutbox`
 * is, and this is the shortest way to run exactly that function in a process of
 * its own. Same module, same claims, same lease, same recovery; no HTTP.
 *
 * It prints one line per round so whatever is watching knows when to pull the
 * trigger, and it flushes each line before starting the next round — a worker
 * killed between the print and the work is not the failure being tested.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};

/**
 * `.env.local` into the real environment, before anything imports `lib/env`.
 *
 * That module validates at import time and throws on a missing URL, so this has
 * to happen before the dynamic import below — which is why the import IS
 * dynamic. A static one is hoisted above this and the worker dies on start-up.
 */
const REPO = fileURLToPath(new URL('../../', import.meta.url));
for (const line of readFileSync(`${REPO}.env.local`, 'utf8').split('\n')) {
  if (!line.includes('=') || line.trimStart().startsWith('#')) continue;
  const i = line.indexOf('=');
  const key = line.slice(0, i).trim();
  if (!process.env[key]) process.env[key] = line.slice(i + 1).trim();
}

const { drainOutbox, deliverToSink } = await import('@/features/communication/outbox-drain');

const useSink = args.includes('--sink');

/**
 * Make every WhatsApp message come back as `unreachable`.
 *
 * The acceptance test for the channel policy has to prove that a parent whose
 * number has no WhatsApp account still gets the message — by SMS, within
 * seconds, exactly once. There is no way to provoke that from a real gateway on
 * demand, and no school on this deployment has WhatsApp configured at all, so
 * the refusal is staged HERE, in the test harness, and never in the worker.
 *
 * Deliberately a wrapper around the real sink rather than a third delivery
 * mode: everything downstream of the verdict — the fallback swap, the
 * reachability memory, the counting — is the production path.
 */
const refuseWhatsapp = args.includes('--refuse-whatsapp');

const deliver = !useSink
  ? undefined
  : refuseWhatsapp
    ? async (row) =>
        row.channel === 'whatsapp'
          ? {
              status: 'unreachable',
              provider: 'meta',
              error: 'Recipient is not a WhatsApp user (staged by the acceptance test)',
            }
          : deliverToSink(row)
    : deliverToSink;
/**
 * The school this worker is allowed to touch.
 *
 * Without it the worker claims whatever is pending anywhere in the database.
 * With `--sink` that means a real tenant's messages are marked sent and never
 * delivered — which is what happened to six of DEMO's on 2026-09-17, while an
 * acceptance run was in progress. The harness passes its own school now, and
 * anything running against a shared database should do the same.
 */
const onlySchool = flag('school', undefined);
if (!onlySchool && useSink) {
  process.stdout.write(
    'REFUSING: --sink without --school=<uuid> would mark another tenant\'s messages as sent.\n',
  );
  process.exit(2);
}

const rounds = Number(flag('rounds', Infinity));
const lease = flag('lease', undefined);
const label = flag('label', `worker-${process.pid}`);

let round = 0;
for (;;) {
  round += 1;
  if (round > rounds) break;

  const report = await drainOutbox({
    worker: label,
    batch: Number(flag('batch', 200)),
    perSchool: Number(flag('perSchool', 1_000_000)),
    perSchoolConcurrency: Number(flag('concurrency', 8)),
    leaseSeconds: lease === undefined ? undefined : Number(lease),
    onlySchool,
    deliver,
  });

  process.stdout.write(
    `round ${round}: requeued ${report.requeued} claimed ${report.claimed} ` +
      `sent ${report.sent} retried ${report.retried} failed ${report.failed} ` +
      `skipped ${report.skipped} fellback ${report.fellback} ` +
      `schools ${report.schools}${report.unfair ? ' (UNFAIR)' : ''} ${report.ms}ms\n`,
  );

  // Nothing claimed and nothing recovered means the queue is empty. A worker
  // that spun here would be a busy loop against the database.
  if (report.claimed === 0 && report.requeued === 0) break;
}

process.stdout.write('idle\n');
