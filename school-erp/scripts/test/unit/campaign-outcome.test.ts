/**
 * Who a campaign reached.
 *
 * A message its recipient had already opened in the app was listed as "0 of 1,
 * 1 failed", because only email and phone notifications were counted.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  countReach,
  reachNote,
  sendCounts,
  sentSummary,
  type CampaignReach,
} from '../../../src/features/communication/campaign-outcome.ts';

const login = (profileId: string | null) => ({ profileId });
const none = new Set<{ profileId: string | null }>();

const reach = (over: Partial<CampaignReach> = {}): CampaignReach => ({
  recipients: 1,
  queued: 0,
  failed: 0,
  inApp: 0,
  missed: 0,
  switchedOff: [],
  ...over,
});

test('a copy in the app is a delivery when nothing else could be sent', () => {
  const counted = countReach({
    recipients: [login('a')],
    told: new Set(['a']),
    emailed: none,
    pushed: none,
  });
  assert.deepEqual(counted, { inApp: 1, missed: 0 });
  assert.deepEqual(sendCounts(reach(counted)), {
    delivered_count: 1,
    unreachable_count: 0,
    failed_count: 0,
  });
});

test('somebody with no login and no email was not reached', () => {
  const counted = countReach({
    recipients: [login('a'), login(null), login(null)],
    told: new Set(['a']),
    emailed: none,
    pushed: none,
  });
  assert.deepEqual(counted, { inApp: 1, missed: 2 });
});

test('an emailed person is left to the queue, not counted twice', () => {
  const emailed = login('a');
  const counted = countReach({
    recipients: [emailed, login('b')],
    told: new Set(['a', 'b']),
    emailed: new Set([emailed]),
    pushed: none,
  });
  assert.deepEqual(counted, { inApp: 1, missed: 0 });
});

test('two recipients who share one login are one copy in the app', () => {
  const counted = countReach({
    recipients: [login('a'), login('a')],
    told: new Set(['a']),
    emailed: none,
    pushed: none,
  });
  assert.deepEqual(counted, { inApp: 1, missed: 0 });
});

test('when the copies could not be written, nobody is said to have one', () => {
  const counted = countReach({
    recipients: [login('a')],
    told: new Set(),
    emailed: none,
    pushed: none,
  });
  assert.deepEqual(counted, { inApp: 0, missed: 1 });
});

test('the note names why each channel was not used', () => {
  const said = (why: 'off' | 'no-provider' | 'no-identity') =>
    reachNote(reach({ inApp: 1, switchedOff: [{ channel: 'email', why }] })) ?? '';

  assert.match(said('off'), /^Delivered in the app only\. .*switched off/);
  assert.match(said('no-provider'), /not set up for this school/);
  assert.match(said('no-identity'), /no email address to send from/);
  assert.doesNotMatch(said('no-provider'), /switched off|usable address/);
});

test('a send that went everywhere leaves no note', () => {
  assert.equal(reachNote(reach({ queued: 3, recipients: 3 })), null);
});

test('a send that reached nobody says so', () => {
  assert.match(reachNote(reach({ missed: 1 })) ?? '', /^Nobody could be reached\./);
});

test('the sender is told where it went', () => {
  assert.equal(sentSummary({ outgoing: 4 }, 5), 'On their way to 4 of 5.');
  assert.match(sentSummary({ outgoing: 0, inApp: 1 }, 5), /^Delivered in the app to 1 person\./);
  assert.match(sentSummary({ outgoing: 0, inApp: 2 }), /^Delivered in the app to 2 people\./);
  assert.match(sentSummary({ outgoing: 0 }, 5), /nobody could be reached/);
});
