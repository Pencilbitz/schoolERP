/**
 * Who hears that approved leave was cancelled (0645), and when it is news.
 *
 * The rule is shared by the web actions and `/api/mobile/alerts`, so it is
 * held here once: everybody who planned around the leave is told, the person
 * who pressed Cancel is not, and a withdrawn PENDING request tells nobody.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  staffToTellOfCancelledLeave,
  wasApprovedBeforeCancel,
} from '@/features/leave/cancel-alert';

test('the applicant cancels: approvers and the reporting head hear, once each', () => {
  const ids = staffToTellOfCancelledLeave({
    applicant: 'teacher',
    watcher: 'head',
    approvers: ['head', 'hr', null],
    actor: 'teacher',
  });
  assert.deepEqual(ids.sort(), ['head', 'hr']);
});

test('HR cancels for somebody: the applicant hears, HR does not', () => {
  const ids = staffToTellOfCancelledLeave({
    applicant: 'teacher',
    watcher: 'head',
    approvers: ['head', 'hr'],
    actor: 'hr',
  });
  assert.deepEqual(ids.sort(), ['head', 'teacher']);
});

test("a family cancels a child's leave: the class teacher and the decider hear", () => {
  assert.deepEqual(
    staffToTellOfCancelledLeave({ watcher: 'class-teacher', approvers: ['class-teacher'] }),
    ['class-teacher'],
  );
  assert.deepEqual(
    staffToTellOfCancelledLeave({ watcher: 'class-teacher', approvers: ['office'] }).sort(),
    ['class-teacher', 'office'],
  );
});

test('nobody left to tell is an empty list, not a list of blanks', () => {
  assert.deepEqual(
    staffToTellOfCancelledLeave({ applicant: 'me', approvers: [null, undefined], actor: 'me' }),
    [],
  );
});

test('only a cancelled row with a final decision was approved', () => {
  assert.equal(wasApprovedBeforeCancel({ status: 'cancelled', decided_at: '2026-12-07T05:00:00Z' }), true);
  assert.equal(wasApprovedBeforeCancel({ status: 'cancelled', decided_at: null }), false);
  assert.equal(wasApprovedBeforeCancel({ status: 'approved', decided_at: '2026-12-07T05:00:00Z' }), false);
});
