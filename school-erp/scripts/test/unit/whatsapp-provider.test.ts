/**
 * The WhatsApp adapter speaks to Meta and to Spring Edge.
 *
 * Spring Edge's WhatsApp API is Meta's format at another address with another
 * key. The ways that goes wrong are all in the envelope — the wrong host, the
 * token in the wrong header, a retry that sends twice — so that is what this
 * pins. Nothing here reaches the network: `fetch` is replaced per test.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { sendWhatsapp, isSendableWhatsappProvider, whatsappMediaKind } from '@/lib/messaging/whatsapp';
import { resetSendSlots } from '@/lib/messaging/rate-limit';

type Seen = { url: string; headers: Record<string, string>; body: Record<string, unknown> };

function stubFetch(status: number, response: unknown): Seen[] {
  const seen: Seen[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    seen.push({
      url,
      headers: init.headers as Record<string, string>,
      body: JSON.parse(String(init.body)),
    });
    return new Response(JSON.stringify(response), { status });
  }) as typeof fetch;
  return seen;
}

const OK = { messaging_product: 'whatsapp', messages: [{ id: 'wamid.ABC', message_status: 'accepted' }] };

test('Spring Edge: its own address, the key in `apikey`, and the idempotency key', async () => {
  resetSendSlots();
  const seen = stubFetch(200, OK);
  const result = await sendWhatsapp({
    provider: 'springedge',
    phoneNumberId: '1542958915559996',
    accessToken: 'se-key',
    to: '9876543210',
    body: 'Sports day moved',
    templateName: 'school_notice',
    idempotencyKey: 'outbox-42',
  });
  assert.deepEqual(result, { ok: true, ref: 'wamid.ABC', error: null });
  assert.equal(seen[0].url, 'https://web.springedge.com/api/whatsapp/v1/1542958915559996/messages');
  assert.equal(seen[0].headers.apikey, 'se-key');
  assert.equal(seen[0].headers['idempotency-key'], 'outbox-42');
  assert.equal(seen[0].headers.authorization, undefined);
  assert.equal(seen[0].body.to, '919876543210');
  assert.equal(seen[0].body.type, 'template');
});

test('Meta is unchanged: graph.facebook.com, bearer token, no idempotency key', async () => {
  resetSendSlots();
  const seen = stubFetch(200, OK);
  await sendWhatsapp({
    phoneNumberId: '123',
    accessToken: 'meta-token',
    to: '919876543210',
    body: 'hi',
    idempotencyKey: 'outbox-1',
  });
  assert.match(seen[0].url, /^https:\/\/graph\.facebook\.com\/v[\d.]+\/123\/messages$/);
  assert.equal(seen[0].headers.authorization, 'Bearer meta-token');
  assert.equal(seen[0].headers.apikey, undefined);
  assert.equal(seen[0].headers['idempotency-key'], undefined);
});

test("Spring Edge refusals carry Meta's code through, for the drain's fallback rules", async () => {
  resetSendSlots();
  stubFetch(400, {
    error: { message: '(#131047) Re-engagement message', type: 'OAuthException', code: 131047 },
  });
  const result = await sendWhatsapp({
    provider: 'springedge',
    phoneNumberId: '1',
    accessToken: 'k',
    to: '919876543210',
    body: 'x',
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, '131047');
  assert.match(result.error ?? '', /^400: \(#131047\)/);
});

test('only Meta and Spring Edge are sendable', () => {
  assert.ok(isSendableWhatsappProvider('meta'));
  assert.ok(isSendableWhatsappProvider('springedge'));
  assert.ok(!isSendableWhatsappProvider('gupshup'));
});

test('a file goes as its kind, by link, with the caption and a document\'s name (0680)', async () => {
  resetSendSlots();
  const seen = stubFetch(200, OK);
  await sendWhatsapp({
    provider: 'springedge',
    phoneNumberId: '1',
    accessToken: 'k',
    to: '9876543210',
    body: 'Your fee receipt',
    media: { kind: 'document', link: 'https://files.example/receipt.pdf', filename: 'Receipt.pdf' },
  });
  assert.equal(seen[0].body.type, 'document');
  assert.deepEqual(seen[0].body.document, {
    link: 'https://files.example/receipt.pdf',
    caption: 'Your fee receipt',
    filename: 'Receipt.pdf',
  });

  await sendWhatsapp({ provider: 'springedge', phoneNumberId: '1', accessToken: 'k', to: '9876543210', body: 'ignored', media: { kind: 'audio', link: 'https://files.example/a.ogg' } });
  assert.deepEqual(seen[1].body.audio, { link: 'https://files.example/a.ogg' }, 'audio takes no caption');

  assert.equal(whatsappMediaKind('image/jpeg', 1000), 'image');
  assert.equal(whatsappMediaKind('image/jpeg', 6 * 1024 * 1024), 'document', 'too big to show as a photo');
  assert.equal(whatsappMediaKind('image/heic', 1000), 'document');
  assert.equal(whatsappMediaKind('audio/ogg; codecs=opus', 1000), 'audio');
  assert.equal(whatsappMediaKind('video/mp4', 1000), 'video');
  assert.equal(whatsappMediaKind('application/pdf', 1000), 'document');
});
