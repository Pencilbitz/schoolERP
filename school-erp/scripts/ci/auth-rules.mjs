/**
 * G9 — the session must survive a redirect.
 *
 * This guard exists because the same bug arrived twice, a month apart, wearing
 * a different hat both times: a user is signed out for no reason they can name,
 * on a page that had nothing to do with it, and it cannot be reproduced because
 * reproducing it means catching a token in the hour between rotation and
 * expiry.
 *
 * Both times the cause was a session the middleware refreshed and then dropped.
 * The invariant that stops it is structural rather than careful: there is
 * exactly ONE place in the middleware that builds a redirect, and that place
 * copies the cookies the refresh wrote. A second `NextResponse.redirect(` — the
 * obvious thing to type when adding a route rule — is the regression, so it is
 * the thing this checks.
 */
import { readFileSync } from 'node:fs';

const MIDDLEWARE = 'src/lib/supabase/middleware.ts';
const source = readFileSync(MIDDLEWARE, 'utf8');

/**
 * Comments are stripped before counting. The doc comment on `redirectTo`
 * explains the bug by naming the call that causes it, and a guard that failed
 * because of its own explanation would teach people to stop writing them.
 */
const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

let failed = 0;
const check = (what, ok, why) => {
  if (!ok) failed += 1;
  console.log(`  ${ok ? '✓' : '✗'} ${what}${ok || !why ? '' : `\n      ${why}`}`);
};

console.log('G9 — auth session\n');
console.log('Redirects carry the refreshed session');

const redirects = code.match(/NextResponse\.redirect\(/g) ?? [];
check(
  'exactly one place builds a redirect',
  redirects.length === 1,
  `${redirects.length} found in ${MIDDLEWARE}. Every redirect must go through redirectTo(), which carries the cookies the token refresh wrote — a bare NextResponse.redirect() throws them away and signs the user out up to an hour later.`,
);

const helper = code.match(/function redirectTo\([\s\S]*?\n}/)?.[0] ?? '';
check(
  'redirectTo() copies the cookies it was handed',
  /carrying\.cookies\.getAll\(\)/.test(helper) && /redirect\.cookies\.set\(/.test(helper),
  'redirectTo() must copy every cookie from the response the refresh wrote onto the redirect it returns.',
);
check(
  'redirectTo() is given the response to carry',
  /function redirectTo\([^)]*carrying: NextResponse/.test(code),
  'The third parameter is the response holding the refreshed cookies.',
);

const calls = code.match(/redirectTo\(request,[^)]*\)/g) ?? [];
check(
  `all ${calls.length} call site(s) pass it`,
  calls.length > 0 && calls.every((call) => call.includes('response')),
  `These do not: ${calls.filter((call) => !call.includes('response')).join(', ')}`,
);

console.log('\nThe session is verified, not read off the cookie');

/**
 * The rule is that the token is VERIFIED. It is not that it is verified in one
 * particular place.
 *
 * This asked for `getUser()` by name until 2026-08-19, which was the only way
 * to say it while the auth server was the only thing that could check a
 * signature. It is no longer: the project issues ES256 tokens, so `getClaims()`
 * checks the signature here against the project's published JWKS — the same
 * test, without the ~257ms round trip that was being paid twice on every
 * request.
 *
 * Both are accepted, and the reasons the original rule gave still hold for
 * both. Verification: a forged or tampered token fails `getClaims()` exactly as
 * it fails at the auth server, and if the algorithm is symmetric or WebCrypto
 * is missing the library falls back to `getUser()` itself. Rotation:
 * `getClaims()` resolves the session before it verifies, which refreshes an
 * expiring token and hands the new pair to `setAll` — so the cookies that the
 * redirect rules above exist to carry are still written.
 *
 * What is NOT accepted is unchanged, and is the next check: reading the cookie
 * and believing it.
 */
check(
  'middleware verifies the token (getUser() or getClaims())',
  /auth\.getUser\(/.test(code) || /auth\.getClaims\(/.test(code),
  'The routing decision must rest on a token that has been verified — either against the auth server with getUser(), or against the project JWKS with getClaims(). Decoding one is not verifying it.',
);
check(
  'middleware does not trust getSession()',
  !/auth\.getSession\(/.test(code),
  'getSession() returns whatever is in the cookie, unverified — it cannot be the basis of a routing decision.',
);

console.log('\nA failed call is not a signed-out user');
check(
  'a transport failure with a cookie in hand is let through',
  /holdsAuthCookie/.test(code) && /rejected/.test(code),
  'A 5xx or a timeout is not an answer. Only a 4xx means the token was refused.',
);

/**
 * ── And the other edge: a MISSING session is not a failed call ──────────────
 *
 * The rule above has a mirror image, and leaving it unguarded cost the project
 * a third variant of the same bug on 2026-08-28. Read too generously, "not an
 * answer" swallows the plainest answer there is — an empty cookie jar — and the
 * two layers then deadlock: the middleware lets the request through because it
 * cannot prove the user is signed out, and `getSession()` throws for the same
 * reason. The user gets "Something went wrong" on every page, forever, with no
 * route to /login.
 *
 * The way in was a stale cookie for a retired Supabase project ref, which looks
 * like a session to `holdsAuthCookie` and resolves to nothing for the client.
 *
 * Checked by BEHAVIOUR rather than by grep, because both directions matter and
 * the failure mode is a judgement call about specific inputs, not a shape in
 * the source. Every case below is one this project has actually been bitten by.
 */
const { meansSignedOut } = await import('../../src/lib/auth/auth-failure.ts');

const FINAL = [
  ['no error at all — nothing failed, nobody is there', [null]],
  ['AuthSessionMissingError — no session to refresh', [{ name: 'AuthSessionMissingError', status: 400 }]],
  ['401 from the auth server', [{ status: 401 }]],
  ['session_not_found', [{ status: 400, code: 'session_not_found' }]],
  ['a stale project-ref cookie: no claims, nothing to refresh', [null, { name: 'AuthSessionMissingError', status: 400 }]],
];

const TRANSIENT = [
  ['a 5xx from the auth server', [{ status: 503 }]],
  ['a timeout with no status at all', [{ message: 'fetch failed' }]],
  ['429 — the auth server is busy, not the user signed out', [{ status: 429, code: 'over_request_rate_limit' }]],
  ['refresh_token_already_used — the loser of a rotation race', [{ status: 400, code: 'refresh_token_already_used' }]],
  ['both attempts failed to connect', [{ status: 503 }, { status: 502 }]],
];

for (const [what, attempts] of FINAL) {
  check(
    `signed out: ${what}`,
    meansSignedOut(...attempts) === true,
    'This is an ANSWER. Treating it as transient strands the browser on an error page it cannot leave, because retrying asks the same empty cookie jar the same question.',
  );
}

for (const [what, attempts] of TRANSIENT) {
  check(
    `not signed out: ${what}`,
    meansSignedOut(...attempts) === false,
    'This is not an answer about the credential. Treating it as one signs out a user who did nothing wrong — the bug this whole module exists to stop.',
  );
}

console.log('\nBoth layers ask the same question');
const sessionSource = readFileSync('src/lib/auth/session.ts', 'utf8');
for (const [file, text] of [
  [MIDDLEWARE, source],
  ['src/lib/auth/session.ts', sessionSource],
]) {
  check(
    `${file} classifies through meansSignedOut()`,
    /meansSignedOut\(/.test(text),
    'The middleware and the page-level resolver must reach the same verdict from the same inputs. When they disagreed, one let the request through and the other threw.',
  );
}

/**
 * ── And the third edge: a transient verdict with no end ─────────────────────
 *
 * The two rules above decide ONE exchange with the auth server. Neither can see
 * the tenth in a row, and that gap is a dead end of its own: forgiven for ever,
 * `refresh_token_already_used` is "Something went wrong" on every page with no
 * route to /login — which is the SAME ending as the bug above it, reached by
 * the layer that refuses to draw a conclusion rather than the one that draws it
 * too fast.
 *
 * Recorded on 2026-09-12 in `app_errors`: /chat, /academics/calendar and
 * /exams/masters/<id> all throwing "Could not confirm your session just now"
 * across a five-minute window, after a tab was left idle.
 *
 * Both directions are checked, because the fix for one is the regression in the
 * other: too eager and a single blip signs somebody out, too patient and the
 * wall comes back.
 */
console.log('\nA transient verdict is forgiven, but not for ever');

const { TRANSIENT_GRACE_MS, TRANSIENT_CONTINUITY_MS, readTransientRun, stampTransientRun, transientGraceExpired } =
  await import('../../src/lib/auth/auth-failure.ts');

const NOW = 1_760_000_000_000;
const run = (started, lastSeen = started) => readTransientRun(`${started}:${lastSeen}`, NOW);

check(
  'the grace outlasts Supabase\'s 10s refresh-token reuse interval',
  TRANSIENT_GRACE_MS > 10_000,
  'Inside the reuse interval refresh_token_already_used is the loser of a rotation race. A grace shorter than it would sign out the loser — the exact bug meansSignedOut() exists to stop.',
);
check(
  'a run survives the 60s presence heartbeat alone',
  TRANSIENT_CONTINUITY_MS > 60_000,
  'A user staring at the error page without clicking still generates the heartbeat. If that gap breaks the run, the grace restarts for ever and the wall is back.',
);

check(
  'no stamp: forgiven',
  transientGraceExpired(readTransientRun(undefined, NOW), NOW) === false,
  'The first unanswerable failure must always go through. Anything else signs a user out on one blip.',
);
check(
  'a rubbish stamp: forgiven',
  transientGraceExpired(readTransientRun('not-a-run', NOW), NOW) === false,
  'An unparseable cookie is not evidence of anything, least of all a sign-out.',
);
check(
  'a run still inside the grace: forgiven',
  transientGraceExpired(run(NOW - TRANSIENT_GRACE_MS + 5_000), NOW) === false,
  'A cold instance fetching JWKS, a burst of 429s and a rotation race all resolve inside the window.',
);
check(
  'a run past the grace: an answer',
  transientGraceExpired(run(NOW - TRANSIENT_GRACE_MS - 1_000, NOW - 1_000), NOW) === true,
  'Past the window the credential does not work and never will. Going on forgiving it is the wall: every page an error, and no route to /login.',
);
check(
  'a STALE run is a new run, not a spent grace',
  readTransientRun(`${NOW - 3_600_000}:${NOW - 3_600_000}`, NOW) === null,
  'A stamp left behind by a run that ended must not be inherited. Otherwise one blip an hour later escalates on its first attempt — the false sign-out, reintroduced by the guard against its opposite.',
);
check(
  'a stamp from the future does not escalate',
  transientGraceExpired(run(NOW + 600_000), NOW) === false,
  'A clock that moved between requests is the same skew this module already forgives on expires_at. A forgiving read of a broken clock signs nobody out.',
);

const advanced = stampTransientRun(run(NOW - 30_000, NOW - 5_000), NOW);
check(
  're-stamping keeps the start and moves the sighting',
  advanced === `${NOW - 30_000}:${NOW}`,
  'The grace is measured from the FIRST failure. Re-stamping the start would reset the clock on every request and the run would never expire.',
);
check(
  'the first stamp of a run starts at now',
  stampTransientRun(null, NOW) === `${NOW}:${NOW}`,
  'A run with no history begins here.',
);

console.log(
  failed === 0
    ? '\nG9: PASS — a redirect cannot cost somebody their session.\n'
    : `\nG9: FAIL — ${failed} rule(s) broken.\n`,
);
process.exit(failed === 0 ? 0 : 1);
