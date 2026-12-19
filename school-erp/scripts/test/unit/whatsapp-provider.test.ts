/**
 * The WhatsApp adapter refuses: WhatsApp was withdrawn on 2026-12-18.
 *
 * `send.ts` refuses first, but the inbound chat and the platform support desk
 * used to call this adapter directly, so it carries its own refusal. What this
 * pins is that the refusal happens before anything reaches the network.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { sendWhatsapp, isSendableWhatsappProvider, whatsappMediaKind } from '@/lib/messaging/whatsapp';

test('nothing is sent: the adapter refuses before calling the provider', async () => {
  let called = false;
  globalThis.fetch = (async () => {
    called = true;
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  const result = await sendWhatsapp({
    provider: 'springedge',
    phoneNumberId: '1',
    accessToken: 'k',
    to: '9876543210',
    body: 'Sports day moved',
  });

  assert.equal(result.ok, false);
  assert.match(result.error ?? '', /no longer offered/);
  assert.equal(called, false);
});

test('the pure helpers still answer', () => {
  assert.ok(isSendableWhatsappProvider('meta'));
  assert.ok(!isSendableWhatsappProvider('gupshup'));
  assert.equal(whatsappMediaKind('image/jpeg', 1000), 'image');
  assert.equal(whatsappMediaKind('application/pdf', 1000), 'document');
});
