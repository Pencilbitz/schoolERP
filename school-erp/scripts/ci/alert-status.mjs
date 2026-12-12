/**
 * G — the catalogue's `status` tells the truth about what this build sends.
 *
 * ── Why a wrong label is worse than a missing feature ─────────────────────
 * `/communication/alerts` shows every event and marks each `live` or `planned`.
 * A school reads that to decide what to switch on, so the label is not
 * documentation — it is the thing standing between a parent and a fee notice.
 *
 * Both directions are bugs, and both were present:
 *
 *   LIVE and fired by nothing — the screen invites a school to switch on an
 *   alert that cannot arrive. They enable it, nothing happens, and the module
 *   looks broken rather than unbuilt.
 *
 *   PLANNED and actually working — found on 2026-09-25, four of them.
 *   `fee.overdue_notice` and `fee.instalment_due` are fired by the hourly
 *   sweep; `library.due_reminder` and `library.overdue_fine` have been sent by
 *   the library sweeper since 0216. All four read "planned" on the screen, so
 *   no school would ever turn them on. Four working alerts, switched off by a
 *   word.
 *
 * ── What counts as "fired" ────────────────────────────────────────────────
 * Only `fireAlert('<key>')` and `notifyAlert('<key>')`. A key merely MENTIONED
 * elsewhere is not a caller, and the distinction matters: `priority.ts` names
 * twenty-five keys to put them on a rung, and a naive substring search reports
 * every one of them as fired. That is how this drift hid.
 *
 * Events whose messages are sent by a dedicated sweeper rather than through
 * `fireAlert` are declared below, with the sweeper that owns them.
 *
 *   npm run ci:alerts
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));

/**
 * Live events whose messages are sent by a sweeper of their own, so no
 * `fireAlert` call exists to find. Each names the route that owns it — if one
 * of these stops sending, the entry is the thing that has to be removed, and
 * the guard then fails until the status is corrected too.
 */
const SENT_BY_SWEEPER = {
  'library.due_reminder': 'src/app/api/library/notifications-dispatch/route.ts',
  'library.overdue_fine': 'src/app/api/library/notifications-dispatch/route.ts',
  /**
   * Sent by the health module directly, not through the catalogue.
   * `features/health/notify-incident.ts` queues its own message under
   * `purpose: 'incident_alert'` — so no `fireAlert` call exists to find, and
   * the parent is told either way. Declared rather than "fixed", because
   * routing it through `fireAlert` would change who receives it and when.
   */
  'health.incident_alert': 'src/features/health/notify-incident.ts',
  /**
   * Sent by the exam publish sweep under `exam_result_published`
   * (`features/exams/result-message.ts` names the purpose). 26 sent on this
   * database, so the `live` label is true — it simply does not travel through
   * `fireAlert`.
   */
  'exam.result_published': 'src/features/exams/publish-sweep.ts',
  /**
   * Portal credentials, sent under `parent.login`
   * (`features/parents/sms-template.ts`). 89 sent on this database.
   */
  'portal.parent_login': 'src/features/parents/sms-template.ts',
  /**
   * The sign-in code, sent by `openAuthChallenge` under
   * `auth.sign_in_code`. Live beyond doubt — it is the only thing standing
   * between a parent and their account — and it cannot be routed through
   * `fireAlert`, which is why no call exists to find.
   *
   * Three reasons, each sufficient on its own. It goes to the one destination
   * somebody typed on a public screen, not to an audience resolved out of the
   * roll. It must send when every alert in the school is switched off and when
   * the recipient has opted out of SMS, because the alternative is a person
   * locked out with no way to say so. And it cannot wait for a queue: the
   * outbox kick is throttled to one in three seconds and the schedule behind it
   * runs every five minutes, by which time the code has expired as far as the
   * person holding the login screen is concerned.
   *
   * Its wording is held in `features/auth/otp-template.ts` beside the DLT
   * template a school registers, for the reason the catalogue entry gives.
   */
  'portal.login_otp': 'src/lib/auth/auth-challenge.ts',
};

/**
 * Keys a caller file MENTIONS without firing.
 *
 * The widened test below asks whether a key appears in a file that calls
 * `fireAlert`, which admits computed and variable keys — and admits this one
 * wrongly: `alerts-dispatch` names `staff.document_expiry` in a `case` that
 * deliberately does nothing and pushes
 * `staff.document_expiry:no-expiry-date-is-recorded`. The event really is
 * planned: `staff.documents` is a jsonb array with no expiry date on any
 * tenant, so the alert could be switched on and never be true.
 *
 * Listed rather than pattern-matched, because "a case label that falls through
 * to `continue`" is not something a substring test can tell from a call.
 */
const MENTIONED_NOT_FIRED = new Set(['staff.document_expiry']);

const files = [];
(function walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '.next' || entry === '.git') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full);
    /* `/` throughout, so the SENT_BY_SWEEPER routes match on Windows too. */
    else if (/\.(ts|tsx|mjs)$/.test(entry)) files.push(full.split('\\').join('/'));
  }
})(join(root, 'src'));

const { ALERT_EVENTS } = await import('@/features/communication/alert-catalogue');

/**
 * A real caller, not a mention — and "caller" is subtler than it looks.
 *
 * The first version of this matched `fireAlert('<key>'` exactly, and reported
 * fourteen live events as dead. They were not: two shapes defeat an exact
 * match, and both are legitimate.
 *
 *   payroll/actions.ts chooses between two keys inline —
 *     notifyAlert(status === 'locked' ? 'payroll.payslip_ready' : '…', …)
 *
 *   leave/actions.ts passes a variable —
 *     notifyAlert(key, …)   with the literals assigned a few lines above.
 *
 * So the test is: does a file that ACTUALLY CALLS one of the two entry points
 * also contain this key as a quoted literal? That admits both shapes and still
 * excludes `priority.ts`, which names twenty-five keys to put them on a rung
 * and calls neither function — the exact mention that let this drift hide.
 */
const callers = files
  .filter((file) => !file.includes('alert-catalogue'))
  .map((file) => readFileSync(file, 'utf8'))
  .filter((text) => text.includes('fireAlert(') || text.includes('notifyAlert('));

const fired = (key) =>
  !MENTIONED_NOT_FIRED.has(key) &&
  callers.some((text) => text.includes(`'${key}'`) || text.includes(`"${key}"`));

let failures = 0;
const say = (ok, message) => {
  console.log(`  ${ok ? '✓' : '✗'} ${message}`);
  if (!ok) failures += 1;
};

console.log('G — alert status matches what the build actually sends\n');

const liveOrphans = ALERT_EVENTS.filter(
  (event) => event.status === 'live' && !fired(event.key) && !SENT_BY_SWEEPER[event.key],
).map((event) => event.key);

say(
  liveOrphans.length === 0,
  liveOrphans.length === 0
    ? 'every live event has something that fires it'
    : `marked live and fired by nothing: ${liveOrphans.join(', ')}`,
);

const workingButPlanned = ALERT_EVENTS.filter(
  (event) => event.status === 'planned' && (fired(event.key) || SENT_BY_SWEEPER[event.key]),
).map((event) => event.key);

say(
  workingButPlanned.length === 0,
  workingButPlanned.length === 0
    ? 'no working event is hidden behind "planned"'
    : `these work but read as planned, so no school will enable them: ${workingButPlanned.join(', ')}`,
);

const noProvenance = ALERT_EVENTS.filter(
  (event) => event.status === 'live' && !event.firesFrom,
).map((event) => event.key);

say(
  noProvenance.length === 0,
  noProvenance.length === 0
    ? 'every live event names the module that sends it'
    : `live with no firesFrom, so support has no answer: ${noProvenance.join(', ')}`,
);

const staleSweeper = Object.entries(SENT_BY_SWEEPER).filter(
  ([, route]) => !files.some((file) => file.endsWith(route.replace(/^src\//, 'src/'))),
);

say(
  staleSweeper.length === 0,
  staleSweeper.length === 0
    ? 'every declared sweeper route still exists'
    : `declared sweeper is gone: ${staleSweeper.map(([key]) => key).join(', ')}`,
);

const live = ALERT_EVENTS.filter((event) => event.status === 'live').length;
console.log(`\n${live} live, ${ALERT_EVENTS.length - live} planned, of ${ALERT_EVENTS.length}`);
console.log(failures === 0 ? '\n✓ the catalogue tells the truth' : `\n✗ ${failures} problem(s)`);
process.exit(failures === 0 ? 0 : 1);
