/**
 * The push adapter's two decisions that cannot be checked by reading it.
 *
 * ── Why this test exists ────────────────────────────────────────────────────
 * `fcm.ts` does two things whose failures are silent and expensive, and nothing
 * else in the pipeline can catch either.
 *
 * The first is CLASSIFICATION. Every refusal FCM makes arrives as an HTTP error
 * with a sentence, and the adapter has to sort them into "this token is dead,
 * delete the row" and "the gateway or the credential is unhappy, keep it". Get
 * that backwards in one direction and `device_tokens` grows without bound while
 * every campaign pays for phones that were wiped years ago. Get it backwards in
 * the other and one bad hour of Google's — or one expired service account —
 * DELETES the estate's entire device table, and the only way back is for every
 * parent to reinstall. There is no louder symptom in between; both mistakes
 * look like push working slightly worse than expected.
 *
 * The second is the SINGLE-FLIGHT token mint. Its whole purpose is to hold under
 * concurrency, so the one condition worth asserting is the one a single-threaded
 * read of the code cannot show: a thousand simultaneous sends must mint one
 * token, not a thousand. That is the difference between a campaign sending and
 * Google answering 429 to all of it.
 *
 * ── Why `fetch` is stubbed rather than reaching FCM ────────────────────────
 * Because the interesting inputs are Google's failures, and they cannot be
 * summoned on demand — there is no way to ask the real API for an
 * `UNREGISTERED` at the moment a test wants one. The refusal shapes below are
 * copied from the v1 error model, and the live credential was separately
 * confirmed against the real endpoint (a dead token really does come back
 * `INVALID_ARGUMENT`, which is why that case is here).
 *
 * `--test-isolation=process` is what makes stubbing a global safe — see the
 * note in `unit-register.mjs`; two other files in this suite replace `fetch`
 * for their own reasons.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';

import { resetFcmCache, sendFcm, sendFcmMulticast, isFcmConfigured } from '@/lib/messaging/fcm';

/**
 * A throwaway RSA key, generated per run.
 *
 * The adapter signs a real JWT with whatever it is given, so the test needs a
 * real key — but emphatically not the project's. A committed private key would
 * be a credential in git whatever it unlocks, and a generated one proves the
 * same thing: that `createSign` accepts what `serviceAccount()` produced.
 */
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

/**
 * Do not let the real pacer run inside a unit test.
 *
 * `sendFcm` takes a slot from `rate-limit.ts` before every request, and the
 * shipped rate is 500/s — so the thousand-send case below spent two seconds
 * asleep and burning CPU. Harmless alone; not harmless in the suite, where it
 * ran beside `send-rate-limit.test.ts`, whose assertions are about MILLISECOND
 * spacing. That test began failing about one run in three, passing on its own
 * every time — the exact intermittent the register's header warns about.
 *
 * The pacing is that file's subject, not this one's. Here the rate is set out
 * of the way so what is measured is the single-flight latch and nothing else.
 */
process.env.MESSAGING_RATE_FCM = '1000000';

function installAccount(): void {
  process.env.FIREBASE_SERVICE_ACCOUNT = JSON.stringify({
    client_email: 'unit-tests@schoolradar-erp.iam.gserviceaccount.com',
    project_id: 'schoolradar-erp',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  });
  resetFcmCache();
}

/** The token endpoint's answer, and then whatever the case wants from FCM. */
function stubFetch(
  onSend: (url: string) => { status: number; body: unknown },
  counters?: { mints: number },
): void {
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input.toString();

    if (url.includes('oauth2.googleapis.com')) {
      if (counters) counters.mints += 1;
      return new Response(JSON.stringify({ access_token: 'stub-token', expires_in: 3600 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    const { status, body } = onSend(url);
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
}

/* -------------------------------------------------------------------------- */
/* Configuration                                                              */
/* -------------------------------------------------------------------------- */

test('an absent service account is reported, not thrown', async () => {
  delete process.env.FIREBASE_SERVICE_ACCOUNT;
  resetFcmCache();

  assert.equal(isFcmConfigured(), false);

  // A platform that has not set push up must get a sentence it can act on, not
  // a stack trace in the drain — every other channel answers `skipped` for the
  // same state.
  const result = await sendFcm('any-token', { title: 't', body: 'b' });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'not-configured');
  assert.equal(result.permanent, false, 'an unconfigured platform must not delete tokens');
});

test('a service account missing a field is treated as absent', async () => {
  process.env.FIREBASE_SERVICE_ACCOUNT = JSON.stringify({ project_id: 'schoolradar-erp' });
  resetFcmCache();
  assert.equal(isFcmConfigured(), false);

  process.env.FIREBASE_SERVICE_ACCOUNT = 'not json at all';
  resetFcmCache();
  assert.equal(isFcmConfigured(), false, 'unparseable JSON must not throw at import or at send');
});

/* -------------------------------------------------------------------------- */
/* Classification — the half that decides whether tokens survive              */
/* -------------------------------------------------------------------------- */

const DEAD = [
  ['UNREGISTERED', 404],
  ['INVALID_ARGUMENT', 400],
  ['SENDER_ID_MISMATCH', 403],
] as const;

for (const [errorCode, status] of DEAD) {
  test(`${errorCode} is permanent, so the token is pruned`, async () => {
    installAccount();
    stubFetch(() => ({
      status,
      body: { error: { status: errorCode, message: 'nope', details: [{ errorCode }] } },
    }));

    const result = await sendFcm('dead-token', { title: 't', body: 'b' });
    assert.equal(result.ok, false);
    assert.equal(result.permanent, true, `${errorCode} must mark the token for deletion`);
    assert.equal(result.code, errorCode);
  });
}

const KEEP = [
  ['UNAVAILABLE', 503],
  ['INTERNAL', 500],
  ['QUOTA_EXCEEDED', 429],
] as const;

for (const [errorCode, status] of KEEP) {
  test(`${errorCode} is transient, so the token is kept`, async () => {
    installAccount();
    stubFetch(() => ({
      status,
      body: { error: { status: errorCode, message: 'later', details: [{ errorCode }] } },
    }));

    const result = await sendFcm('good-token', { title: 't', body: 'b' });
    assert.equal(result.ok, false);
    assert.equal(result.permanent, false, `${errorCode} must NOT delete a working token`);
  });
}

test('a credential failure never deletes tokens', async () => {
  installAccount();
  // 401 is the SERVICE ACCOUNT, and every message will fail identically until
  // somebody rotates it. Treating it as a dead token would empty the estate's
  // device table on the day a key expired.
  stubFetch(() => ({
    status: 401,
    body: { error: { status: 'UNAUTHENTICATED', message: 'invalid credential' } },
  }));

  const result = await sendFcm('innocent-token', { title: 't', body: 'b' });
  assert.equal(result.permanent, false, 'a 401 must never be read as a dead token');
});

/* -------------------------------------------------------------------------- */
/* One person, several devices                                                */
/* -------------------------------------------------------------------------- */

test('reaching one device of several counts as reached, and prunes the dead ones', async () => {
  installAccount();
  stubFetch((url) => url.includes('messages:send')
    ? { status: 200, body: { name: 'projects/schoolradar-erp/messages/1' } }
    : { status: 200, body: {} });

  // First the happy case: every device takes it.
  let outcome = await sendFcmMulticast(['a', 'b'], { title: 't', body: 'b' });
  assert.equal(outcome.ok, true);
  assert.deepEqual(outcome.deadTokens, []);

  // Now one live phone and one wiped one. The person WAS reached, and the wiped
  // token still has to come back for pruning — reporting only the success would
  // leave it in the table for ever.
  let call = 0;
  stubFetch(() => {
    call += 1;
    return call === 1
      ? {
          status: 404,
          body: { error: { status: 'UNREGISTERED', details: [{ errorCode: 'UNREGISTERED' }] } },
        }
      : { status: 200, body: { name: 'projects/schoolradar-erp/messages/2' } };
  });

  outcome = await sendFcmMulticast(['wiped', 'live'], { title: 't', body: 'b' });
  assert.equal(outcome.ok, true, 'one live device means the person was reached');
  assert.deepEqual(outcome.deadTokens, ['wiped']);
});

test('a person with no registered device is not a failure to report', async () => {
  installAccount();
  const outcome = await sendFcmMulticast([], { title: 't', body: 'b' });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.code, 'no-device');
  assert.deepEqual(outcome.deadTokens, [], 'nothing to prune when nothing was tried');
});

/* -------------------------------------------------------------------------- */
/* Where a tap lands                                                          */
/* -------------------------------------------------------------------------- */

test('a link travels as data, never as webpush.fcm_options.link', async () => {
  installAccount();
  let sent: { message?: Record<string, unknown> } | null = null;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('oauth2.googleapis.com')) {
      return new Response(JSON.stringify({ access_token: 'stub', expires_in: 3600 }), { status: 200 });
    }
    sent = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ name: 'projects/x/messages/1' }), { status: 200 });
  }) as typeof fetch;

  await sendFcm('t', { title: 't', body: 'b', link: '/parent/notices' });

  // `fcm_options.link` must be an absolute HTTPS URL and these links are paths.
  // A message FCM refuses comes back INVALID_ARGUMENT, which the classifier
  // above reads as a dead token, so a relative link there risks deleting the
  // recipient's devices. The service worker and the app both read `data.link`.
  const message = (sent as { message?: Record<string, unknown> } | null)?.message ?? {};
  assert.equal((message.data as Record<string, string>).link, '/parent/notices');
  assert.equal(message.webpush, undefined, 'no webpush block, so no fcm_options.link');
});

/* -------------------------------------------------------------------------- */
/* The single-flight mint — the scale assertion                               */
/* -------------------------------------------------------------------------- */

test('a thousand concurrent sends mint exactly one access token', async () => {
  installAccount();
  const counters = { mints: 0 };
  stubFetch(() => ({ status: 200, body: { name: 'projects/schoolradar-erp/messages/x' } }), counters);

  // Launched together, deliberately: every one of them finds an empty cache.
  // Without the latch in `accessToken()` each would start its own mint, which is
  // a thousand RS256 signatures and a certain 429 from Google's token endpoint
  // at exactly the moment of peak load.
  const sends = Array.from({ length: 1000 }, (_, i) =>
    sendFcm(`token-${i}`, { title: 't', body: 'b' }),
  );
  const results = await Promise.all(sends);

  assert.equal(results.every((r) => r.ok), true, 'every send should have succeeded');
  assert.equal(counters.mints, 1, `expected one mint under concurrency, got ${counters.mints}`);
});

test('the cached token is reused across later sends', async () => {
  installAccount();
  const counters = { mints: 0 };
  stubFetch(() => ({ status: 200, body: { name: 'projects/schoolradar-erp/messages/x' } }), counters);

  await sendFcm('one', { title: 't', body: 'b' });
  await sendFcm('two', { title: 't', body: 'b' });
  await sendFcm('three', { title: 't', body: 'b' });

  // Sequential, so the latch is not what is being tested — the CACHE is. A mint
  // per message is an hour of signing on a million-device campaign.
  assert.equal(counters.mints, 1, 'the token must be minted once and reused');
});

test('a refused mint is reported and does not poison the latch', async () => {
  installAccount();
  let attempt = 0;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('oauth2.googleapis.com')) {
      attempt += 1;
      // Refuse once, then accept — a rotated key, or a blip.
      return attempt === 1
        ? new Response(JSON.stringify({ error_description: 'Invalid JWT Signature.' }), {
            status: 400,
          })
        : new Response(JSON.stringify({ access_token: 'stub', expires_in: 3600 }), { status: 200 });
    }
    return new Response(JSON.stringify({ name: 'projects/x/messages/1' }), { status: 200 });
  }) as typeof fetch;

  const first = await sendFcm('t', { title: 't', body: 'b' });
  assert.equal(first.ok, false);
  assert.equal(first.code, 'auth');
  assert.match(first.error ?? '', /Invalid JWT Signature/);

  // The latch must have been released. If a failed mint left its rejected
  // promise cached, push would stay broken until the process restarted — which
  // on a serverless deploy means until traffic happened to move.
  const second = await sendFcm('t', { title: 't', body: 'b' });
  assert.equal(second.ok, true, 'a later send must be able to mint again');
});
