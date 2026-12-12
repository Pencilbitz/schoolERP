/**
 * The rules that decide what a school is billed.
 *
 * `routePhoneChannels` collapses the phone channels an alert ticks into the one
 * message to send. Get it wrong in one direction and a school pays for two
 * messages where it asked for one; get it wrong in the other and a parent with
 * no WhatsApp account is never told their child was absent. Neither failure
 * announces itself — both look like the system working — so the rules are
 * pinned here rather than left to be noticed on an invoice.
 *
 * Pure by construction: `routing-policy.ts` reads nothing. That is why it is a
 * separate module from `routing.ts`, which holds the two queries.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  NO_POLICY,
  isUnreachableRefusal,
  routePhoneChannels,
  type RoutingPolicy,
} from '@/features/communication/routing-policy';

const ON: RoutingPolicy = {
  enabled: true,
  preferred: 'whatsapp',
  fallback: 'sms',
  urgentUpTo: 1,
  urgent: 'sms',
};

const BOTH = ['sms', 'whatsapp'] as const;

/* -------------------------------------------------------------------------- */
/* The policy is off until a school turns it on                               */
/* -------------------------------------------------------------------------- */

test('with no policy, nothing is collapsed', () => {
  // Null means "queue what the rule ticked, as before". Five hundred schools
  // are in this state on the day this ships and none of them may change
  // behaviour without somebody opening a screen.
  assert.equal(routePhoneChannels(NO_POLICY, BOTH, 5), null);
  assert.equal(routePhoneChannels(NO_POLICY, ['sms'], 3), null);
});

test('an email-only alert is not this module’s business', () => {
  assert.equal(routePhoneChannels(ON, ['email', 'notice'], 5), null);
});

/* -------------------------------------------------------------------------- */
/* The saving                                                                 */
/* -------------------------------------------------------------------------- */

test('both ticked collapses to the preferred channel, with the other as fallback', () => {
  const decision = routePhoneChannels(ON, BOTH, 5);
  assert.equal(decision?.channel, 'whatsapp');
  assert.equal(decision?.fallback, 'sms');
});

test('a fallback is only offered when the school actually ticked it', () => {
  // WhatsApp alone: there is nowhere to fall back TO, and inventing one would
  // send on a channel the school did not choose for this alert.
  const decision = routePhoneChannels(ON, ['whatsapp'], 5);
  assert.equal(decision?.channel, 'whatsapp');
  assert.equal(decision?.fallback, null);
});

test('SMS alone stays SMS even when the school prefers WhatsApp', () => {
  const decision = routePhoneChannels(ON, ['sms'], 5);
  assert.equal(decision?.channel, 'sms');
  assert.equal(decision?.fallback, null);
});

/* -------------------------------------------------------------------------- */
/* Urgency beats the saving                                                   */
/* -------------------------------------------------------------------------- */

test('a rung-1 message ignores the policy entirely', () => {
  // An OTP, a health incident, the school closing. SMS lands on a phone with no
  // app, no data and nothing in a template approval queue.
  const decision = routePhoneChannels(ON, BOTH, 1);
  assert.equal(decision?.channel, 'sms');
  assert.equal(decision?.fallback, null);
});

test('rung 3 is not urgent under the default threshold', () => {
  assert.equal(routePhoneChannels(ON, BOTH, 3)?.channel, 'whatsapp');
});

test('a school may raise the threshold so today’s messages go by SMS too', () => {
  const cautious: RoutingPolicy = { ...ON, urgentUpTo: 3 };
  assert.equal(routePhoneChannels(cautious, BOTH, 3)?.channel, 'sms');
  assert.equal(routePhoneChannels(cautious, BOTH, 5)?.channel, 'whatsapp');
});

test('an urgent channel the alert did not tick falls back to what it did', () => {
  // The policy says urgent goes by SMS; this alert offers only WhatsApp. It is
  // sent, on WhatsApp — refusing would drop an urgent message to save money.
  assert.equal(routePhoneChannels(ON, ['whatsapp'], 1)?.channel, 'whatsapp');
});

/* -------------------------------------------------------------------------- */
/* What the gateways have already told us                                     */
/* -------------------------------------------------------------------------- */

test('a number known to have no WhatsApp goes straight to SMS', () => {
  const decision = routePhoneChannels(ON, BOTH, 5, new Set(['whatsapp']));
  assert.equal(decision?.channel, 'sms');
  // No fallback: it IS the fallback, and offering WhatsApp underneath would
  // send the message back to the channel that has already refused it.
  assert.equal(decision?.fallback, null);
});

test('unreachable on everything still sends rather than giving up', () => {
  // A number can gain WhatsApp and a SIM can be replaced. The cost of trying is
  // one message that may bounce; the cost of refusing is a parent who is never
  // told anything again.
  const decision = routePhoneChannels(ON, BOTH, 5, new Set(['whatsapp', 'sms']));
  assert.ok(decision);
  assert.equal(decision?.fallback, null);
  assert.match(decision!.because, /trying anyway/);
});

/* -------------------------------------------------------------------------- */
/* Reading a refusal                                                          */
/* -------------------------------------------------------------------------- */

test('Meta’s undeliverable codes mean the recipient, not the moment', () => {
  assert.equal(isUnreachableRefusal('whatsapp', '131026', 'Message undeliverable'), true);
  assert.equal(isUnreachableRefusal('whatsapp', '131049', null), true);
});

test('a busy gateway is not an unreachable parent', () => {
  // These must be retried, not fallen back on: the parent is on WhatsApp and a
  // fallback would cost an SMS that did not need to be sent.
  assert.equal(isUnreachableRefusal('whatsapp', '131047', 'Re-engagement message'), false);
  assert.equal(isUnreachableRefusal('whatsapp', '133016', 'Rate limit hit'), false);
  assert.equal(isUnreachableRefusal('whatsapp', null, 'Could not reach WhatsApp — timeout'), false);
});

test('the English match is a second line, not the first', () => {
  // Meta's edge sometimes answers without reaching its own error serialiser.
  assert.equal(
    isUnreachableRefusal('whatsapp', null, '400: Recipient is not a WhatsApp user'),
    true,
  );
});

test('no other channel is ever read as unreachable', () => {
  // SMS has no such concept: a refused number is a failure to retry, and
  // treating it as unreachable would silently stop retrying real failures.
  assert.equal(isUnreachableRefusal('sms', '131026', 'Message undeliverable'), false);
  assert.equal(isUnreachableRefusal('email', null, 'not a whatsapp user'), false);
});
