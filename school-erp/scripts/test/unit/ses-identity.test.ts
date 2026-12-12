/**
 * Registering a sending domain Amazon already holds.
 *
 * ── Why this test exists ────────────────────────────────────────────────────
 * `createSesIdentity` is how this product ADOPTS an identity, not merely how it
 * creates one. The row it writes into `mail_identities` is what
 * `resolveMailSender` reads, so an identity that exists at AWS and not in this
 * database is one no school can send from — and the screen offers no other way
 * to record it. Registering a domain somebody already verified in the SES
 * console therefore has to succeed.
 *
 * It did not. `schoolradar.in` was verified in the console on 2026-09-18 while
 * the production-access ticket was in the queue — the obvious order to do it
 * in — and every attempt to register it in `/master/integrations` answered
 * "Email identity schoolradar.in already exist." and wrote nothing. The domain
 * was verified at Amazon, absent here, and unreachable through any screen.
 *
 * ── The trap, which is worth stating precisely ─────────────────────────────
 * The code had always meant to treat a duplicate as success. The condition it
 * used could not fire:
 *
 *   SES v2 sends NO `__type` in the body. A duplicate identity answers `400`
 *   with `{"message":"Email identity schoolradar.in already exist."}` and the
 *   exception name appears ONLY in the `x-amzn-errortype` header. Matching
 *   `/AlreadyExists/` against the body is matching it against the word
 *   "exist." — which is not the same string, and never becomes one.
 *
 * So the test below asserts on the header, and a second one pins the body
 * Amazon actually sends: if a future refactor goes back to reading the body it
 * fails here rather than in a console six weeks later.
 *
 * `fetch` is stubbed because the point is the response SHAPE, not the network.
 * The status, the header and the body are the ones a real `ap-south-1` account
 * returned; they are recorded in the repo's SES notes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createSesIdentity } from '@/lib/messaging/ses';

const CREDENTIALS = {
  region: 'ap-south-1',
  accessKeyId: 'AKIDEXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
};

/** Exactly what SES v2 answers a second `CreateEmailIdentity` for a domain. */
const DUPLICATE_BODY = '{"message":"Email identity schoolradar.in already exist."}';

/** What `GetEmailIdentity` then returns for that verified domain. */
const IDENTITY_BODY = JSON.stringify({
  IdentityType: 'DOMAIN',
  VerifiedForSendingStatus: true,
  DkimAttributes: {
    Status: 'SUCCESS',
    Tokens: ['aaaa', 'bbbb', 'cccc'],
  },
});

/**
 * Stand in for the network for the duration of one call.
 *
 * Returns the list of paths that were requested, which is how the tests below
 * tell "adopted the existing identity" from "never asked a second time".
 */
function stubFetch(
  replies: Array<{ status: number; headers?: Record<string, string>; body: string }>,
): { paths: string[]; restore: () => void } {
  const original = globalThis.fetch;
  const paths: string[] = [];
  let call = 0;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    paths.push(new URL(url).pathname);

    const reply = replies[Math.min(call, replies.length - 1)];
    call += 1;

    return new Response(reply.body, {
      status: reply.status,
      headers: { 'content-type': 'application/json', ...(reply.headers ?? {}) },
    });
  }) as typeof globalThis.fetch;

  return { paths, restore: () => void (globalThis.fetch = original) };
}

test('a domain AWS already holds is adopted, not refused', async () => {
  const stub = stubFetch([
    { status: 400, headers: { 'x-amzn-errortype': 'AlreadyExistsException' }, body: DUPLICATE_BODY },
    { status: 200, body: IDENTITY_BODY },
  ]);

  try {
    const result = await createSesIdentity(CREDENTIALS, 'schoolradar.in');

    assert.equal(result.ok, true, result.error ?? 'the duplicate was refused');
    assert.equal(result.error, null);
    assert.equal(result.identity?.verified, true);
    assert.deepEqual(result.identity?.dkimTokens, ['aaaa', 'bbbb', 'cccc']);

    // The second call is the read-back. Without it the tokens the school has to
    // publish would be lost, which is the whole reason the row is written.
    assert.equal(stub.paths.length, 2, 'the identity was not read back after the duplicate');
    assert.match(stub.paths[1], /\/v2\/email\/identities\/schoolradar\.in$/);
  } finally {
    stub.restore();
  }
});

test('the duplicate body alone does not contain the exception name', () => {
  // The guard this test protects reads `x-amzn-errortype`. If somebody moves it
  // back onto the body, this is the assertion that says why it cannot work.
  assert.equal(
    /AlreadyExists/i.test(DUPLICATE_BODY),
    false,
    'AWS changed the body — the header is still the authority, but re-read the guard',
  );
});

test('a 400 that is not a duplicate is still a failure', async () => {
  const stub = stubFetch([
    {
      status: 400,
      headers: { 'x-amzn-errortype': 'BadRequestException' },
      body: '{"message":"Invalid domain name."}',
    },
  ]);

  try {
    const result = await createSesIdentity(CREDENTIALS, 'not a domain');

    assert.equal(result.ok, false);
    assert.equal(result.identity, null);
    assert.match(result.error ?? '', /Invalid domain name/);
    assert.equal(stub.paths.length, 1, 'a real failure must not fall through to the read-back');
  } finally {
    stub.restore();
  }
});
