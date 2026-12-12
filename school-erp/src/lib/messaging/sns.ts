import { createVerify } from 'node:crypto';

/**
 * Proving that a delivery notification really came from Amazon.
 *
 * ── Why this cannot be skipped ─────────────────────────────────────────────
 * The endpoint this guards is unauthenticated by necessity: AWS has no session,
 * no cookie and no shared secret with this application, and the URL is
 * discoverable the moment it is configured. Everything downstream of it WRITES
 * — it adds addresses to a suppression list that stops this platform emailing
 * them, permanently, across every school.
 *
 * So an unverified endpoint is a denial-of-service with a POST: anybody could
 * forge a bounce for `principal@greenwood.edu` and that school would silently
 * stop being able to reach its own head teacher. Nothing would look broken. The
 * suppression list is exactly as trustworthy as this function.
 *
 * ── The three things that have to be checked, not one ──────────────────────
 * 1. The signature verifies against the certificate.
 * 2. The certificate came from AWS. A signature checked against a certificate
 *    the attacker also supplied proves nothing at all — and the URL is a field
 *    in the attacker's own JSON, so this is the check that actually matters.
 * 3. The canonical string is built from the fields AWS signed, in AWS's order.
 *    Get this wrong and everything fails closed, which is at least the safe
 *    direction.
 *
 * ── Why this module has no `server-only` ───────────────────────────────────
 * So the tests can import it. It is pure verification over strings and holds no
 * credentials — see `scripts/test/unit/sns-signature.test.ts`, which is the
 * only reason anybody will find out if this stops working.
 */

export interface SnsEnvelope {
  Type: string;
  MessageId?: string;
  TopicArn?: string;
  Subject?: string;
  Message?: string;
  Timestamp?: string;
  SignatureVersion?: string;
  Signature?: string;
  SigningCertURL?: string;
  SigningCertUrl?: string;
  SubscribeURL?: string;
  Token?: string;
}

/**
 * The fields AWS signs, in the order it signs them.
 *
 * Not "all the fields". SNS builds the string to sign from a fixed list that
 * depends on the message type, taking each present field as `name\nvalue\n`.
 * A field that is absent is skipped entirely — including the newline — which is
 * why this is a list walked in order rather than a template.
 */
const SIGNED_FIELDS: Record<string, string[]> = {
  Notification: ['Message', 'MessageId', 'Subject', 'Timestamp', 'TopicArn', 'Type'],
  SubscriptionConfirmation: [
    'Message',
    'MessageId',
    'SubscribeURL',
    'Timestamp',
    'Token',
    'TopicArn',
    'Type',
  ],
  UnsubscribeConfirmation: [
    'Message',
    'MessageId',
    'SubscribeURL',
    'Timestamp',
    'Token',
    'TopicArn',
    'Type',
  ],
};

export function canonicalString(envelope: SnsEnvelope): string | null {
  const fields = SIGNED_FIELDS[envelope.Type];
  if (!fields) return null;

  let canonical = '';
  for (const field of fields) {
    const value = (envelope as unknown as Record<string, unknown>)[field];
    // Absent fields are omitted entirely — `Subject` is optional on a
    // Notification, and emitting an empty one shifts every following byte.
    if (typeof value !== 'string') continue;
    canonical += `${field}\n${value}\n`;
  }
  return canonical;
}

/**
 * Is this a URL AWS would actually have served the certificate from?
 *
 * ── Why a regex on the host and not a `startsWith` ─────────────────────────
 * Because `https://sns.us-east-1.amazonaws.com.evil.example/cert.pem` starts
 * with the right thing, and `https://evil.example/?x=sns.amazonaws.com`
 * contains it. The host is parsed and matched whole, the scheme must be HTTPS,
 * and the path must end in `.pem` — that last one is not security, it is a
 * cheap way to refuse an obviously wrong configuration before making a request.
 *
 * This function is the difference between verifying a signature and performing
 * the appearance of verifying one.
 */
export function isAwsCertificateUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:') return false;
  if (!/^sns\.[a-z0-9-]+\.amazonaws\.com$/.test(parsed.hostname)) return false;
  if (!parsed.pathname.endsWith('.pem')) return false;

  return true;
}

/**
 * The same question for the URL this endpoint is about to CONFIRM a
 * subscription by fetching.
 *
 * Confirming a subscription means making a GET from the server, to a URL that
 * arrived in the request body. That is a server-side request forgery primitive
 * unless the host is pinned, and it is one that runs inside the deployment's
 * own network. Same shape of check, different host pattern — the subscribe URL
 * lives on the regional SNS endpoint too.
 */
export function isAwsSubscribeUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  return (
    parsed.protocol === 'https:' && /^sns\.[a-z0-9-]+\.amazonaws\.com$/.test(parsed.hostname)
  );
}

/**
 * Verify the envelope against a certificate already fetched.
 *
 * The fetch is the caller's job so this stays pure and testable: a network call
 * inside a verifier is a verifier nobody writes a test for.
 *
 * SignatureVersion 1 is SHA1withRSA and 2 is SHA256withRSA. Version 1 is still
 * what most topics send; it is accepted because refusing it would refuse every
 * real notification, and the signature is not the weak link — the certificate
 * URL check above is.
 */
export function verifySnsSignature(envelope: SnsEnvelope, certificatePem: string): boolean {
  const canonical = canonicalString(envelope);
  if (!canonical || !envelope.Signature) return false;

  const algorithm = envelope.SignatureVersion === '2' ? 'RSA-SHA256' : 'RSA-SHA1';

  try {
    const verifier = createVerify(algorithm);
    verifier.update(canonical, 'utf8');
    verifier.end();
    return verifier.verify(certificatePem, envelope.Signature, 'base64');
  } catch {
    // A malformed certificate or signature is a failed verification, not an
    // exception for the route to decide what to do about.
    return false;
  }
}

/** `SigningCertURL` on most messages, `SigningCertUrl` on some. Both are AWS's. */
export function certificateUrlOf(envelope: SnsEnvelope): string | null {
  return envelope.SigningCertURL ?? envelope.SigningCertUrl ?? null;
}
