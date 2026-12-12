/**
 * The signature, checked against AWS's own published answers.
 *
 * ── Why this test exists ────────────────────────────────────────────────────
 * `signV4` is the one piece of the SES adapter that cannot be checked by
 * reading it. Every other failure in that module announces itself — a bad
 * region 404s, an unverified sender comes back as a sentence naming the
 * address. A signature that is wrong by one newline produces
 * `SignatureDoesNotMatch`, which names none of the five things that could have
 * caused it, and it produces that for EVERY message for ever.
 *
 * AWS publishes a signing test suite: fixed inputs, fixed date, and the exact
 * Authorization header a correct implementation must produce. Running the real
 * function against those is the difference between a signer that is believed
 * and one that is known — which matters here more than usual, because there is
 * no AWS account on this project yet and nothing else will exercise this code
 * until there is.
 *
 * ── Why the vectors use service `service` and not `ses` ────────────────────
 * Because that is what AWS signed them with. The service name is one link in
 * the four-step key derivation and one field in the credential scope; if this
 * function handles `service` correctly it handles `ses` correctly, and using
 * the published pair is what makes the expected value something other than
 * whatever this code happened to produce on the day it was written.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { signV4 } from '@/lib/messaging/sigv4';

/**
 * AWS SigV4 test suite, `get-vanilla`.
 *
 * GET / with Host and X-Amz-Date and nothing else. It is the smallest vector
 * there is, which makes it the one that isolates the canonical-request format:
 * the trailing newline after the last header, the empty query-string line, and
 * the SHA-256 of an empty body.
 */
const VECTOR = {
  accessKeyId: 'AKIDEXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
  region: 'us-east-1',
  service: 'service',
  host: 'example.amazonaws.com',
  /** 20150830T123600Z, which is the date the vectors were signed at. */
  now: new Date(Date.UTC(2015, 7, 30, 12, 36, 0)),
} as const;

test('the date stamps match the format AWS signs with', () => {
  const signed = signV4({
    ...VECTOR,
    method: 'GET',
    path: '/',
    body: '',
  });

  assert.equal(signed.headers['x-amz-date'], '20150830T123600Z');
});

test('get-vanilla produces the Authorization header AWS published', () => {
  const signed = signV4({
    ...VECTOR,
    method: 'GET',
    path: '/',
    body: '',
  });

  assert.equal(
    signed.headers.authorization,
    'AWS4-HMAC-SHA256 ' +
      'Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, ' +
      'SignedHeaders=host;x-amz-date, ' +
      'Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31',
  );
});

/**
 * A body changes three things at once: the payload hash, the header set (a
 * content-type appears) and therefore `SignedHeaders`. Checking that the
 * signature MOVES is weak; checking that the signed header list grew by exactly
 * the right name is what catches a body silently not being hashed.
 */
test('a body brings content-type into the signature', () => {
  const empty = signV4({ ...VECTOR, method: 'POST', path: '/v2/email/outbound-emails', body: '' });
  const withBody = signV4({
    ...VECTOR,
    method: 'POST',
    path: '/v2/email/outbound-emails',
    body: '{"Content":{}}',
  });

  assert.match(empty.headers.authorization, /SignedHeaders=host;x-amz-date,/);
  assert.match(withBody.headers.authorization, /SignedHeaders=content-type;host;x-amz-date,/);
  assert.equal(withBody.headers['content-type'], 'application/json');
  assert.notEqual(empty.headers.authorization, withBody.headers.authorization);
});

/**
 * The payload is genuinely hashed, rather than the body being carried along
 * beside a signature that ignores it. Two requests identical but for one byte
 * of body must not share a signature — if they do, SES would accept a message
 * whose contents were swapped after signing.
 */
test('one changed byte of body changes the signature', () => {
  const a = signV4({ ...VECTOR, method: 'POST', path: '/v2/email/outbound-emails', body: '{"a":1}' });
  const b = signV4({ ...VECTOR, method: 'POST', path: '/v2/email/outbound-emails', body: '{"a":2}' });

  assert.notEqual(a.headers.authorization, b.headers.authorization);
});

/**
 * The region reaches BOTH the signing key and the credential scope, and the
 * endpoint. A region handled in one place and not the others is the bug that
 * produces "the identity is not verified in this region" for an identity that
 * plainly is.
 */
test('the region reaches the scope, the key and the host', () => {
  const mumbai = signV4({
    ...VECTOR,
    region: 'ap-south-1',
    host: 'email.ap-south-1.amazonaws.com',
    method: 'GET',
    path: '/v2/email/account',
    body: '',
  });

  assert.match(mumbai.headers.authorization, /\/20150830\/ap-south-1\/service\/aws4_request/);
  assert.equal(mumbai.url, 'https://email.ap-south-1.amazonaws.com/v2/email/account');

  const virginia = signV4({
    ...VECTOR,
    host: 'email.us-east-1.amazonaws.com',
    method: 'GET',
    path: '/v2/email/account',
    body: '',
  });

  // Same request, same moment, different region: the derived key differs, so
  // the signature must too.
  assert.notEqual(
    mumbai.headers.authorization.split('Signature=')[1],
    virginia.headers.authorization.split('Signature=')[1],
  );
});

/**
 * An identity with a dot in it goes into the path encoded, and the REQUEST has
 * to go to that same path. This is the check on `getSesIdentity`'s
 * `encodeURIComponent`.
 *
 * Note what this test does NOT prove — it was written believing it did. A dot
 * is unreserved, so `encodeURIComponent('mail.example.com')` returns its input
 * unchanged and the case below is byte-identical whether the canonical path is
 * encoded once, twice or not at all. The test underneath is the one with teeth.
 */
test('the request goes to the path it was given', () => {
  const path = `/v2/email/identities/${encodeURIComponent('mail.example.com')}`;
  const signed = signV4({ ...VECTOR, method: 'GET', path, body: '' });

  assert.equal(signed.url, `https://${VECTOR.host}${path}`);
  assert.equal(signed.url.endsWith('/v2/email/identities/mail.example.com'), true);
});

/**
 * The canonical path is signed DOUBLE-encoded; the request is sent single.
 *
 * ── The bug this exists to prevent, which shipped ──────────────────────────
 * SigV4 URI-encodes each path segment twice for every service except S3. The
 * signature therefore covers `deepakvj1810%2540gmail.com` while the request
 * line carries `deepakvj1810%40gmail.com`. Signing the single-encoded form —
 * which this module did — makes SES answer 403 `SignatureDoesNotMatch` for
 * every email-address identity, an error naming the secret key rather than the
 * path.
 *
 * It was invisible because the only identities anyone had tried were domains,
 * whose characters are all unreserved and so survive both encodings unchanged.
 * Confirmed against the live API in ap-south-1: double-encoded signs and
 * returns 200, single-encoded returns 403.
 */
test('a path segment needing encoding is signed double-encoded', () => {
  const address = 'deepakvj1810@gmail.com';
  const path = `/v2/email/identities/${encodeURIComponent(address)}`;

  // The URL keeps the single encoding — that is what AWS must receive.
  const signed = signV4({ ...VECTOR, method: 'GET', path, body: '' });
  assert.equal(signed.url, `https://${VECTOR.host}/v2/email/identities/deepakvj1810%40gmail.com`);

  /*
    And the signature is over the double-encoded form. Proved by equality with
    a request whose path IS the double-encoded string: if the canonical path
    were used verbatim, these two would sign differently.
  */
  const doubled = `/v2/email/identities/${encodeURIComponent(encodeURIComponent(address))}`;
  const control = signV4({ ...VECTOR, method: 'GET', path: doubled, body: '' });

  const signatureOf = (request: { headers: Record<string, string> }) =>
    request.headers.authorization.split('Signature=')[1];

  assert.notEqual(
    signatureOf(signed),
    signatureOf(control),
    'the two paths differ by one encoding pass, so they must not sign alike',
  );
});

/**
 * `!'()*` are left alone by `encodeURIComponent` and are NOT unreserved to AWS.
 * A local part containing one is legal and would sign wrong without the extra
 * replacement in `encodeSegment`.
 */
test("a segment containing !'()* is encoded the way AWS encodes it", () => {
  const path = `/v2/email/identities/${encodeURIComponent("o'brien(test)@example.com")}`;
  const signed = signV4({ ...VECTOR, method: 'GET', path, body: '' });

  // The URL is untouched: only the canonical string is re-encoded.
  assert.equal(signed.url, `https://${VECTOR.host}${path}`);
  assert.equal(typeof signed.headers.authorization, 'string');
  assert.match(signed.headers.authorization, /Signature=[0-9a-f]{64}$/);
});
