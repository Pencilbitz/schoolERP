/**
 * The gate that stops a drain flooding a gateway.
 *
 * Session E gave the drain up to forty-eight simultaneous sends and nothing
 * asked whether the gateway would take them at that speed. A gateway's answer
 * to "too fast" is a refusal, which the outbox reads as a failed message and
 * retries — so the first thing an overloaded gateway produces is more traffic.
 *
 * The properties below are the ones that are easy to get subtly wrong and
 * impossible to notice in production until a gateway starts refusing: an idle
 * provider must not bank credit, concurrent callers must not be handed the same
 * slot, and one provider's queue must not delay another's.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ratePerSecond,
  takeSendSlot,
  resetSendSlots,
} from '@/lib/messaging/rate-limit';

/* -------------------------------------------------------------------------- */
/* The settings                                                               */
/* -------------------------------------------------------------------------- */

test('an unknown provider is slow rather than unlimited', () => {
  // The failure this guards: a new adapter added without a rate entry sending
  // flat out at forty-eight in flight.
  assert.equal(ratePerSecond('some-gateway-nobody-configured'), 5);
});

test('the known providers carry their documented assumptions', () => {
  // 80% of the 300 a minute (5/sec) Spring Edge documents per API key.
  assert.equal(ratePerSecond('springedge'), 4);
  assert.equal(ratePerSecond('kaleyra'), 10);
  // 80% of the ~14/sec a new SES account allows, because SES measures its own
  // window and not ours.
  assert.equal(ratePerSecond('ses_api'), 11);
  assert.equal(ratePerSecond('meta'), 20);
});

test('an environment variable overrides the default', () => {
  process.env.MESSAGING_RATE_SPRINGEDGE = '25';
  assert.equal(ratePerSecond('springedge'), 25);
  delete process.env.MESSAGING_RATE_SPRINGEDGE;
  assert.equal(ratePerSecond('springedge'), 4);
});

test('a provider name becomes the variable name it documents', () => {
  // `ses_api` -> MESSAGING_RATE_SES_API. Getting this mapping wrong would mean
  // a setting that is read by nothing and a limit nobody notices is unchanged.
  process.env.MESSAGING_RATE_SES_API = '40';
  assert.equal(ratePerSecond('ses_api'), 40);
  delete process.env.MESSAGING_RATE_SES_API;
});

test('a nonsense setting is ignored, not obeyed', () => {
  // `=0` would otherwise stop the platform sending and present as an outage.
  for (const bad of ['0', '-5', 'fast', '']) {
    process.env.MESSAGING_RATE_KALEYRA = bad;
    assert.equal(ratePerSecond('kaleyra'), 10, `"${bad}" should not take effect`);
  }
  delete process.env.MESSAGING_RATE_KALEYRA;
});

/* -------------------------------------------------------------------------- */
/* The spacing                                                                */
/* -------------------------------------------------------------------------- */

test('messages are spaced, not released in a burst', async () => {
  resetSendSlots();
  process.env.MESSAGING_RATE_TESTGW = '50'; // 20ms apart

  const started = Date.now();
  // Fired together, exactly as the drain's pool fires them.
  await Promise.all(
    Array.from({ length: 6 }, () => takeSendSlot('testgw')),
  );
  const elapsed = Date.now() - started;

  // Six slots at 20ms: the first is immediate, so five gaps = 100ms.
  assert.ok(elapsed >= 90, `six sends took ${elapsed}ms, expected ~100ms of spacing`);

  delete process.env.MESSAGING_RATE_TESTGW;
  resetSendSlots();
});

test('an idle provider does not bank credit', async () => {
  resetSendSlots();
  process.env.MESSAGING_RATE_IDLEGW = '50';

  // One send, then a pause far longer than the gap. A limiter holding a
  // timestamp in the past would compute a negative wait for every message that
  // followed and let the whole queue go at once — the exact burst a drain
  // waking to a full queue would produce.
  await takeSendSlot('idlegw');
  await new Promise((r) => setTimeout(r, 120));

  const started = Date.now();
  await Promise.all(Array.from({ length: 4 }, () => takeSendSlot('idlegw')));
  const elapsed = Date.now() - started;

  assert.ok(elapsed >= 50, `four sends after an idle spell took ${elapsed}ms, expected ~60ms`);

  delete process.env.MESSAGING_RATE_IDLEGW;
  resetSendSlots();
});

test('two callers are never given the same slot', async () => {
  resetSendSlots();
  process.env.MESSAGING_RATE_RACEGW = '100'; // 10ms apart

  const at: number[] = [];
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      await takeSendSlot('racegw');
      at.push(Date.now());
    }),
  );

  at.sort((a, b) => a - b);
  // Every pair strictly separated. A bucket that woke all waiters to race for
  // one token would produce several identical timestamps here.
  for (let i = 1; i < at.length; i += 1) {
    assert.ok(
      at[i] - at[i - 1] >= 5,
      `slots ${i - 1} and ${i} were ${at[i] - at[i - 1]}ms apart — they collided`,
    );
  }

  delete process.env.MESSAGING_RATE_RACEGW;
  resetSendSlots();
});

test('one provider does not wait behind another', async () => {
  resetSendSlots();
  process.env.MESSAGING_RATE_SLOWGW = '2'; // 500ms apart
  process.env.MESSAGING_RATE_FASTGW = '100';

  // Fill the slow provider's queue first, then ask the fast one. Sharing a
  // single schedule across providers would make the email queue wait behind the
  // SMS one, which is the per-school starvation rule applied to gateways.
  void takeSendSlot('slowgw');
  void takeSendSlot('slowgw');
  void takeSendSlot('slowgw');

  const started = Date.now();
  await takeSendSlot('fastgw');
  const elapsed = Date.now() - started;

  assert.ok(elapsed < 100, `the fast provider waited ${elapsed}ms behind the slow one`);

  delete process.env.MESSAGING_RATE_SLOWGW;
  delete process.env.MESSAGING_RATE_FASTGW;
  resetSendSlots();
});
