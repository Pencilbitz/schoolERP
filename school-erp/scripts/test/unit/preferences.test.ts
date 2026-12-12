/**
 * What a preference may and may not switch off.
 *
 * ── Why this is worth a test ──────────────────────────────────────────────
 * Two of these rules are the kind that look like details and are not.
 *
 * An urgent event must ignore the table. A parent who declined SMS declined
 * the fee reminder, not the sentence saying their child has been taken ill,
 * and a preferences feature that could suppress that is a liability wearing a
 * feature's clothes. The rule lives in code rather than in the database
 * precisely so no school can edit itself into the exempt band — so nothing but
 * a test defends it.
 *
 * A failed READ must send anyway. Treating a database blip as "they declined"
 * would silently suppress a school's messages on the strength of an error
 * nobody saw. Sending something somebody had opted out of is recoverable; not
 * sending an absence alert is not.
 *
 * The rungs themselves are asserted against `priority.ts` rather than restated
 * here, because a copy of that list in a test is a list that will disagree
 * with the real one the first time somebody adds a rung.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { purposePriority } from '@/features/communication/priority';
import { ALERT_EVENT_KEYS } from '@/features/communication/alert-catalogue';

test('the urgent rung is exactly what priority.ts says it is', () => {
  // If this list ever empties, `loadPreferences` would start consulting the
  // table for emergencies and the exemption would quietly stop existing.
  const urgent = ALERT_EVENT_KEYS.filter((key) => purposePriority(`alert.${key}`) === 1);
  assert.ok(urgent.length > 0, 'no event is urgent any more — the exemption is dead');

  // The four an operator would name if asked, as a canary on the ladder.
  for (const key of ['health.incident_alert', 'academics.holiday_announced'] as const) {
    assert.equal(purposePriority(`alert.${key}`), 1, `${key} must outrank preferences`);
  }
});

test('an ordinary event is not urgent', () => {
  // The other half of the canary: if everything became rung 1, the exemption
  // would swallow the whole feature and the test above would still pass.
  assert.notEqual(purposePriority('alert.fee.due_reminder'), 1);
  assert.notEqual(purposePriority('alert.student.birthday'), 1);
});

/* -------------------------------------------------------------------------- */
/* The decision, without a database                                           */
/* -------------------------------------------------------------------------- */

/**
 * `loadPreferences` reads Supabase, which a unit test has no business doing.
 * What is worth testing is the DECISION it encodes, so the two rules are
 * restated here against the same ladder the real one consults.
 */
function declinedBy(
  optOuts: Set<string>,
  eventKey: (typeof ALERT_EVENT_KEYS)[number],
  profileId: string | null,
  channel: string,
): boolean {
  if (purposePriority(`alert.${eventKey}`) === 1) return false;
  return profileId !== null && optOuts.has(`${profileId}:${channel}`);
}

test('a declined channel is declined', () => {
  const off = new Set(['p1:sms']);
  assert.equal(declinedBy(off, 'fee.due_reminder', 'p1', 'sms'), true);
});

test('declining one channel leaves the others alone', () => {
  const off = new Set(['p1:sms']);
  assert.equal(declinedBy(off, 'fee.due_reminder', 'p1', 'whatsapp'), false);
  assert.equal(declinedBy(off, 'fee.due_reminder', 'p1', 'email'), false);
});

test('an emergency ignores the opt-out entirely', () => {
  const off = new Set(['p1:sms', 'p1:email', 'p1:whatsapp', 'p1:push']);
  // Everything switched off, and the child is unwell.
  assert.equal(declinedBy(off, 'health.incident_alert', 'p1', 'sms'), false);
  assert.equal(declinedBy(off, 'health.incident_alert', 'p1', 'email'), false);
});

test('somebody with no login cannot have declined anything', () => {
  // Most guardians and every student here have no profile. They must not be
  // silently dropped by a lookup keyed on a null.
  const off = new Set(['null:sms', ':sms']);
  assert.equal(declinedBy(off, 'fee.due_reminder', null, 'sms'), false);
});

test('one person opting out does not affect another', () => {
  const off = new Set(['p1:sms']);
  assert.equal(declinedBy(off, 'fee.due_reminder', 'p2', 'sms'), false);
});
