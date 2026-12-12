import { createHash, createHmac } from 'node:crypto';

/**
 * AWS Signature Version 4.
 *
 * ── Why this is its own module, and not part of the SES adapter ────────────
 * Two reasons, and the second is the real one.
 *
 * It is not about SES. The signature is a hash chain over a canonical string
 * and knows nothing about email; the service name is an argument.
 *
 * And it is the one piece of the SES work that cannot be checked by reading it.
 * A signature wrong by one newline sends nothing, for ever, and reports
 * `SignatureDoesNotMatch` — which names none of the five things that could
 * have caused it. AWS publishes a signing test suite with fixed inputs and the
 * exact header a correct implementation must produce, and running the real
 * function against those requires importing it from a plain node test. The SES
 * adapter is `server-only` and pulls in a MIME builder, neither of which loads
 * outside the framework. So the part that needs proving lives where it can be
 * proved: `scripts/test/unit/ses-sigv4.test.ts`.
 *
 * ── Why the AWS SDK is not a dependency ────────────────────────────────────
 * `@aws-sdk/client-sesv2` is megabytes of client for four calls. This is the
 * whole of what it would have been used for.
 */

const ALGORITHM = 'AWS4-HMAC-SHA256';

function sha256Hex(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

function hmac(key: Buffer | string, value: string): Buffer {
  return createHmac('sha256', key).update(value, 'utf8').digest();
}

/**
 * `20260917T041500Z` and `20260917`, which is the only date format AWS accepts.
 *
 * Built from the ISO string rather than assembled field by field: the two must
 * describe the same instant or the signature is rejected with a message about
 * credentials, which sends the reader to look at the key.
 */
function stamps(now: Date): { amzDate: string; dateStamp: string } {
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return { amzDate, dateStamp: amzDate.slice(0, 8) };
}

/**
 * The four-step signing key.
 *
 * Derived per request rather than cached. The chain is four HMACs over short
 * strings — microseconds — and caching it would mean holding a key derived from
 * the secret in module scope for the life of the process, which is a longer
 * life than the secret deserves.
 */
function signingKey(
  secret: string,
  dateStamp: string,
  region: string,
  service: string,
): Buffer {
  return hmac(hmac(hmac(hmac(`AWS4${secret}`, dateStamp), region), service), 'aws4_request');
}

/**
 * One path segment, encoded the way AWS wants it in the CANONICAL request.
 *
 * `encodeURIComponent` is close but not equal to AWS's rule: it leaves
 * `!'()*` alone, and AWS treats only `A-Za-z0-9-_.~` as unreserved. The
 * difference never shows up in a domain and shows up immediately in the local
 * part of an email address, which is where this is used.
 */
function encodeSegment(segment: string): string {
  return encodeURIComponent(segment).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/**
 * The canonical URI: every segment encoded ONE MORE TIME than the URL carries.
 *
 * ── Why this is not just `input.path` ──────────────────────────────────────
 * SigV4 requires each path segment to be URI-encoded TWICE for every service
 * except S3. The request line carries the single-encoded form and the signature
 * is computed over the double-encoded one, so a caller that hands us an already
 * encoded path — which `getSesIdentity` does, via `encodeURIComponent` — must
 * have that form encoded again here or the signature will not match.
 *
 * This is invisible for every path made only of unreserved characters, which is
 * why it went unnoticed: `/v2/email/account` and a domain identity like
 * `mail.example.com` are byte-identical before and after. An EMAIL identity is
 * not — the `@` becomes `%40` in the URL and must be `%2540` in the signature —
 * and SES answered every such request with 403 SignatureDoesNotMatch, which
 * names the secret key and not the path.
 *
 * Splitting on `/` and rejoining keeps the separators literal; only the
 * segments between them are encoded.
 */
function canonicalUri(path: string): string {
  return path.split('/').map(encodeSegment).join('/');
}

export interface SignedRequest {
  url: string;
  method: 'GET' | 'POST' | 'PUT';
  headers: Record<string, string>;
  body: string;
}

export interface SignInput {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  /** `ses` in this module. A parameter so the AWS test vectors can be run. */
  service: string;
  host: string;
  method: SignedRequest['method'];
  /** Already percent-encoded, exactly as it appears in the URL. */
  path: string;
  body: string;
  now: Date;
}

/**
 * A request AWS will accept, or one it will refuse for a reason worth reading.
 *
 * ── Why this is exported, and generic in the service ───────────────────────
 * Because it is the one piece of this session that cannot be checked by looking
 * at it, and the one whose failure mode is total: a signature that is wrong by
 * a newline sends nothing, ever, and says `SignatureDoesNotMatch` — which names
 * none of the four things that could have caused it. AWS publishes a signing
 * test suite with known-good inputs and outputs, and taking `service` and
 * `host` as arguments is what lets `scripts/test/unit/ses-sigv4.test.ts` run
 * this exact function against them. The alternative was believing it.
 *
 * ── What goes wrong if you edit this ───────────────────────────────────────
 * The canonical request is whitespace-significant to the byte. The path is
 * signed DOUBLE-encoded while the request is sent single-encoded — see
 * `canonicalUri`, and do not "simplify" the two back into one — the headers
 * must be lower-cased and sorted by name, each one ends with a newline
 * INCLUDING the last, and the payload hash is of the bytes actually sent. Run
 * the test.
 */
export function signV4(input: SignInput): SignedRequest {
  const { amzDate, dateStamp } = stamps(input.now);
  const payloadHash = sha256Hex(input.body);

  /*
    `x-amz-content-sha256` is deliberately NOT sent.

    S3 requires it; SES does not, and the payload hash reaches the signature
    through the last line of the canonical request either way. Leaving it out
    keeps the signed header set to the two AWS's own published vectors sign —
    which is what makes those vectors usable as a test of this function rather
    than of a variant of it.
  */
  const headers: Record<string, string> = {
    host: input.host,
    'x-amz-date': amzDate,
  };
  if (input.body !== '') headers['content-type'] = 'application/json';

  const names = Object.keys(headers).sort();
  const canonicalHeaders = names.map((name) => `${name}:${headers[name]}\n`).join('');
  const signedHeaders = names.join(';');

  const canonicalRequest = [
    input.method,
    // Double-encoded — see `canonicalUri`. The REQUEST still goes to
    // `input.path`; only the string being signed carries the extra encoding.
    canonicalUri(input.path),
    '', // no query string on any call this module makes
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const scope = `${dateStamp}/${input.region}/${input.service}/aws4_request`;
  const stringToSign = [ALGORITHM, amzDate, scope, sha256Hex(canonicalRequest)].join('\n');

  const signature = createHmac(
    'sha256',
    signingKey(input.secretAccessKey, dateStamp, input.region, input.service),
  )
    .update(stringToSign, 'utf8')
    .digest('hex');

  return {
    url: `https://${input.host}${input.path}`,
    method: input.method,
    headers: {
      ...headers,
      authorization: `${ALGORITHM} Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
    body: input.body,
  };
}

