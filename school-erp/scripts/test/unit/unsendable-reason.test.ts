/**
 * The sentence a school reads when its campaign reached nobody.
 *
 * This existed as one hardcoded string -- "SMS and email are both switched off
 * for this school" -- printed for three different problems, only one of which
 * is a switch. A school whose tenant had been created that morning, and which
 * had never registered a provider at all, was sent to a toggle that was already
 * in the right position. The acceptance run found it on both test tenants.
 *
 * What is asserted here is not the wording but the DIAGNOSIS: that each of the
 * three causes produces a sentence naming that cause and not another one.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { unsendableReason, type ChannelReadiness, type MessageChannelKey } from '../../../src/lib/messaging/unsendable.ts';

const state = (
  sms: ChannelReadiness,
  email: ChannelReadiness,
  whatsapp: ChannelReadiness = 'on',
): Record<MessageChannelKey, ChannelReadiness> => ({ sms, email, whatsapp });

test('a brand-new tenant is told nothing is set up, not that something is off', () => {
  const said = unsendableReason(state('no-provider', 'no-provider'));
  assert.match(said, /No SMS and email provider is set up/);
  assert.doesNotMatch(said, /switched off/i,
    'This is the defect: a school with no provider was told its channels were switched off.');
});

test('a school that really did switch both off is told so, and where to turn them on', () => {
  const said = unsendableReason(state('off', 'off'));
  assert.match(said, /switched off/i);
  assert.match(said, /Settings → Integrations/);
});

test('the shared account with no school identity names the identity, not the switch', () => {
  const said = unsendableReason(state('no-identity', 'no-identity'));
  assert.match(said, /shared account/i);
  assert.match(said, /sender ID and reply address/i);
  assert.doesNotMatch(said, /switched off/i);
});

test('two channels beaten two different ways are reported separately', () => {
  const said = unsendableReason(state('off', 'no-provider'));
  assert.match(said, /SMS is switched off/);
  assert.match(said, /Email has no provider set up/);
  assert.match(said, / and /,
    'Both causes must appear; naming one and dropping the other is what the old sentence did.');
});

test('one live channel means only the beaten one is named', () => {
  const said = unsendableReason(state('on', 'no-identity'));
  assert.match(said, /Email/);
  assert.doesNotMatch(said, /SMS and email/i,
    'A school whose SMS works should not read that SMS is unavailable.');
  assert.doesNotMatch(said, /^Nothing could be sent\.$/);
});

test('WhatsApp does not stop a campaign that goes by SMS and email', () => {
  /*
   * WhatsApp is not a campaign channel -- `sendCommunication` refuses a
   * hand-written WhatsApp row outright -- so its readiness must not colour the
   * sentence for a campaign that never intended to use it.
   */
  assert.equal(unsendableReason(state('on', 'on', 'no-provider')), 'Nothing could be sent.');
});

test('every cause produces a sentence that says what to do', () => {
  const causes: ChannelReadiness[] = ['off', 'no-provider', 'no-identity'];
  for (const cause of causes) {
    const said = unsendableReason(state(cause, cause));
    assert.ok(said.length > 40, `${cause} produced a sentence too short to act on: "${said}"`);
    assert.match(said, /^Nothing could be sent\. /,
      `${cause} must keep the leading statement the toast is built around.`);
    /* Naming the problem is not enough; the school has to know where to go. */
    assert.match(said, /Settings → Integrations|school profile|school's SMS sender ID/i,
      `${cause} names the problem but not the place to fix it: "${said}"`);
  }
});

test('SMS keeps its capitals in the middle of a sentence', () => {
  /*
   * Building the mid-sentence list by lower-casing the display names turned
   * SMS into "sms", on the first screen a new school ever sees fail.
   */
  for (const cause of ['off', 'no-provider', 'no-identity'] as const) {
    const said = unsendableReason(state(cause, cause));
    assert.doesNotMatch(said, /\bsms\b/, `"${said}" spells SMS in lower case.`);
  }
  assert.doesNotMatch(unsendableReason(state('on', 'on', 'off'), ['sms', 'email', 'whatsapp']), /\bwhatsapp\b/);
});
