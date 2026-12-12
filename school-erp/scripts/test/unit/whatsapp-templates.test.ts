/**
 * WhatsApp templates on the shared Spring Edge account, read back for the
 * console. Spring Edge's API only lists them; they are written in its portal.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

const { listWhatsappTemplates } = await import('@/lib/messaging/springedge-whatsapp-templates');
const { whatsappFailureHelp, whatsappErrorCode } = await import('@/lib/messaging/whatsapp-errors');

test('the list reads status, reason and parts, and follows only Spring Edge pages', async () => {
  const calls: string[] = [];
  globalThis.fetch = (async (url: string) => {
    calls.push(url);
    return new Response(JSON.stringify({
      data: [
        { name: 'fee_reminder', language: 'en', status: 'APPROVED', category: 'UTILITY', rejected_reason: 'NONE',
          components: [{ type: 'BODY', text: 'Dear {{1}}' }, { type: 'FOOTER', text: 'School' }] },
        { name: 'promo', language: 'en', status: 'REJECTED', category: 'MARKETING', rejected_reason: 'PROMOTIONAL',
          components: [{ type: 'BODY', text: 'Admissions open' }] },
      ],
      paging: { next: 'https://evil.example/steal' },
    }), { status: 200 });
  }) as typeof fetch;
  const result = await listWhatsappTemplates('w', 'k');
  assert.ok(result.ok);
  const [approved, rejected] = (result as { data: any[] }).data;
  assert.equal(approved.rejectedReason, null);
  assert.equal(approved.footer, 'School');
  assert.equal(rejected.rejectedReason, 'PROMOTIONAL');
  assert.equal(calls.length, 1, 'a next page elsewhere is not followed');
});

test('refusal codes become advice; unknown ones do not', () => {
  assert.equal(whatsappErrorCode('400: (#131047) Re-engagement message'), '131047');
  assert.equal(whatsappErrorCode('Not delivered: WhatsApp reported it failed (code 131026: x).'), '131026');
  assert.match(whatsappFailureHelp('400: (#131047) Re-engagement message') ?? '', /24 hours/);
  assert.equal(whatsappFailureHelp('400: (#999999) something'), null);
  assert.equal(whatsappFailureHelp(null), null);
});
