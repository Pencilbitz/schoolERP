/**
 * Academic years run back to back: each starts the day after the one before
 * it ends. `placeSession` is the whole rule, shared by the dialog and the
 * server action, so it is pinned down here rather than through either.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  nextSessionDraft,
  placeSession,
  shiftDay,
  type SessionSpan,
} from '@/features/academics/session-continuity';

const Y25: SessionSpan = { id: 'y25', name: '2025-2026', start_date: '2025-04-01', end_date: '2026-03-31' };
const Y26: SessionSpan = { id: 'y26', name: '2026-2027', start_date: '2026-04-01', end_date: '2027-03-31' };
const Y27: SessionSpan = { id: 'y27', name: '2027-2028', start_date: '2027-04-01', end_date: '2028-03-31' };
const UNDATED: SessionSpan = { id: 'u', name: 'Old', start_date: null, end_date: null };

test('shiftDay crosses month, year and leap-day boundaries', () => {
  assert.equal(shiftDay('2026-03-31', 1), '2026-04-01');
  assert.equal(shiftDay('2026-12-31', 1), '2027-01-01');
  assert.equal(shiftDay('2028-03-01', -1), '2028-02-29');
});

test('the first dated year may start on any day', () => {
  const result = placeSession({ start_date: '2025-06-10', end_date: '2026-05-31' }, [UNDATED]);
  assert.deepEqual(result, { errors: {}, carried: [] });
});

test('a new year that starts the day after the last one ends is accepted', () => {
  const result = placeSession({ start_date: '2026-04-01', end_date: '2027-03-31' }, [Y25]);
  assert.deepEqual(result, { errors: {}, carried: [] });
});

test('a new year that leaves a gap is refused, naming the date it must start', () => {
  const result = placeSession({ start_date: '2026-06-01', end_date: '2027-03-31' }, [Y25]);
  assert.match(result.errors.start_date ?? '', /01 Apr 2026.*2025-2026/);
  assert.equal(result.errors.end_date, undefined);
});

test('a new year that overlaps the last one is refused as an overlap', () => {
  const result = placeSession({ start_date: '2026-03-01', end_date: '2027-02-28' }, [Y25]);
  assert.match(result.errors.start_date ?? '', /Overlaps 2025-2026/);
});

test('a new year needs its dates once another year has them', () => {
  const result = placeSession({ start_date: null, end_date: null }, [Y25]);
  assert.match(result.errors.start_date ?? '', /01 Apr 2026/);
  assert.ok(result.errors.end_date);
});

test('a year added before the earliest must end the day before it starts', () => {
  const ok = placeSession({ start_date: '2024-04-01', end_date: '2025-03-31' }, [Y25, Y26]);
  assert.deepEqual(ok.errors, {});

  const gap = placeSession({ start_date: '2024-04-01', end_date: '2025-02-28' }, [Y25, Y26]);
  assert.match(gap.errors.end_date ?? '', /31 Mar 2025.*2025-2026/);
});

test('renaming a year never trips over a gap left before the rule existed', () => {
  const late: SessionSpan = { ...Y26, start_date: '2026-06-01' };
  const result = placeSession({ start_date: late.start_date, end_date: late.end_date }, [Y25, late], late);
  assert.deepEqual(result, { errors: {}, carried: [] });
});

test('moving a shared start carries the previous year’s end with it', () => {
  const result = placeSession({ start_date: '2026-06-01', end_date: '2027-03-31' }, [Y25, Y26, Y27], Y26);
  assert.deepEqual(result.errors, {});
  assert.deepEqual(result.carried, [
    { id: 'y25', name: '2025-2026', field: 'end_date', from: '2026-03-31', to: '2026-05-31' },
  ]);
});

test('moving a shared start earlier carries the previous year back too', () => {
  const result = placeSession({ start_date: '2026-03-01', end_date: '2027-03-31' }, [Y25, Y26], Y26);
  assert.deepEqual(result.errors, {});
  assert.deepEqual(result.carried, [
    { id: 'y25', name: '2025-2026', field: 'end_date', from: '2026-03-31', to: '2026-02-28' },
  ]);
});

test('moving a shared end carries the next year’s start with it', () => {
  const result = placeSession({ start_date: '2026-04-01', end_date: '2027-05-31' }, [Y25, Y26, Y27], Y26);
  assert.deepEqual(result.errors, {});
  assert.deepEqual(result.carried, [
    { id: 'y27', name: '2027-2028', field: 'start_date', from: '2027-04-01', to: '2027-06-01' },
  ]);
});

test('a carried neighbour may not be squeezed to nothing', () => {
  const result = placeSession({ start_date: '2025-03-01', end_date: '2027-03-31' }, [Y25, Y26], Y26);
  assert.match(result.errors.start_date ?? '', /2025-2026 starts 01 Apr 2025/);
  assert.deepEqual(result.carried, []);
});

test('moving the last year’s end freely is allowed: nothing follows it', () => {
  const result = placeSession({ start_date: '2026-04-01', end_date: '2027-05-31' }, [Y25, Y26], Y26);
  assert.deepEqual(result, { errors: {}, carried: [] });
});

test('editing a date next to an old gap must close the gap', () => {
  const late: SessionSpan = { ...Y26, start_date: '2026-06-01' };
  const result = placeSession({ start_date: '2026-05-01', end_date: late.end_date }, [Y25, late], late);
  assert.match(result.errors.start_date ?? '', /01 Apr 2026/);
});

test('the draft follows the latest year, in its own naming style', () => {
  assert.deepEqual(nextSessionDraft([Y25, UNDATED]), {
    name: '2026-2027',
    start_date: '2026-04-01',
    end_date: '2027-03-31',
    follows: '2025-2026',
  });
  const short = { ...Y25, name: '2025-26' };
  assert.equal(nextSessionDraft([short])?.name, '2026-27');
  const century = { ...Y25, name: '2099-00' };
  assert.equal(nextSessionDraft([century])?.name, '2100-01');
});

test('the draft runs a calendar year across a leap day', () => {
  const draft = nextSessionDraft([{ id: 'x', name: 'Year', start_date: '2027-03-01', end_date: '2028-02-29' }]);
  assert.equal(draft?.start_date, '2028-03-01');
  assert.equal(draft?.end_date, '2029-02-28');
  assert.equal(draft?.name, '2028-2029');
});

test('no draft without a dated year, and no name that is already taken', () => {
  assert.equal(nextSessionDraft([UNDATED]), null);
  const draft = nextSessionDraft([Y25, { ...UNDATED, name: '2026-2027' }]);
  assert.equal(draft?.name, '');
  assert.equal(draft?.start_date, '2026-04-01');
});
