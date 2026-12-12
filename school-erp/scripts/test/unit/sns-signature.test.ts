/**
 * The endpoint that can silence a school, and the checks that stop it.
 *
 * `/api/messaging/ses-events` is unauthenticated by necessity — AWS holds no
 * session and no shared secret — and everything behind it writes to a
 * suppression list that permanently stops this platform emailing an address.
 * Forge one bounce for a head teacher and that school quietly loses the ability
 * to reach them, with nothing anywhere looking broken.
 *
 * So the signature check is the whole security boundary, and the part of it
 * that actually matters is not the RSA maths — it is that the certificate came
 * from AWS. The certificate URL is a field in the ATTACKER'S OWN JSON. Verify a
 * signature against a certificate they also supplied and you have performed the
 * appearance of verification.
 *
 * These tests are mostly about that URL.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSign, generateKeyPairSync } from 'node:crypto';

import {
  canonicalString,
  certificateUrlOf,
  isAwsCertificateUrl,
  isAwsSubscribeUrl,
  verifySnsSignature,
} from '@/lib/messaging/sns';

/* -------------------------------------------------------------------------- */
/* The certificate URL — the check that carries the weight                    */
/* -------------------------------------------------------------------------- */

test('a real AWS certificate URL is accepted', () => {
  for (const url of [
    'https://sns.us-east-1.amazonaws.com/SimpleNotificationService-abc123.pem',
    'https://sns.ap-south-1.amazonaws.com/SimpleNotificationService-0000.pem',
  ]) {
    assert.equal(isAwsCertificateUrl(url), true, url);
  }
});

test('the host is matched whole, so lookalikes are refused', () => {
  const forgeries = [
    // Starts with the right thing. `startsWith` would have passed this.
    'https://sns.us-east-1.amazonaws.com.evil.example/cert.pem',
    // Contains the right thing.
    'https://evil.example/cert.pem?x=sns.us-east-1.amazonaws.com',
    // A subdomain of the attacker's host.
    'https://sns.us-east-1.amazonaws.com.attacker.co.uk/cert.pem',
    // Right host, wrong scheme — a downgrade to a URL anybody on the path
    // could answer.
    'http://sns.us-east-1.amazonaws.com/cert.pem',
    // Another AWS service entirely, which anybody can upload an object to.
    'https://s3.amazonaws.com/my-bucket/cert.pem',
    // The bare apex.
    'https://amazonaws.com/cert.pem',
    'not a url at all',
    '',
  ];

  for (const url of forgeries) {
    assert.equal(isAwsCertificateUrl(url), false, `should have refused: ${url}`);
  }
});

test('the subscribe URL is pinned too — confirming one is a server-side fetch', () => {
  assert.equal(
    isAwsSubscribeUrl('https://sns.ap-south-1.amazonaws.com/?Action=ConfirmSubscription'),
    true,
  );
  // The SSRF that a subscription confirmation would otherwise be: a GET made
  // from inside the deployment to a host the caller chose.
  assert.equal(isAwsSubscribeUrl('http://169.254.169.254/latest/meta-data/'), false);
  assert.equal(isAwsSubscribeUrl('https://evil.example/?Action=ConfirmSubscription'), false);
  assert.equal(isAwsSubscribeUrl('https://sns.amazonaws.com.evil.example/'), false);
});

test('both spellings of the certificate field are read', () => {
  assert.equal(
    certificateUrlOf({ Type: 'Notification', SigningCertURL: 'a' }),
    'a',
  );
  assert.equal(
    certificateUrlOf({ Type: 'Notification', SigningCertUrl: 'b' }),
    'b',
  );
  assert.equal(certificateUrlOf({ Type: 'Notification' }), null);
});

/* -------------------------------------------------------------------------- */
/* The canonical string                                                       */
/* -------------------------------------------------------------------------- */

test('fields are signed in AWS order, and an absent one is omitted entirely', () => {
  const withSubject = canonicalString({
    Type: 'Notification',
    Message: 'm',
    MessageId: 'i',
    Subject: 's',
    Timestamp: 't',
    TopicArn: 'a',
  });

  assert.equal(
    withSubject,
    'Message\nm\nMessageId\ni\nSubject\ns\nTimestamp\nt\nTopicArn\na\nType\nNotification\n',
  );

  // Subject is optional. Emitting an empty one would shift every byte after it
  // and fail every real notification that has no subject.
  const without = canonicalString({
    Type: 'Notification',
    Message: 'm',
    MessageId: 'i',
    Timestamp: 't',
    TopicArn: 'a',
  });

  assert.equal(without, 'Message\nm\nMessageId\ni\nTimestamp\nt\nTopicArn\na\nType\nNotification\n');
  assert.equal(without?.includes('Subject'), false);
});

test('an unknown message type has no canonical form and cannot be verified', () => {
  assert.equal(canonicalString({ Type: 'SomethingNew' }), null);
  assert.equal(verifySnsSignature({ Type: 'SomethingNew', Signature: 'x' }, 'cert'), false);
});

/* -------------------------------------------------------------------------- */
/* The signature itself                                                       */
/* -------------------------------------------------------------------------- */

/** A throwaway CA-less certificate, so the RSA path runs for real. */
function selfSigned(): { pem: string; sign: (data: string, alg: string) => string } {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

  // `crypto.verify` accepts a bare public key as well as a certificate, which
  // is enough to exercise the signature path end to end without shipping a
  // fixture certificate that expires.
  const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

  return {
    pem,
    sign: (data: string, algorithm: string) => {
      const signer = createSign(algorithm);
      signer.update(data, 'utf8');
      signer.end();
      return signer.sign(privateKey, 'base64');
    },
  };
}

test('a correctly signed notification verifies', () => {
  const key = selfSigned();
  const envelope = {
    Type: 'Notification',
    Message: '{"notificationType":"Bounce"}',
    MessageId: 'abc',
    Timestamp: '2026-09-17T00:00:00.000Z',
    TopicArn: 'arn:aws:sns:ap-south-1:1:mail',
    SignatureVersion: '1',
    Signature: '',
  };

  envelope.Signature = key.sign(canonicalString(envelope)!, 'RSA-SHA1');
  assert.equal(verifySnsSignature(envelope, key.pem), true);
});

test('SignatureVersion 2 is SHA-256, and the versions are not interchangeable', () => {
  const key = selfSigned();
  const envelope = {
    Type: 'Notification',
    Message: 'm',
    MessageId: 'abc',
    Timestamp: 't',
    TopicArn: 'arn',
    SignatureVersion: '2',
    Signature: '',
  };

  envelope.Signature = key.sign(canonicalString(envelope)!, 'RSA-SHA256');
  assert.equal(verifySnsSignature(envelope, key.pem), true);

  // The same bytes signed with SHA-1 must not pass as version 2.
  assert.equal(
    verifySnsSignature(
      { ...envelope, Signature: key.sign(canonicalString(envelope)!, 'RSA-SHA1') },
      key.pem,
    ),
    false,
  );
});

test('one changed byte of the message invalidates the signature', () => {
  const key = selfSigned();
  const envelope = {
    Type: 'Notification',
    Message: '{"notificationType":"Bounce","bouncedRecipients":["a@b.com"]}',
    MessageId: 'abc',
    Timestamp: 't',
    TopicArn: 'arn',
    SignatureVersion: '1',
    Signature: '',
  };
  envelope.Signature = key.sign(canonicalString(envelope)!, 'RSA-SHA1');

  // This is the attack the signature exists to stop: a real notification
  // replayed with a different victim's address in it.
  const tampered = {
    ...envelope,
    Message: '{"notificationType":"Bounce","bouncedRecipients":["principal@school.edu"]}',
  };

  assert.equal(verifySnsSignature(tampered, key.pem), false);
});

test("a signature from somebody else's key does not verify", () => {
  const real = selfSigned();
  const attacker = selfSigned();

  const envelope = {
    Type: 'Notification',
    Message: 'm',
    MessageId: 'abc',
    Timestamp: 't',
    TopicArn: 'arn',
    SignatureVersion: '1',
    Signature: '',
  };
  envelope.Signature = attacker.sign(canonicalString(envelope)!, 'RSA-SHA1');

  assert.equal(verifySnsSignature(envelope, real.pem), false);
});

test('a missing signature is a failure, not an exception', () => {
  const key = selfSigned();
  assert.equal(
    verifySnsSignature({ Type: 'Notification', Message: 'm', MessageId: 'i' }, key.pem),
    false,
  );
  assert.equal(verifySnsSignature({ Type: 'Notification', Signature: 'rubbish' }, 'not a cert'), false);
});
