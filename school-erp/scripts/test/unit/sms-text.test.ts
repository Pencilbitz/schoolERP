/**
 * What an SMS says once it leaves: `₹` spelt `Rs.` (`sms-text.ts`), and a
 * time on the school's clock whatever zone the server runs in
 * (`schoolClockTime`).
 *
 * Both were found in the messages themselves. A fee reminder carrying `₹` went
 * out as Unicode and cost two or three credits instead of one; a visitor who
 * arrived at 10:30 was announced at 05:00, because Vercel runs UTC.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { smsText } from '../../../src/lib/messaging/sms-text.ts';
import { smsCredits } from '../../../src/lib/messaging/preview.ts';
import { schoolClockTime } from '../../../src/lib/school-time.ts';

test('the rupee sign is spelt Rs. with one space before the amount', () => {
  assert.equal(smsText('Dear Parent, ₹12,500.00 is due.'), 'Dear Parent, Rs. 12,500.00 is due.');
  assert.equal(smsText('a fine of ₹ 50.00'), 'a fine of Rs. 50.00');
  assert.equal(smsText('₹1 and ₹2'), 'Rs. 1 and Rs. 2');
  assert.equal(smsText('No amount here.'), 'No amount here.');
});

test('a fee reminder fits one credit once the rupee sign is gone', () => {
  const sent =
    'Dear Parent, ₹12,500.00 is due for Arun Kumar as on 2026-12-10. Please pay at the school office. Ignore if already paid.';
  assert.equal(smsCredits(sent), 2);
  assert.equal(smsCredits(smsText(sent)), 1);
});

test('a time is read on the school clock, not the server clock', () => {
  // 05:00 UTC is 10:30 in India.
  assert.match(schoolClockTime('2026-12-04T05:00:00Z'), /^10:30\s?am$/i);
  assert.match(schoolClockTime(new Date('2026-12-04T09:42:00Z')), /^03:12\s?pm$/i);
});
