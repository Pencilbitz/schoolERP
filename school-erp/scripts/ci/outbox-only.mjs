/**
 * G29 — nothing new may call a provider from inside a request.
 *
 * ── The rule ────────────────────────────────────────────────────────────────
 * SCALE-PLAN, code rule 2: "Never call an SMS/email/push provider inline.
 * Insert into message_outbox."
 *
 * It is not about speed, though four hundred sequential gateway calls inside a
 * server action is its own bug. It is that a provider call inside a request is
 * work that exists only in the memory of one invocation. A deploy, a timeout,
 * an OOM, or the platform reclaiming a function that has already answered its
 * request, and the remaining messages do not fail — they cease to have been
 * intended. `message_log` records attempts, so it has nothing to say about
 * them; the screen has already told the clerk the messages went out.
 *
 * ── Why this is a frozen list and not a ban ────────────────────────────────
 * Because sixteen files call `sendSms`/`sendEmail`/`sendWhatsapp` today, and a
 * guard that fails at HEAD teaches everybody to skip it. Session E converted
 * the one it was scoped to — the automatic alerts, which are the highest-volume
 * caller in the product — and Sessions G and L convert the rest.
 *
 * So this freezes the boundary instead: the list below may SHRINK and may not
 * GROW. A new feature that sends a message queues it; an old one that is
 * converted comes off the list. A file left on the list is a debt with a name,
 * not an exception nobody can see.
 *
 *   node scripts/ci/outbox-only.mjs
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SRC = join(ROOT, 'src');

/** The senders. Importing any of these is what this guard counts. */
const SENDERS = ['sendSms', 'sendEmail', 'sendWhatsapp'];

/**
 * Everything that still sends inline, with the session that owns removing it.
 *
 * Alphabetical, so a diff to this list reads as one line added or removed.
 * Files that merely import `configuredChannels` from the same module are not
 * on it and never were: asking which channels a school has switched on is a
 * read, and reads were never the problem.
 */
const ALLOWED = new Map([
  ['src/app/api/attendance/report-dispatch/route.ts', 'G — the monthly report email'],
  // Restored. It still calls sendSms/sendWhatsapp/sendEmail inline at lines
  // 224-231; the guard's own detector had been reading only the first of its
  // two imports from that module and reported it clean. See the note there.
  ['src/features/admission/message-actions.ts', 'G — admission messages'],
  ['src/features/communication/outbox-drain.ts', 'THE WORKER — this is the one place that may'],
  ['src/features/exams/publish-actions.ts', 'G — result publication'],
  ['src/features/exams/publish-sweep.ts', 'G — result publication, swept'],
  ['src/features/fees/reminders.ts', 'G — fee reminders'],
  ['src/features/health/actions.ts', 'G — health incidents'],
  ['src/features/health/notify-incident.ts', 'G — health incidents'],
  ['src/features/parents/actions.ts', 'G — parent credentials'],
  ['src/features/platform/integrations/actions.ts', 'G — the Test connection button, which must be inline'],
  ['src/features/staff/actions.ts', 'G — staff credentials'],
  // EXCEPTION, not debt. A sign-in code that waits for the drain is a broken
  // login, and the queue has no spelling for "do not keep the body" — a code in
  // `message_log.preview` is the hole 0491 closed. The reasoning is written out
  // at the send site in that file, ending "Please leave it inline."
  ['src/lib/auth/auth-challenge.ts', 'EXCEPTION — a login code cannot wait for the drain, and the code must not be logged'],
]);

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (/\.(ts|tsx)$/.test(path)) out.push(path);
  }
  return out;
}

const offenders = [];
const seen = new Set();

for (const file of walk(SRC)) {
  const source = readFileSync(file, 'utf8');
  if (!source.includes("@/lib/messaging/send")) continue;

  /*
   * The import lines themselves, so a file that merely names `sendSms` in a
   * comment — this guard's own prose, for one — is not an offender.
   *
   * EVERY such line, not the first. This was `source.match(…)` without the `g`
   * flag, which returns only the first match, and `features/admission/
   * message-actions.ts` imports from this module TWICE:
   *
   *     import { channelReadiness, unsendableReason } from '@/lib/messaging/send';
   *     import { sendEmail, sendSms, sendWhatsapp, … }  from '@/lib/messaging/send';
   *
   * The first line names no sender, so the guard read it, found nothing, and
   * `continue`d past a file that calls `sendSms`, `sendWhatsapp` and `sendEmail`
   * inline. It then reported that file as having "come off the list" — and a
   * session believed it and deleted its ALLOWED entry, which is how a guard that
   * under-reports turns into a boundary nobody is watching. Two import lines
   * from one module, in whichever order, is all it took.
   */
  const imports = [...source.matchAll(/import\s*\{[^}]*\}\s*from\s*'@\/lib\/messaging\/send'/gs)]
    .map((match) => match[0])
    .join('\n');
  if (!imports) continue;
  if (!SENDERS.some((name) => new RegExp(`\\b${name}\\b`).test(imports))) continue;

  /* ALLOWED is keyed with `/`; on Windows `relative` answers with `\`. */
  const rel = relative(ROOT, file).split('\\').join('/');
  seen.add(rel);
  if (!ALLOWED.has(rel)) offenders.push(rel);
}

/**
 * A file that came OFF the list is the good news, and it still fails the build
 * — because the list has to be edited for the next person to see the debt
 * shrink. Silently tolerating a stale entry is how a frozen boundary thaws.
 */
const stale = [...ALLOWED.keys()].filter((file) => !seen.has(file));

console.log('G29 — inline provider calls\n');
console.log(`  ${seen.size} file(s) still send inline, ${ALLOWED.size} allowed for now.`);

for (const file of offenders) {
  console.log(`\n  ✗ ${file}`);
  console.log('    calls a provider directly. Queue it instead:');
  console.log("      import { enqueue } from '@/features/communication/outbox';");
  console.log('    See SCALE-PLAN.md rule 2, and features/communication/alert-dispatch.ts');
  console.log('    for the shape — decide who and what, write one row per message, return.');
}

for (const file of stale) {
  console.log(`\n  ✓ ${file}`);
  console.log('    no longer sends inline — remove it from ALLOWED in this guard.');
}

if (offenders.length === 0 && stale.length === 0) {
  console.log('\n  ✓ the boundary is where it was left.');
  process.exit(0);
}

process.exit(1);
