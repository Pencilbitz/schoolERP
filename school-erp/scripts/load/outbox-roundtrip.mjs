/**
 * One message, in and out. The smallest proof the queue works.
 *
 *   node --experimental-strip-types --no-warnings \
 *        --import ./scripts/load/worker-register.mjs \
 *        scripts/load/outbox-roundtrip.mjs
 *
 * ── Why this exists, when there is already a 50,000-message acceptance ─────
 * Because that one ran its worker with `--sink`, which marks a message sent
 * without sending it. It proves the claiming, the lease and the exactly-once
 * ledger — everything EXCEPT that a message ever leaves. On 2026-09-17 the
 * database said so plainly: 143,210 rows had passed through `message_outbox`,
 * all of them a load test's, and a real school's six were queued at noon and
 * could not be accounted for by anything in the delivery log.
 *
 * So this runs the PRODUCTION delivery path — `drainOutbox` with no `deliver`
 * override — against one message, and prints the row's whole life. It answers
 * "does a row that is written down get claimed, attempted, closed and logged".
 *
 * ── What it deliberately does not prove ────────────────────────────────────
 * That a provider ACCEPTED anything. The message is addressed into
 * `example.com`, which RFC 2606 reserves precisely so that nothing is ever
 * delivered there, and it is queued in a throwaway tenant with no mail
 * integration — so the attempt fails at the gateway, on purpose, and no real
 * person is contacted. A failure that is RECORDED is the proof; a message that
 * vanishes is the bug.
 *
 * Nor does it say anything about the DEPLOYED drain. That is a schedule and two
 * secrets, in two consoles this process cannot read — OI-7 and OI-8.
 */
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const env = Object.fromEntries(
  readFileSync(new URL('../../.env.local', import.meta.url), 'utf8')
    .split('\n')
    .filter((l) => l.includes('=') && !l.trimStart().startsWith('#'))
    .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]),
);
for (const [k, v] of Object.entries(env)) if (!process.env[k]) process.env[k] = v;

const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const SCHOOL_CODE = 'ZZOUTBOX';
const say = (line) => console.log(line);

/** The throwaway tenant. Created if it is not there; never a real school. */
async function probeSchool() {
  const { data: found } = await admin
    .from('schools')
    .select('id')
    .eq('code', SCHOOL_CODE)
    .maybeSingle();
  if (found) return found.id;

  const { data, error } = await admin
    .from('schools')
    .insert({ code: SCHOOL_CODE, name: 'Outbox round trip (throwaway)' })
    .select('id')
    .single();
  if (error) throw new Error(`could not create the probe school: ${error.message}`);
  return data.id;
}

const schoolId = await probeSchool();
say(`─── outbox round trip ───\nprobe school ${SCHOOL_CODE} = ${schoolId}`);

// Anything this script left behind last time. Scoped, always.
await admin.from('message_outbox').delete().eq('school_id', schoolId);
await admin.from('message_log').delete().eq('school_id', schoolId);

const { data: queued, error: queueError } = await admin
  .from('message_outbox')
  .insert({
    school_id: schoolId,
    channel: 'email',
    recipient: 'nobody@example.com',
    purpose: 'scale.outbox.roundtrip',
    subject: 'Outbox round trip',
    body: 'If this had been a real message it would have had somewhere to go.',
    priority: 5,
  })
  .select('id, status, attempts, created_at')
  .single();
if (queueError) throw new Error(`could not queue: ${queueError.message}`);
say(`queued   ${queued.id}  status=${queued.status} attempts=${queued.attempts}`);

const { drainOutbox } = await import('@/features/communication/outbox-drain');

const report = await drainOutbox({
  worker: 'roundtrip',
  onlySchool: schoolId,
  batch: 10,
  perSchool: 10,
});

say(
  `drained  claimed=${report.claimed} sent=${report.sent} failed=${report.failed} ` +
    `retried=${report.retried} skipped=${report.skipped} requeued=${report.requeued} ${report.ms}ms`,
);

const { data: after } = await admin
  .from('message_outbox')
  .select('id, status, attempts, provider, error, claimed_at, sent_at')
  .eq('id', queued.id)
  .maybeSingle();

const { data: logged } = await admin
  .from('message_log')
  .select('channel, status, error')
  .eq('school_id', schoolId);

say(
  after
    ? `row      status=${after.status} attempts=${after.attempts} provider=${after.provider ?? '—'}\n` +
        `         error=${(after.error ?? '—').slice(0, 90)}`
    : 'row      GONE — the queue lost it, which is the bug this script exists to catch',
);
say(`log      ${logged?.length ?? 0} row(s)${logged?.[0] ? `: ${logged[0].channel}/${logged[0].status}` : ''}`);

const moved = Boolean(after) && after.status !== 'pending' && after.attempts > 0;
say(
  moved
    ? '\nPASS — the row was written down, claimed, attempted and closed, and the\n' +
        '       attempt is recorded. Nothing vanished.'
    : '\nFAIL — the row did not move. A message written down must always end\n' +
        '       somewhere that can be read back.',
);

await admin.from('message_outbox').delete().eq('school_id', schoolId);
await admin.from('message_log').delete().eq('school_id', schoolId);
process.exit(moved ? 0 : 1);
