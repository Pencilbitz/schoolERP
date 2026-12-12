/**
 * The yard card's reading of a route's bus and crew across its trips.
 *
 * The card says one of three things — one crew for every trip, a different
 * one per trip, or nobody — and the assign dialog opens with whatever is there.
 * Getting "split" wrong is the expensive mistake: a card that shows the morning
 * bus for a route whose afternoon bus is another one is wrong half the day.
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  EMPTY_CREW,
  crewToOffer,
  readCrew,
  sameCrew,
  tripsRun,
  type CrewSet,
  type RouteCrewState,
} from '@/features/transport/route-crew';

const A: CrewSet = { vehicleId: 'bus-a', driverId: 'drv-a', attendantId: null };
const B: CrewSet = { vehicleId: 'bus-b', driverId: 'drv-b', attendantId: 'att-b' };

const state = (over: Partial<RouteCrewState>): RouteCrewState => ({
  runs: ['pickup', 'drop'],
  trips: {},
  route: EMPTY_CREW,
  ...over,
});

describe('tripsRun', () => {
  test('a two-way route runs both trips, a one-way route only its own', () => {
    assert.deepEqual(tripsRun('both'), ['pickup', 'drop']);
    assert.deepEqual(tripsRun('pickup'), ['pickup']);
    assert.deepEqual(tripsRun('drop'), ['drop']);
  });
});

describe('sameCrew', () => {
  test('null and an empty crew are both nobody', () => {
    assert.equal(sameCrew(null, EMPTY_CREW), true);
    assert.equal(sameCrew(undefined, null), true);
  });

  test('the attendant counts', () => {
    assert.equal(sameCrew(A, { ...A, attendantId: 'att-x' }), false);
  });
});

describe('readCrew', () => {
  test('both trips on the same crew read as one crew, from the trips', () => {
    const reading = readCrew(state({ trips: { pickup: A, drop: { ...A } } }));
    assert.deepEqual(reading, { kind: 'common', crew: A, from: 'trips' });
  });

  test('different crews per trip read as split, in run order', () => {
    const reading = readCrew(state({ trips: { pickup: A, drop: B } }));
    assert.equal(reading.kind, 'split');
    assert.deepEqual(
      reading.kind === 'split' && reading.byTrip.map((trip) => trip.kind),
      ['pickup', 'drop'],
    );
  });

  test('one trip crewed and the other not is split, not common', () => {
    const reading = readCrew(state({ trips: { pickup: A } }));
    assert.equal(reading.kind, 'split');
  });

  test('a trip the route does not run is ignored', () => {
    const reading = readCrew(state({ runs: ['pickup'], trips: { pickup: A, drop: B } }));
    assert.deepEqual(reading, { kind: 'common', crew: A, from: 'trips' });
  });

  test('the trips win over the route row', () => {
    const reading = readCrew(state({ trips: { pickup: A, drop: A }, route: B }));
    assert.deepEqual(reading, { kind: 'common', crew: A, from: 'trips' });
  });

  test('with no trip crewed, the route row is shown and says so', () => {
    const reading = readCrew(state({ route: B }));
    assert.deepEqual(reading, { kind: 'common', crew: B, from: 'route' });
  });

  test('nobody anywhere is none', () => {
    assert.deepEqual(readCrew(state({})), { kind: 'none' });
  });
});

describe('crewToOffer', () => {
  test('a split route offers the first crewed trip, so the dialog is not blank', () => {
    assert.deepEqual(crewToOffer(state({ trips: { pickup: null, drop: B } })), B);
  });

  test('nobody offers an empty crew', () => {
    assert.deepEqual(crewToOffer(state({})), EMPTY_CREW);
  });
});
