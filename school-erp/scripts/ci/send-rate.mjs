/**
 * G31 — every adapter that speaks to a gateway asks the limiter first.
 *
 * ── The rule ────────────────────────────────────────────────────────────────
 * SCALE-PLAN, SESSION G: "Add a per-provider rate limit setting so the gateway
 * never blocks us."
 *
 * Session E gave the drain a pool — six schools at once, eight messages in
 * flight each — so up to forty-eight simultaneous requests can leave for the
 * same gateway account, and until `lib/messaging/rate-limit.ts` nothing asked
 * whether the gateway would take them at that speed.
 *
 * ── Why a guard and not just the five call sites ───────────────────────────
 * Because the failure is silent and it compounds. A gateway's answer to "too
 * fast" is a refusal; `lib/messaging` reports a refusal as a failed message;
 * the outbox retries a failed message. So the first thing an overloaded gateway
 * produces is MORE traffic, and the second is a school's alert marked failed
 * for a reason that had nothing to do with the school, the parent or the
 * message. Nothing on any screen says "we are sending too fast".
 *
 * Five adapters take a slot today. The sixth — added next year, by somebody who
 * has never read this — is the regression, and it will look exactly like the
 * others until a bulk run meets it.
 *
 * ── What counts as speaking to a gateway ───────────────────────────────────
 * A network call in `src/lib/messaging/`. That directory is the whole boundary
 * by design: "everything this application believes about Spring Edge's HTTP API
 * is in this file", as `springedge.ts` puts it, and `send.ts` above it knows
 * only "SMS". So the rule can be stated as a property of one directory.
 *
 * Reads are exempt and named below. Asking SES for its quota is a console
 * operation, one at a time, and pacing it would slow a screen to protect a
 * budget it is not spending.
 *
 *   node scripts/ci/send-rate.mjs
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const DIR = join(ROOT, 'src/lib/messaging');

/** What a send looks like from here. */
const NETWORK = /\bfetch\s*\(|\.sendMail\s*\(/;

/** The gate. */
const SLOT = /\btakeSendSlot\s*\(/;

/**
 * Files in the boundary that legitimately make no paced call.
 *
 * Each names why, because an unexplained exemption is how a guard stops meaning
 * anything. A file added here without a reason should be refused in review.
 */
const EXEMPT = new Map([
  ['src/lib/messaging/rate-limit.ts', 'it IS the limiter'],
  ['src/lib/messaging/sigv4.ts', 'signs bytes, opens no connection'],
  ['src/lib/messaging/ses-provider.ts', 'one constant'],
  [
    'src/lib/messaging/send.ts',
    'the dispatcher — it calls adapters, and each of those takes its own slot',
  ],
]);

/**
 * Calls that reach a provider but must not be paced.
 *
 * All of them are operator actions on a settings screen: one request, a person
 * waiting for it, and no volume behind it. Pacing them would spend a send slot
 * on something that is not a send.
 */
const UNPACED_READS = [
  '/v2/email/account',
  '/v2/email/identities',
  'verifySmtp',
];

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.ts$/.test(full)) out.push(full);
  }
  return out;
}

const failures = [];
let paced = 0;

for (const file of walk(DIR)) {
  const rel = relative(ROOT, file).split('\\').join('/');
  if (EXEMPT.has(rel)) continue;

  const source = readFileSync(file, 'utf8');
  if (!NETWORK.test(source)) continue;

  if (SLOT.test(source)) {
    paced += 1;
    continue;
  }

  /*
    A file whose ONLY network calls are the named read endpoints is fine. This
    is checked last and deliberately narrowly: it is a list of endpoints, not a
    pattern, so a new send path cannot slip through by resembling a read.
  */
  const everyCallIsARead = UNPACED_READS.some((read) => source.includes(read)) &&
    !/outbound-emails|\/messages|instantalerts|sendMail/.test(source);

  if (everyCallIsARead) continue;

  failures.push(
    `${rel}  reaches a gateway and never calls takeSendSlot().\n` +
      "        The drain can have forty-eight sends in flight. A gateway's answer\n" +
      '        to "too fast" is a refusal, which the outbox retries — so going too\n' +
      '        fast makes the gateway busier and marks a school\'s alert failed for\n' +
      '        a reason that was never about the school.\n' +
      '        Add `await takeSendSlot(<provider>)` immediately before the request,\n' +
      '        and give the provider a documented entry in lib/messaging/rate-limit.ts.',
  );
}

console.log('\nG31 — every gateway call is paced\n');

if (failures.length > 0) {
  for (const failure of failures) console.log(`  ✗ ${failure}\n`);
  process.exit(1);
}

console.log(`  ✓ ${paced} adapter(s) take a slot before sending.\n`);
