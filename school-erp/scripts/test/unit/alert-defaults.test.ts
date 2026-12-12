/**
 * What an alert does at a school that never set it up.
 *
 * The line that matters: only the app's own channels, and only when the firing
 * names its people — a default must never become a school-wide broadcast.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { defaultAlertRule } from '@/features/communication/alert-defaults';
import { ALERT_EVENTS } from '@/features/communication/alert-catalogue';

const CHILD = ['11111111-1111-1111-1111-111111111111'];

const paid = {
  module: 'fees' as const,
  audience: 'parents' as const,
  channels: ['sms' as const, 'email' as const, 'push' as const, 'whatsapp' as const],
  status: 'live' as const,
};

test('a firing about named children gets push only, to the catalogue audience', () => {
  const rule = defaultAlertRule(paid, { studentIds: CHILD });
  assert.ok(rule);
  assert.deepEqual(rule.channels, ['push']);
  assert.equal(rule.audience, 'parents');
  assert.deepEqual(rule.class_ids, []);
});

test('nobody named stays off: no default broadcast', () => {
  assert.equal(defaultAlertRule(paid, {}), null);
  assert.equal(defaultAlertRule(paid, { studentIds: [] }), null);
  assert.equal(defaultAlertRule(paid, { staffIds: [], applicantIds: [] }), null);
});

test('never a paid channel', () => {
  for (const event of ALERT_EVENTS) {
    const rule = defaultAlertRule(event, { studentIds: CHILD, staffIds: CHILD, applicantIds: CHILD });
    if (!rule) continue;
    for (const channel of rule.channels) {
      assert.ok(channel === 'push' || channel === 'notice', `${event.key} defaulted to ${channel}`);
    }
  }
});

test('portal alerts and planned alerts are never defaulted', () => {
  assert.equal(defaultAlertRule({ ...paid, module: 'portal' }, { studentIds: CHILD }), null);
  assert.equal(defaultAlertRule({ ...paid, status: 'planned' }, { studentIds: CHILD }), null);
});

test('an alert with no app channel stays off', () => {
  assert.equal(
    defaultAlertRule({ ...paid, channels: ['sms', 'email'] }, { studentIds: CHILD }),
    null,
  );
});
