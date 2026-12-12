/**
 * What becomes of a WhatsApp message sent through Spring Edge
 * (`springedge-whatsapp.ts`): the signed webhook, the status lookup, the
 * mapping of Meta's words, parents' replies, and the sweep bound to WhatsApp.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

process.env.AUTH_VAULT_SECRET = 'unit-test-secret-one';

const {
  verifyWhatsappSignature,
  readWhatsappWebhook,
  whatsappOutcome,
  whatsappTime,
  statusFromLookup,
  springEdgeWhatsappStatus,
} = await import('@/lib/messaging/springedge-whatsapp');
const { pollSpringEdgeDelivery } = await import('@/lib/messaging/springedge-poll');

const sign = (body: string, secret: string) =>
  `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

test('the signature must match one of the secrets, exactly', () => {
  const body = '{"object":"whatsapp_business_account"}';
  assert.ok(verifyWhatsappSignature(body, sign(body, 's2'), ['s1', 's2']));
  assert.ok(!verifyWhatsappSignature(body, sign(body, 's3'), ['s1', 's2']));
  assert.ok(!verifyWhatsappSignature(body + ' ', sign(body, 's1'), ['s1']), 'a changed body');
  assert.ok(!verifyWhatsappSignature(body, null, ['s1']));
  assert.ok(!verifyWhatsappSignature(body, sign(body, ''), ['']), 'an empty secret never matches');
  assert.ok(!verifyWhatsappSignature(body, 'sha256=short', ['s1']));
});

test("Meta's words map to the log's three outcomes", () => {
  assert.deepEqual(whatsappOutcome('delivered'), { kind: 'delivered' });
  assert.deepEqual(whatsappOutcome('read'), { kind: 'delivered' }, 'read implies delivered');
  assert.deepEqual(whatsappOutcome('sent'), { kind: 'pending' });
  assert.deepEqual(whatsappOutcome('accepted'), { kind: 'pending' });
  assert.deepEqual(whatsappOutcome(null), { kind: 'pending' });
  const failed = whatsappOutcome('failed', 'code 131026: Message undeliverable');
  assert.equal(failed.kind, 'failed');
  assert.match((failed as { detail: string }).detail, /131026: Message undeliverable/);
});

test('timestamps are unix seconds, and never in the future', () => {
  const now = new Date('2026-12-09T10:00:00Z');
  assert.equal(whatsappTime('1765005302', now), '2025-12-06T07:15:02.000Z');
  assert.equal(whatsappTime(String(now.getTime() / 1000 + 3600), now), null);
  assert.equal(whatsappTime('nope', now), null);
});

const webhook = {
  object: 'whatsapp_business_account',
  entry: [{
    id: 'WABA',
    changes: [{
      field: 'messages',
      value: {
        messaging_product: 'whatsapp',
        metadata: { display_phone_number: '918122077277', phone_number_id: '1542958915559996' },
        contacts: [{ profile: { name: 'Asha' }, wa_id: '919876543210' }],
        messages: [
          { from: '919876543210', id: 'wamid.IN1', timestamp: '1765005400', type: 'text',
            text: { body: 'Thank you, noted' }, context: { id: 'wamid.OUT1' } },
          { from: '919876543210', id: 'wamid.IN2', timestamp: '1765005401', type: 'image',
            image: { id: 'media-9', caption: 'Fee receipt' } },
          { from: '919876543210', id: 'wamid.IN3', timestamp: '1765005402', type: 'interactive',
            interactive: { type: 'button_reply', button_reply: { id: 'y', title: 'Yes, attending' } } },
        ],
        statuses: [
          { id: 'wamid.OUT1', status: 'read', timestamp: '1765005302', recipient_id: '919876543210' },
          { id: 'wamid.OUT2', status: 'failed', timestamp: '1765005303', recipient_id: '919876543211',
            errors: [{ code: 131026, title: 'Message undeliverable' }] },
        ],
      },
    }],
  }],
};

test('a webhook yields its number, its statuses and the parents’ messages', () => {
  const read = readWhatsappWebhook(webhook);
  assert.deepEqual(read.phoneNumberIds, ['1542958915559996']);
  assert.deepEqual(read.statuses.map((s) => [s.id, s.status, s.reason]), [
    ['wamid.OUT1', 'read', null],
    ['wamid.OUT2', 'failed', 'code 131026: Message undeliverable'],
  ]);
  assert.deepEqual(
    read.messages.map((m) => [m.id, m.type, m.body, m.mediaId, m.inReplyTo, m.contactName]),
    [
      ['wamid.IN1', 'text', 'Thank you, noted', null, 'wamid.OUT1', 'Asha'],
      ['wamid.IN2', 'image', 'Fee receipt', 'media-9', null, 'Asha'],
      ['wamid.IN3', 'interactive', 'Yes, attending', null, null, 'Asha'],
    ],
  );
  assert.deepEqual(readWhatsappWebhook({ nonsense: true }), { phoneNumberIds: [], statuses: [], messages: [] });
});

test('the lookup accepts the plausible shapes and refuses the rest', async () => {
  const now = new Date('2026-12-09T10:00:00Z');
  assert.equal(statusFromLookup({ status: 'delivered', timestamp: '1765005302' }, now)?.status, 'delivered');
  assert.equal(statusFromLookup({ statuses: [{ status: 'read' }] }, now)?.status, 'read');
  assert.equal(statusFromLookup({ data: { message_status: 'accepted' } }, now)?.status, 'accepted');
  assert.equal(
    statusFromLookup({ status: 'failed', errors: [{ code: 131047, message: 'Re-engagement message' }] }, now)?.reason,
    'code 131047: Re-engagement message',
  );
  assert.equal(statusFromLookup({ id: 'x' }, now), null);

  let seen: { url: string; headers: Record<string, string> } | null = null;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    seen = { url, headers: init.headers as Record<string, string> };
    return new Response('{"id":"wamid.A","status":"delivered"}', { status: 200 });
  }) as typeof fetch;
  const ok = await springEdgeWhatsappStatus('key-1', 'wamid.A', now);
  assert.equal(ok.status, 'delivered');
  assert.equal(seen!.url, 'https://web.springedge.com/api/whatsapp/v1/messages/wamid.A');
  assert.equal(seen!.headers.apikey, 'key-1');

  globalThis.fetch = (async () =>
    new Response('{"error":{"message":"Invalid key","code":401}}', { status: 401 })) as typeof fetch;
  const refused = await springEdgeWhatsappStatus('bad', 'wamid.A', now);
  assert.equal(refused.status, null);
  assert.equal(refused.error, 'Invalid key');
});

test('the WhatsApp sweep reads and writes WhatsApp rows only, in Meta’s words', async () => {
  const reads: unknown[][][] = [];
  const writes: { patch: Record<string, unknown>; filters: unknown[][] }[] = [];
  const rows = [
    { id: 'a', school_id: 's1', provider_ref: 'wamid.A' },
    { id: 'b', school_id: 's1', provider_ref: 'wamid.B' },
  ];
  const admin = {
    from() {
      const call = { update: null as Record<string, unknown> | null, filters: [] as unknown[][] };
      const builder: Record<string, unknown> = {};
      for (const name of ['select', 'order']) builder[name] = () => builder;
      for (const name of ['eq', 'is', 'not', 'gte', 'lte']) {
        builder[name] = (...args: unknown[]) => (call.filters.push([name, ...args]), builder);
      }
      builder.limit = () => builder;
      builder.update = (patch: Record<string, unknown>) => ((call.update = patch), builder);
      builder.then = (resolve: (value: unknown) => void) => {
        if (call.update) {
          writes.push({ patch: call.update, filters: call.filters });
          resolve({ error: null });
        } else {
          reads.push(call.filters);
          resolve({ data: rows, error: null });
        }
      };
      return builder;
    },
  };
  const answers: Record<string, { status: string; reason?: string }> = {
    'wamid.A': { status: 'read' },
    'wamid.B': { status: 'failed', reason: 'code 131026: Message undeliverable' },
  };
  const result = await pollSpringEdgeDelivery(admin as never, {
    channel: 'whatsapp',
    now: new Date('2026-12-09T10:03:00Z'),
    apiKeyFor: async () => 'key-1',
    statusOf: async (_key, id) => ({ ...answers[id], updatedAt: null, error: null }),
  });
  assert.deepEqual(result, { checked: 2, delivered: 1, failed: 1, pending: 0, unchecked: 0 });
  const isWhatsapp = (filters: unknown[][]) =>
    filters.some((f) => JSON.stringify(f) === JSON.stringify(['eq', 'channel', 'whatsapp']));
  assert.ok(reads.every(isWhatsapp));
  assert.ok(writes.every((w) => isWhatsapp(w.filters)));
  assert.match(String(writes.find((w) => w.patch.status === 'failed')?.patch.error), /131026/);
  assert.ok(writes.some((w) => 'read_at' in w.patch), 'a read message gets its blue tick');
});

test('a file keeps WhatsApp\'s description of it, without the caption (0680)', () => {
  const read = readWhatsappWebhook({
    entry: [{ changes: [{ value: {
      metadata: { phone_number_id: '1' },
      messages: [{ id: 'wamid.F', from: '919800000000', type: 'document', timestamp: '1765270000',
        document: { id: 'm-1', mime_type: 'application/pdf', filename: 'TC.pdf', caption: 'My TC', sha256: 'x' } }],
    } }] }],
  });
  const [message] = read.messages;
  assert.equal(message.body, 'My TC');
  assert.equal(message.mediaId, 'm-1');
  assert.deepEqual(message.media, { id: 'm-1', mime_type: 'application/pdf', filename: 'TC.pdf', sha256: 'x' });
});
