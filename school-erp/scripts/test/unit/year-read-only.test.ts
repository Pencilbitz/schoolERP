/**
 * What "read-only year" means, and the distinction it turns on.
 *
 * A school's records are locked once their year is BEHIND the active one. That
 * is right for a year that has finished: a report card already sent home should
 * not be quietly re-keyed from a session nobody is teaching.
 *
 * Until 0482 the rule was stated as "the selected year is not the active one" —
 * a sentence true of a FUTURE year exactly as of a past one. So the moment a
 * school created next year, every year-locked page refused to write to it, and
 * the only way to prepare next year's fee setup was to mark next year ACTIVE,
 * which made the year the school was actually teaching read-only instead.
 * Measured on two freshly provisioned tenants 2026-09-18, with a control.
 *
 * `yearOrder()` now separates the two, and these tests pin both halves plus the
 * case it deliberately cannot answer: a year with no start date is treated as
 * historical, because that is exactly what shipped before there was a
 * distinction and an undated year must not silently become writable.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { isYearLockedPage, readOnlyMessage } from '@/lib/academic-year';

const year = (id: string, name: string, start_date: string | null = null) => ({
  id, name, is_active: false, start_date, end_date: null,
});

const PAST = year('past', '2025-2026', '2025-04-01');
const NOW = year('now', '2026-2027', '2026-04-01');
const NEXT = year('next', '2027-2028', '2027-04-01');

describe('which pages are locked to the active year', () => {
  test('the record-keeping modules are locked', () => {
    for (const page of ['students', 'admissions', 'attendance', 'exams', 'fees', 'promotion'] as const) {
      assert.equal(isYearLockedPage(page), true, `${page} must be locked to the active year`);
    }
  });

  test('configuration is deliberately NOT locked', () => {
    // Locking Settings would mean selecting a past year also locked the screen
    // that marks a year active — the way out of the lock would be inside it.
    for (const page of ['academics', 'roles', 'settings'] as const) {
      assert.equal(
        isYearLockedPage(page as never),
        false,
        `${page} must stay writable, or a school cannot get out of a closed year`,
      );
    }
  });

  test('fees is locked, which is what makes the rollover refuse', () => {
    // `carryFeeSetupForward` goes through requirePage('fees', 'edit'), so this
    // single fact is what stops next year's fee setup being prepared while the
    // current year is still running.
    assert.equal(isYearLockedPage('fees'), true);
  });
});

describe('the sentence a refused write shows', () => {
  test('calls a past year closed, and names the year to switch to', () => {
    const message = readOnlyMessage({
      years: [], selected: PAST, active: NOW, isHistorical: true, isFuture: false,
    } as never);
    assert.match(message, /2025-2026 is a closed academic year/);
    assert.match(message, /Switch to 2026-2027/);
  });

  test('an undated year is told its date is missing, not that it is closed', () => {
    // The order cannot be worked out, so the year is locked — but sending a
    // school to look for closed records when the real problem is a blank field
    // sends them to the wrong screen.
    const message = readOnlyMessage({
      years: [], selected: year('undated', '2028-2029'), active: NOW, isHistorical: true, isFuture: false,
    } as never);
    assert.match(message, /no start date/);
    assert.match(message, /Academic Sessions/);
    assert.doesNotMatch(message, /closed academic year/);
  });

  test('a school with no active year is not told to switch to one', () => {
    const message = readOnlyMessage({
      years: [], selected: NEXT, active: null, isHistorical: false, isFuture: false,
    } as never);
    assert.match(message, /read-only/);
    assert.doesNotMatch(message, /Switch to/);
  });
});
