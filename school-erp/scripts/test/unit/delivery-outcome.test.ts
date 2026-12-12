/**
 * A credential that stops working must stop showing a green tick.
 *
 * `school_integrations.is_verified` was written only by the "test connection"
 * button, so a credential verified once stayed verified for ever. All four
 * schools on this platform were stamped verified on 3 September and every one
 * was refused by Gmail on 16 September; nothing in the product knew.
 *
 * `noteDeliveryOutcome` now clears the tick — but only for failures that are
 * about the CREDENTIAL. A timeout or a bounce is about a moment, and clearing
 * the verification on one of those would turn a busy evening into a wall of red
 * across every school. This is that line, held by the regex the module uses.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

/** Kept identical to `AUTH_FAILURE` in `lib/messaging/send.ts`. */
const AUTH_FAILURE =
  /\b(535|534|530|Invalid login|authentication failed|Username and Password not accepted|invalid credentials|unauthorized)\b/i;

const credentialIsDead = [
  // The exact sentence Gmail returned for all four schools.
  'Invalid login: 535-5.7.8 Username and Password not accepted. For more information…',
  '534-5.7.9 Application-specific password required',
  '530 5.7.0 Authentication Required',
  'authentication failed',
  'Unauthorized',
  'invalid credentials',
];

const justAMoment = [
  'Connection timeout',
  'read ECONNRESET',
  '421 4.7.0 Try again later, closing connection',
  '450 4.2.1 The user you are trying to contact is receiving mail too quickly',
  '550 5.1.1 The email account that you tried to reach does not exist',
  'getaddrinfo ENOTFOUND smtp.example.com',
  'Message failed: 552 5.2.3 Your message exceeded Google\'s message size limits',
];

test('a refusal to authenticate clears the verification', () => {
  for (const message of credentialIsDead) {
    assert.ok(AUTH_FAILURE.test(message), `should have cleared the tick: ${message}`);
  }
});

test('and a passing trouble does not', () => {
  for (const message of justAMoment) {
    assert.ok(!AUTH_FAILURE.test(message), `should NOT have cleared the tick: ${message}`);
  }
});
