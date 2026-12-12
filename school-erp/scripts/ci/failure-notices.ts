/**
 * G40 — what a failure says to the person looking at it.
 *
 * A red bar that reads "Something went wrong. Please try again." on a missing
 * column is not a cosmetic problem. It told a clerk to retry a write that could
 * never succeed, it told nobody that the payment had not been settled, and it
 * cost this project a real reconciliation
 * ([[receipt-allocations-fail-missing-column]]). The notice layer exists to make
 * that impossible, and this guard checks the three properties it depends on:
 *
 *   1. Every fault this product can produce is SORTED — a Postgres code, a
 *      dropped fetch, an expired token each land in the right family.
 *   2. Every family has words for BOTH readers. A parent must never be told to
 *      "ask an administrator", and a bursar must never be told "the school has
 *      been notified" when they ARE the school.
 *   3. The families that mean "a rule refused" and the families that mean
 *      "something is broken" stay on opposite sides of the line the error log
 *      draws — `EXPECTED_CODES` in `lib/error-report.ts`. Drift either way is
 *      expensive: widening it goes blind, narrowing it drowns.
 *
 *   node --experimental-strip-types scripts/ci/failure-notices.ts
 */
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import ts from 'typescript';

import {
  IS_RULE,
  KEEPS_OWN_MESSAGE,
  RETRYABLE,
  classifyFailure,
  toneOf,
  type FailureKind,
} from '../../src/lib/actions/failure.ts';
import {
  CONNECTION_DROPPED,
  CONNECTION_LOST,
  DIAGNOSIS,
  WAITING,
  noticeFor,
  shortReference,
} from '../../src/lib/actions/failure-copy.ts';

let failed = 0;
function eq(what: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed += 1;
  console.log(
    `  ${ok ? '✓' : '✗'} ${what}${ok ? '' : `\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`}`,
  );
}
function ok(what: string, condition: boolean, detail = '') {
  if (!condition) failed += 1;
  console.log(`  ${condition ? '✓' : '✗'} ${what}${condition || !detail ? '' : `\n      ${detail}`}`);
}

const ALL_KINDS: FailureKind[] = [
  'validation', 'conflict', 'in_use', 'range', 'overlap', 'not_found', 'refused',
  'permission', 'session', 'offline', 'timeout', 'busy', 'database', 'storage', 'unknown',
];

console.log('G40 — failure notices\n');

/* -------------------------------------------------------------------------- */
console.log('Sorting a fault into a family');

// The rules. Each of these is a clerk being told "no" by something working.
eq('a duplicate name', classifyFailure({ code: '23505' }), 'conflict');
eq('a foreign key still in use', classifyFailure({ code: '23503' }), 'in_use');
eq('a check constraint', classifyFailure({ code: '23514' }), 'range');
eq('an overlapping range', classifyFailure({ code: '23P01' }), 'overlap');
eq('no rows', classifyFailure({ code: 'PGRST116' }), 'not_found');
eq('one of our own RAISE EXCEPTION guards', classifyFailure({ code: 'P0001' }), 'refused');
eq('an RLS denial', classifyFailure({ code: '42501' }), 'permission');

/*
 * The auth server, whose codes are slugs and whose status is 400.
 *
 * All of these fell through to `database` until they were mapped, and
 * `database` is not in KEEPS_OWN_MESSAGE — so one mistyped password on the
 * login page replaced "Incorrect username or password." with "System fault
 * on this screen / This is a fault on our side, not something you did …
 * Trying again will not help. / It has been reported automatically. Quote the
 * reference below." Generic where the cause was known, and inviting somebody
 * to open a support ticket about their own typo.
 */
const authError = (code: string) =>
  Object.assign(new Error('Invalid login credentials'), { name: 'AuthApiError', code, status: 400 });

eq('a mistyped password', classifyFailure(authError('invalid_credentials')), 'refused');
eq('an unconfirmed mailbox', classifyFailure(authError('email_not_confirmed')), 'refused');
eq('an expired one-time code', classifyFailure(authError('otp_expired')), 'refused');
eq('a password too short', classifyFailure(authError('weak_password')), 'refused');
eq('an address already registered', classifyFailure(authError('email_exists')), 'conflict');
eq('a send quota exhausted', classifyFailure(authError('over_email_send_rate_limit')), 'busy');
eq('the auth server itself failing', classifyFailure(authError('unexpected_failure')), 'database');

ok(
  'a wrong password keeps its own sentence',
  noticeFor({ kind: classifyFailure(authError('invalid_credentials')), message: 'Incorrect username or password.' })
    .body === 'Incorrect username or password.',
  'the one thing the person needs to read must not be replaced by a generic title',
);
ok(
  'and is never told it has been reported',
  !/reported/i.test(
    JSON.stringify(noticeFor({ kind: classifyFailure(authError('invalid_credentials')), message: 'x' })),
  ),
  'nothing is written to app_errors for an expected refusal, so the promise would be empty',
);

// The defects. Every one of these has cost this project time.
eq('a missing column', classifyFailure({ code: '42703' }), 'database');
eq('a table that never got its migration', classifyFailure({ code: '42P01' }), 'database');
eq('an RPC whose overload moved', classifyFailure({ code: '42883' }), 'database');
eq('a stale PostgREST schema cache', classifyFailure({ code: 'PGRST204' }), 'database');
eq('an unmapped 42xxx is still a schema fault', classifyFailure({ code: '42P18' }), 'database');

// The environment. Nothing the user did, and the advice differs for each.
eq('a cancelled statement', classifyFailure({ code: '57014' }), 'timeout');
eq('a dropped connection', classifyFailure({ code: '08006' }), 'timeout');
eq('too many connections', classifyFailure({ code: '53300' }), 'busy');
eq('a deadlock', classifyFailure({ code: '40P01' }), 'busy');
eq('an expired token', classifyFailure({ code: 'PGRST301' }), 'session');

// No code at all — how a failure arrives in the browser.
eq(
  'the bare TypeError a dropped fetch throws',
  classifyFailure(new TypeError('Failed to fetch')),
  'offline',
);
eq('Safari says it differently', classifyFailure(new TypeError('Load failed')), 'offline');
eq('an aborted request', classifyFailure({ name: 'AbortError', message: 'signal aborted' }), 'timeout');
eq('a expired JWT message', classifyFailure({ message: 'JWT expired' }), 'session');
eq('a 401 from a route handler', classifyFailure({ status: 401 }), 'session');
eq('a 403 is a live session without the grant', classifyFailure({ status: 403 }), 'permission');
eq('a 429', classifyFailure({ status: 429 }), 'busy');
eq('nothing at all', classifyFailure(undefined), 'unknown');

/* -------------------------------------------------------------------------- */
console.log('\nWhich failures are drawn red');

for (const kind of ALL_KINDS) {
  const rule = IS_RULE.has(kind);
  ok(
    `${kind.padEnd(10)} → ${rule ? 'amber (a rule)' : 'red (broken)'}`,
    toneOf(kind) === (rule ? 'warning' : 'error'),
  );
}
ok(
  'only the environment offers a retry',
  [...RETRYABLE].sort().join() === ['busy', 'offline', 'timeout'].join(),
  `retryable is ${[...RETRYABLE].join()} — a "Try again" on a missing column is a lie`,
);

/* -------------------------------------------------------------------------- */
console.log('\nEvery family has words for both readers');

for (const kind of ALL_KINDS) {
  const staff = noticeFor({ kind, audience: 'staff' });
  const family = noticeFor({ kind, audience: 'family' });
  ok(`${kind.padEnd(10)} has a title and a body for staff`, !!staff.title && !!staff.body);
  ok(`${kind.padEnd(10)} has a title and a body for a family`, !!family.title && !!family.body);
}

// The two phrases that must never cross over. A family has no administrator and
// no Settings menu; the school IS the school, so telling it "the school has been
// told" says nothing.
for (const kind of ALL_KINDS) {
  const family = noticeFor({ kind, audience: 'family' });
  const text = `${family.title} ${family.body} ${family.next ?? ''}`;
  ok(
    `${kind.padEnd(10)} does not send a parent to an administrator`,
    !/administrator|Settings →/i.test(text),
    text,
  );
}

/* -------------------------------------------------------------------------- */
console.log('\nWhose sentence wins');

eq(
  "a guard's own wording survives, hint and all",
  noticeFor({
    kind: 'refused',
    message: 'A fare a family has paid cannot be re-priced. Switch the price lock off under Settings → Transport.',
  }).body,
  'A fare a family has paid cannot be re-priced. Switch the price lock off under Settings → Transport.',
);
ok(
  'a constraint name never reaches the screen',
  !noticeFor({
    kind: 'database',
    message: 'column fee_allocations.receipt_id does not exist',
  }).body.includes('receipt_id'),
);
eq(
  'a placeholder is replaced, not printed under a title that says more',
  noticeFor({ kind: 'unknown', message: 'Something went wrong. Please try again.' }).body,
  noticeFor({ kind: 'unknown' }).body,
);
ok(
  'the kinds that keep their own message are exactly the rules',
  [...KEEPS_OWN_MESSAGE].sort().join() === [...IS_RULE].sort().join(),
  `keeps-own ${[...KEEPS_OWN_MESSAGE].sort().join()} vs rules ${[...IS_RULE].sort().join()}`,
);

/* -------------------------------------------------------------------------- */
console.log('\nThe reference');

eq('a uuid is shortened to something sayable', shortReference('4f2c9a10-3b77-4e51-9c2e-8d0a1b2c3d4e'), '4f2c9a10');
ok('no reference, no reference line', noticeFor({ kind: 'database' }).reference === undefined);
ok(
  'a rule never prints a reference number that leads nowhere',
  // `reportActionFailure` drops every expected code, so a rule has no row —
  // and a notice must not invite a clerk to quote one.
  IS_RULE.has('conflict') && noticeFor({ kind: 'conflict' }).reference === undefined,
);

/* -------------------------------------------------------------------------- */
console.log('\nWhat a timed-out write is told to do');

for (const audience of ['staff', 'family'] as const) {
  const notice = noticeFor({ kind: 'timeout', audience });
  ok(
    `${audience}: told to check BEFORE retrying`,
    /check/i.test(notice.next ?? '') && /before|refresh/i.test(notice.next ?? ''),
    notice.next ?? '(none)',
  );
  ok(`${audience}: not promised it was saved, nor that it was not`, /may/i.test(notice.body), notice.body);
}
for (const kind of ['offline', 'busy', 'session'] as const) {
  for (const audience of ['staff', 'family'] as const) {
    const notice = noticeFor({ kind, audience });
    ok(
      `${kind}/${audience}: says plainly that nothing was saved`,
      /nothing (was|can be) (saved|sent)|was not (saved|sent)/i.test(notice.body),
      notice.body,
    );
  }
}

/* -------------------------------------------------------------------------- */
console.log('\nWaiting, which has no error behind it');

for (const audience of ['staff', 'family'] as const) {
  ok(
    `${audience}: the six-second notice says do not click again`,
    /do not (click|tap) again/i.test(WAITING.slow[audience].body),
    WAITING.slow[audience].body,
  );
  ok(
    `${audience}: the twenty-second notice says nothing has been lost`,
    /nothing has been lost/i.test(WAITING.very_slow[audience].body),
    WAITING.very_slow[audience].body,
  );
  ok(
    `${audience}: the offline banner promises the typing stays`,
    /stays on screen/i.test(CONNECTION_LOST[audience].body),
    CONNECTION_LOST[audience].body,
  );
  ok(
    `${audience}: the waiting notice does not claim a read is "saving"`,
    !/saving|sending/i.test(WAITING.slow[audience].title),
    WAITING.slow[audience].title,
  );
}

/* -------------------------------------------------------------------------- */
console.log('\nWhy it is slow — each cause blames the right thing');

const CAUSES = Object.keys(DIAGNOSIS) as (keyof typeof DIAGNOSIS)[];
eq(
  'every cause the connection check can return has words',
  [...CAUSES].sort(),
  ['busy_task', 'offline', 'slow_database', 'slow_internet', 'slow_server', 'unreachable'],
);
for (const cause of CAUSES) {
  for (const audience of ['staff', 'family'] as const) {
    const copy = DIAGNOSIS[cause][audience];
    ok(`${cause}/${audience}: has a title and a reason`, !!copy.title && !!copy.reason);
  }
  ok(
    `${cause}/family: never says "database" or "administrator" to a parent`,
    !/database|administrator/i.test(`${DIAGNOSIS[cause].family.title} ${DIAGNOSIS[cause].family.reason}`),
    DIAGNOSIS[cause].family.reason,
  );
}
for (const cause of ['slow_database', 'slow_server', 'busy_task'] as const) {
  for (const audience of ['staff', 'family'] as const) {
    ok(
      `${cause}/${audience}: says the internet is fine`,
      /internet is fine|internet and the database are both fine/i.test(DIAGNOSIS[cause][audience].reason),
      DIAGNOSIS[cause][audience].reason,
    );
  }
}
for (const cause of ['offline', 'unreachable', 'slow_internet'] as const) {
  for (const audience of ['staff', 'family'] as const) {
    ok(
      `${cause}/${audience}: points at the connection, not the database`,
      /connection|wi-fi|internet/i.test(DIAGNOSIS[cause][audience].reason) &&
        !/database/i.test(DIAGNOSIS[cause][audience].reason),
      DIAGNOSIS[cause][audience].reason,
    );
  }
}

/* -------------------------------------------------------------------------- */
console.log('\nA request that died in transit');

for (const which of ['lost', 'interrupted'] as const) {
  for (const audience of ['staff', 'family'] as const) {
    const copy = CONNECTION_DROPPED[which][audience];
    ok(
      `${which}/${audience}: admits it may have gone through`,
      /may or may not have (been saved|gone through)/i.test(copy.body),
      copy.body,
    );
    ok(
      `${which}/${audience}: says to check before trying again`,
      /check/i.test(copy.next),
      copy.next,
    );
    ok(
      `${which}/${audience}: does not blame the database`,
      !/database/i.test(`${copy.title} ${copy.body} ${copy.next}`),
    );
  }
}

/* -------------------------------------------------------------------------- */
/*
 * Every `refusal()` names the action it came from.
 *
 * `refusal()`'s third argument is optional, and 64 call sites had left it off
 * — so whenever one of those branches caught something it had NOT branched on
 * (a `42703`, a `42P01`: the codes `EXPECTED_CODES` deliberately keeps) the
 * row landed on the route `action:unknown`. The log recorded that a write
 * failed and lost the only field that says WHICH write, which is most of the
 * value of having recorded it. `app_errors` has such rows in it.
 *
 * Parsed rather than grepped, deliberately. The first version of this scan was
 * a regex and it was wrong twice: it counted `refusal(` inside doc comments,
 * and it read the shorthand `{ page, table }` as unlabelled because there is
 * no colon in it. Both mistakes inflate the number, and a guard that cries
 * wolf gets switched off.
 */
console.log('\nEvery refusal() is attributable\n');

const LABEL_KEYS = new Set(['action', 'page', 'table']);
const unlabelled: string[] = [];

const sources = execSync("grep -rl 'refusal' src --include='*.ts' --include='*.tsx'", {
  encoding: 'utf8',
}).trim().split('\n').filter(Boolean);

for (const file of sources) {
  const text = readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(
    file, text, ts.ScriptTarget.Latest, true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'refusal' &&
      node.arguments.length >= 2
    ) {
      const ctx = node.arguments[2];
      let labelled = !!ctx;
      if (ctx && ts.isObjectLiteralExpression(ctx)) {
        labelled = ctx.properties.some(
          (p) => !!p.name && ts.isIdentifier(p.name) && LABEL_KEYS.has(p.name.text),
        );
      }
      if (!labelled) {
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        unlabelled.push(`${file}:${line + 1}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}

ok(
  `all refusal() calls carry an action/page/table label (${sources.length} files scanned)`,
  unlabelled.length === 0,
  unlabelled.length
    ? `these would report as \`action:unknown\`:\n      ${unlabelled.join('\n      ')}`
    : '',
);

/* -------------------------------------------------------------------------- */
console.log('\nWhat each reader actually sees\n');
for (const kind of ALL_KINDS) {
  for (const audience of ['staff', 'family'] as const) {
    const n = noticeFor({ kind, audience, reference: kind === 'database' ? '4f2c9a10-3b77' : null });
    console.log(`  [${n.tone === 'error' ? 'RED  ' : 'AMBER'}] ${audience.padEnd(6)} ${kind}`);
    console.log(`          ${n.title}`);
    console.log(`          ${n.body}`);
    if (n.next) console.log(`          → ${n.next}`);
    if (n.reference) console.log(`          Ref ${n.reference}`);
  }
}

console.log(`\nG40: ${failed === 0 ? 'PASS' : `FAIL — ${failed} check(s)`}`);
process.exit(failed === 0 ? 0 : 1);
