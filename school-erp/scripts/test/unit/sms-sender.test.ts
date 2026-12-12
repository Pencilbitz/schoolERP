/**
 * Which header a school's SMS goes out as, and whether the common templates
 * fit it (0638).
 *
 * The order has to be the send path's (`smsSenderId` in `lib/messaging/send.ts`):
 * if the composer offered the common templates to a school the send path then
 * sent under a different header, every one of those messages would be refused.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

const { resolveSmsSender } = await import('@/lib/messaging/sms-sender-rules');

const base = { companyHeader: 'EDORBQ', ownHeader: null, ownAccountHeader: null, ownAccount: false };

test('a school with no header of its own sends on the company header', () => {
  const plan = resolveSmsSender(base);
  assert.equal(plan.header, 'EDORBQ');
  assert.equal(plan.onCompanyHeader, true);
});

test('a school with its own header sends on it, and the common templates do not fit', () => {
  const plan = resolveSmsSender({ ...base, ownHeader: ' ABCSCH ' });
  assert.equal(plan.header, 'ABCSCH');
  assert.equal(plan.onCompanyHeader, false);
});

test('typing the company header into the profile is still the company header', () => {
  const plan = resolveSmsSender({ ...base, ownHeader: 'edorbq' });
  assert.equal(plan.onCompanyHeader, true);
});

test('a blank own header is no header', () => {
  const plan = resolveSmsSender({ ...base, ownHeader: '   ' });
  assert.equal(plan.ownHeader, null);
  assert.equal(plan.header, 'EDORBQ');
});

test('no company header set: nothing to send on, nothing common', () => {
  const plan = resolveSmsSender({ ...base, companyHeader: null });
  assert.equal(plan.header, null);
  assert.equal(plan.onCompanyHeader, false);
});

test('a school with its own gateway account never uses the company header', () => {
  const plan = resolveSmsSender({ ...base, ownAccount: true, ownAccountHeader: 'OWNACC' });
  assert.equal(plan.header, 'OWNACC');
  assert.equal(plan.onCompanyHeader, false);

  const stated = resolveSmsSender({ ...base, ownAccount: true, ownAccountHeader: 'OWNACC', ownHeader: 'ABCSCH' });
  assert.equal(stated.header, 'ABCSCH');
});
