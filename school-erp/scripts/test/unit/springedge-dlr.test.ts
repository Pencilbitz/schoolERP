/**
 * Spring Edge delivery reports: the label that proves a report is ours, and
 * what each documented status means for `message_log`.
 *
 * The label is the whole security boundary of a public GET endpoint, so the
 * tests that matter most are the refusals: a tampered signature, a label of the
 * right shape that this server never minted, and one signed under a different
 * secret must all be turned away.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.AUTH_VAULT_SECRET = 'unit-test-secret-one';

const { deliveryOutcome, deliveryReportFields, operatorReason, verifyDeliveryLabel } = await import(
  '@/lib/messaging/springedge-dlr'
);

test('a send carries one signed label per number and the callback address', () => {
  const fields = deliveryReportFields(3);
  assert.ok(fields);
  const labels = fields.label.split(',');
  assert.equal(labels.length, 3);
  assert.equal(new Set(labels).size, 3, 'every label is fresh');
  for (const label of labels) {
    assert.match(label, /^[0-9a-f]{16}-[0-9a-f]{32}$/, 'letters, digits and - only');
    assert.equal(verifyDeliveryLabel(label), true);
  }
  assert.match(fields.callbackurl, /^https:\/\/.+\/api\/messaging\/springedge-dlr$/);
});

test('a label this server did not sign is refused', () => {
  const [label] = deliveryReportFields(1)!.label.split(',');
  const [nonce, signature] = label.split('-');

  const flipped = signature.slice(0, -1) + (signature.endsWith('0') ? '1' : '0');
  assert.equal(verifyDeliveryLabel(`${nonce}-${flipped}`), false, 'tampered signature');
  assert.equal(verifyDeliveryLabel(`${'0'.repeat(16)}-${signature}`), false, 'another nonce');
  assert.equal(verifyDeliveryLabel(`${'a'.repeat(16)}-${'b'.repeat(32)}`), false, 'right shape');
  assert.equal(verifyDeliveryLabel('ORDER-55'), false, 'the docs example');
  assert.equal(verifyDeliveryLabel(''), false);
  assert.equal(verifyDeliveryLabel(null), false);
});

test('a label signed under another secret is refused', () => {
  const [label] = deliveryReportFields(1)!.label.split(',');
  process.env.AUTH_VAULT_SECRET = 'unit-test-secret-two';
  try {
    assert.equal(verifyDeliveryLabel(label), false);
  } finally {
    process.env.AUTH_VAULT_SECRET = 'unit-test-secret-one';
  }
});

test('SPRINGEDGE_DLR=off sends without the fields', () => {
  process.env.SPRINGEDGE_DLR = 'off';
  try {
    assert.equal(deliveryReportFields(1), null);
  } finally {
    delete process.env.SPRINGEDGE_DLR;
  }
  assert.ok(deliveryReportFields(1));
});

test('statuses: only a definite non-delivery is a failure', () => {
  assert.deepEqual(deliveryOutcome('DELIVRD'), { kind: 'delivered' });
  assert.deepEqual(deliveryOutcome('AWAITED-DLR'), { kind: 'pending' });
  // The report was lost, not necessarily the message.
  assert.deepEqual(deliveryOutcome('EXPIRED-DLR'), { kind: 'pending' });
  assert.deepEqual(deliveryOutcome('SOMETHING-NEW'), { kind: 'pending' });
  assert.deepEqual(deliveryOutcome(''), { kind: 'pending' });

  for (const code of ['FAILED', 'UNDELIV', 'EXPIRED', 'REJECTD', 'DNDNUMB', 'INVLD-NUM']) {
    const outcome = deliveryOutcome(code);
    assert.equal(outcome.kind, 'failed', code);
    assert.ok(outcome.kind === 'failed' && outcome.detail.includes(code));
  }
  assert.equal(deliveryOutcome(' failed ').kind, 'failed', 'case and spaces');
});

/*
 * 0633 — the reasons a school actually meets, said in words it can act on.
 * Each of these fell through to a bare "Not delivered" with no hint before.
 */
test('Spring Edge refusals and reports get a specific explanation', async () => {
  const { classifyFailure } = await import('@/features/communication/failure');

  const cases: [string, string][] = [
    ['Insufficent Funds', 'no credit left'],
    ['Invalid Template Match', 'not an approved SMS template'],
    ['Invalid Mobile Numbers', 'mobile number is not valid'],
    ['Invalid Sender ID', 'sender ID is not registered'],
    ['403 from https://web.springedge.com/api/web/send: Invalid API Key ', 'refused the account key'],
    [deliveryOutcomeDetail('FAILED'), 'not delivered by the operator'],
    [deliveryOutcomeDetail('UNDELIV'), 'not delivered by the operator'],
    [deliveryOutcomeDetail('REJECTD'), 'Rejected by the mobile operator'],
    [deliveryOutcomeDetail('DNDNUMB'), 'Do Not Disturb'],
    [deliveryOutcomeDetail('EXPIRED'), 'could not be reached'],
    [deliveryOutcomeDetail('INVLD-NUM'), 'mobile number is not valid'],
  ];

  for (const [error, expected] of cases) {
    const failure = classifyFailure('failed', error);
    assert.ok(failure, error);
    assert.ok(failure.label.includes(expected), `${error} → ${failure.label}`);
    assert.ok(failure.hint.length > 0, `${error} has no hint`);
  }

  // A sent message has nothing to explain.
  assert.equal(classifyFailure('sent', 'Invalid Template Match'), null);
});

test('an operator reason on the report is kept, and stripped of markup', () => {
  const params = new URLSearchParams({ status: 'FAILED', errorcode: '006<script>', desc: 'Absent subscriber' });
  const reason = operatorReason(params);
  assert.equal(reason, 'errorcode=006script, desc=Absent subscriber');
  const outcome = deliveryOutcome('FAILED', reason);
  assert.ok(outcome.kind === 'failed' && outcome.detail.includes('Operator said: errorcode=006script'));
  assert.equal(operatorReason(new URLSearchParams({ status: 'FAILED' })), null);
});

function deliveryOutcomeDetail(code: string): string {
  const outcome = deliveryOutcome(code);
  assert.equal(outcome.kind, 'failed');
  return outcome.kind === 'failed' ? outcome.detail : '';
}
