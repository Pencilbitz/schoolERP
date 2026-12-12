/**
 * The key list and the catalogue must say the same thing.
 *
 * ── Why this test is the whole point of the list ──────────────────────────
 * `AlertEventKey` is derived from `ALERT_EVENT_KEYS`, a hand-held array beside
 * the catalogue rather than `as const` on the catalogue itself — see the note
 * there for why. The cost of that choice is that the two can drift, and drift
 * in either direction is a different bug:
 *
 *   a key in the CATALOGUE and not in the list — the event exists, fires
 *   correctly when something calls it, and cannot be called, because naming it
 *   is a type error. A whole event unreachable, with nothing failing.
 *
 *   a key in the LIST and not in the catalogue — the call site compiles, and
 *   `fireAlert` answers "No alert in this build is called …" at runtime, into
 *   `communication_alert_log` and nowhere anybody looks. Which is precisely the
 *   failure the type was added to prevent, reintroduced by the type.
 *
 * So both directions are asserted, and the failure message names the keys
 * rather than the count — a diff of two 81-element arrays is not a bug report.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { ALERT_EVENTS, ALERT_EVENT_KEYS } from '@/features/communication/alert-catalogue';

test('every catalogue event is in the key list', () => {
  const listed = new Set<string>(ALERT_EVENT_KEYS);
  const missing = ALERT_EVENTS.map((event) => event.key).filter((key) => !listed.has(key));

  assert.deepEqual(
    missing,
    [],
    `these events exist but cannot be fired, because naming them is a type error: ${missing.join(', ')}`,
  );
});

test('every listed key is a real catalogue event', () => {
  const real = new Set(ALERT_EVENTS.map((event) => event.key));
  const phantom = ALERT_EVENT_KEYS.filter((key) => !real.has(key));

  assert.deepEqual(
    phantom,
    [],
    `these keys compile at a call site and fail at runtime: ${phantom.join(', ')}`,
  );
});

test('no key is listed twice', () => {
  const seen = new Set<string>();
  const twice: string[] = [];
  for (const key of ALERT_EVENT_KEYS) {
    if (seen.has(key)) twice.push(key);
    seen.add(key);
  }
  assert.deepEqual(twice, [], `duplicated in ALERT_EVENT_KEYS: ${twice.join(', ')}`);
});

test('no catalogue event is defined twice', () => {
  // A duplicate here is worse than untidy: `alertEvent()` takes the first
  // match, so the second definition's channels, audience and wording are
  // silently never used.
  const seen = new Set<string>();
  const twice: string[] = [];
  for (const event of ALERT_EVENTS) {
    if (seen.has(event.key)) twice.push(event.key);
    seen.add(event.key);
  }
  assert.deepEqual(twice, [], `duplicated in ALERT_EVENTS: ${twice.join(', ')}`);
});
