/**
 * The bus 360 page's arithmetic: which runs are a bus's, how full each run is,
 * what today holds, and what the fuel and workshop ledgers add up to.
 *
 * The expensive mistakes are the quiet ones — a run counted on the wrong bus
 * (the substitute that is actually driving it shows nothing), a one-way pass
 * counted on both runs (a bus shown full that has room), and a mileage that
 * disagrees with the fuel log's for the same fill.
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  crewInForce,
  daysBetween,
  latestOdometer,
  measureFuel,
  pickRuns,
  runsToday,
  seatLoads,
  summariseFuel,
  summariseService,
  type CrewRow,
  type FuelRow,
  type ServiceRef,
} from '@/features/transport/vehicle-360-math';
import type {
  BusRider,
  BusRoute,
  BusRun,
  BusServiceVisit,
  BusTrip,
} from '@/features/transport/vehicle-360';

const YEAR = 'year-27';
const TODAY = '2026-12-03';
const BUS = 'bus-a';

const service = (over: Partial<ServiceRef> & { id: string }): ServiceRef => ({
  route_id: 'route-1',
  name: over.id,
  shift: 'morning',
  applicable_days: [],
  is_active: true,
  academic_session_id: YEAR,
  ...over,
});

const crew = (over: Partial<CrewRow> & { service_id: string }): CrewRow => ({
  vehicle_id: null,
  driver_id: null,
  attendant_id: null,
  effective_from: '2026-06-01',
  effective_to: null,
  is_substitution: false,
  substitution_reason: null,
  ...over,
});

const ROUTE_1 = { id: 'route-1', driver_id: 'drv-route', attendant_id: null };

describe('pickRuns — which runs are this bus’s', () => {
  const morning = service({ id: 'svc-am', shift: 'morning' });
  const afternoon = service({ id: 'svc-pm', shift: 'afternoon' });

  test('a route with this bus as default owns its runs when no crew row names a bus', () => {
    const runs = pickRuns({
      vehicleId: BUS,
      candidates: [afternoon, morning],
      crew: [],
      defaultRoutes: [ROUTE_1],
      yearId: YEAR,
      day: TODAY,
    });
    assert.deepEqual(runs.map((r) => r.serviceId), ['svc-am', 'svc-pm']);
    assert.equal(runs[0].driverId, 'drv-route', 'inherits the route’s driver');
    assert.equal(runs[0].since, null);
  });

  test('a run handed to another bus is that bus’s, even on this bus’s route', () => {
    const runs = pickRuns({
      vehicleId: BUS,
      candidates: [morning, afternoon],
      crew: [crew({ service_id: 'svc-pm', vehicle_id: 'bus-b', driver_id: 'drv-b' })],
      defaultRoutes: [ROUTE_1],
      yearId: YEAR,
      day: TODAY,
    });
    assert.deepEqual(runs.map((r) => r.serviceId), ['svc-am']);
  });

  test('a crew row with a driver and no bus keeps that driver on the default bus', () => {
    const runs = pickRuns({
      vehicleId: BUS,
      candidates: [morning],
      crew: [crew({ service_id: 'svc-am', driver_id: 'drv-crew' })],
      defaultRoutes: [ROUTE_1],
      yearId: YEAR,
      day: TODAY,
    });
    assert.equal(runs.length, 1);
    assert.equal(runs[0].driverId, 'drv-crew');
  });

  test('a bus lent to another route’s run owns that run', () => {
    const other = service({ id: 'svc-x', route_id: 'route-2' });
    const runs = pickRuns({
      vehicleId: BUS,
      candidates: [other],
      crew: [crew({ service_id: 'svc-x', vehicle_id: BUS, driver_id: 'drv-x' })],
      defaultRoutes: [],
      yearId: YEAR,
      day: TODAY,
    });
    assert.equal(runs.length, 1);
    assert.equal(runs[0].routeId, 'route-2');
    assert.equal(runs[0].since, '2026-06-01');
  });

  test('a dated substitution with an end date takes the run for its dates only', () => {
    const rows = [
      crew({ service_id: 'svc-am', vehicle_id: BUS, driver_id: 'drv-a' }),
      crew({
        service_id: 'svc-am',
        vehicle_id: 'bus-b',
        driver_id: 'drv-b',
        effective_from: '2026-12-01',
        effective_to: '2026-12-05',
        is_substitution: true,
        substitution_reason: 'Bus A at the workshop',
      }),
    ];
    const during = pickRuns({
      vehicleId: BUS, candidates: [morning], crew: rows, defaultRoutes: [ROUTE_1], yearId: YEAR, day: TODAY,
    });
    assert.equal(during.length, 0, 'the substitute is driving it this week');

    const after = pickRuns({
      vehicleId: BUS, candidates: [morning], crew: rows, defaultRoutes: [ROUTE_1], yearId: YEAR, day: '2026-12-06',
    });
    assert.equal(after.length, 1, 'back to the standing bus once the substitution ends');
    assert.equal(after[0].driverId, 'drv-a');
  });

  test('the substitute bus sees the run, marked as standing in', () => {
    const rows = [
      crew({ service_id: 'svc-am', vehicle_id: 'bus-z', driver_id: 'drv-z' }),
      crew({
        service_id: 'svc-am',
        vehicle_id: BUS,
        effective_from: '2026-12-01',
        effective_to: '2026-12-05',
        is_substitution: true,
        substitution_reason: 'Bus Z at the workshop',
      }),
    ];
    const runs = pickRuns({
      vehicleId: BUS, candidates: [morning], crew: rows, defaultRoutes: [], yearId: YEAR, day: TODAY,
    });
    assert.equal(runs.length, 1);
    assert.equal(runs[0].isSubstitution, true);
    assert.equal(runs[0].substitutionReason, 'Bus Z at the workshop');
  });

  test('a crew row that starts tomorrow is not in force today', () => {
    assert.equal(
      crewInForce([crew({ service_id: 's', vehicle_id: BUS, effective_from: '2026-12-04' })], 's', TODAY),
      null,
    );
  });

  test('last year’s services are not this year’s runs', () => {
    const old = service({ id: 'svc-old', academic_session_id: 'year-26' });
    const runs = pickRuns({
      vehicleId: BUS,
      candidates: [old],
      crew: [crew({ service_id: 'svc-old', vehicle_id: BUS })],
      defaultRoutes: [],
      yearId: YEAR,
      day: TODAY,
    });
    assert.equal(runs.length, 0);
  });
});

/* -------------------------------------------------------------------------- */

const route = (over: Partial<BusRoute> = {}): BusRoute => ({
  id: 'route-1',
  name: 'Palladam',
  code: 'R1',
  direction: 'both',
  isActive: true,
  isDefaultBus: true,
  driverId: null,
  attendantId: null,
  totalDistanceKm: null,
  stopCount: 3,
  ...over,
});

const run = (over: Partial<BusRun> & { serviceId: string }): BusRun => ({
  routeId: 'route-1',
  name: over.serviceId,
  shift: 'morning',
  applicableDays: [],
  isActive: true,
  driverId: null,
  attendantId: null,
  since: null,
  isSubstitution: false,
  substitutionReason: null,
  ...over,
});

let riderSeq = 0;
const rider = (direction: BusRider['direction'], over: Partial<BusRider> = {}): BusRider => ({
  id: `pass-${++riderSeq}`,
  kind: 'student',
  personId: `stu-${riderSeq}`,
  name: `Child ${riderSeq}`,
  detail: null,
  admissionNo: null,
  rollNo: null,
  routeId: 'route-1',
  stopId: 'stop-1',
  stopName: 'Stop 1',
  stopSequence: 1,
  pickupTime: null,
  dropTime: null,
  direction,
  since: '2026-06-01',
  ...over,
});

describe('seatLoads — how full each run is', () => {
  const riders = [rider('both'), rider('both'), rider('pickup'), rider('drop'), rider('drop')];

  test('one-way passes count only on their own run', () => {
    const loads = seatLoads(
      [route()],
      [run({ serviceId: 'am', shift: 'morning' }), run({ serviceId: 'pm', shift: 'afternoon' })],
      riders,
    );
    assert.deepEqual(
      loads.map((l) => [l.kind, l.riders.length]),
      [['in', 3], ['home', 4]],
    );
  });

  test('a bus lent only for the morning carries only the morning’s riders', () => {
    const loads = seatLoads([route({ isDefaultBus: false })], [run({ serviceId: 'am' })], riders);
    assert.deepEqual(loads.map((l) => l.kind), ['in']);
  });

  test('a route with no trips set up falls back to its own direction', () => {
    assert.deepEqual(seatLoads([route({ direction: 'drop' })], [], riders).map((l) => l.kind), ['home']);
    assert.deepEqual(seatLoads([route()], [], riders).map((l) => l.kind), ['in', 'home']);
  });

  test('riders on another route are not on this one', () => {
    const loads = seatLoads([route()], [], [rider('both', { routeId: 'route-9' })]);
    assert.equal(loads[0].riders.length, 0);
  });
});

/* -------------------------------------------------------------------------- */

const trip = (over: Partial<BusTrip> & { serviceId: string; status: BusTrip['status'] }): BusTrip => ({
  id: `trip-${Math.random()}`,
  serviceName: null,
  shift: 'morning',
  routeName: null,
  tripDate: TODAY,
  startTime: null,
  endTime: null,
  driverId: null,
  boarded: 0,
  deboarded: 0,
  ...over,
});

describe('runsToday — what today holds for each run', () => {
  test('a restart after a cancelled attempt reads as on the road', () => {
    const [today] = runsToday(
      [run({ serviceId: 'am' })],
      [trip({ serviceId: 'am', status: 'cancelled' }), trip({ serviceId: 'am', status: 'started' })],
      TODAY,
      'thursday',
    );
    assert.equal(today.state, 'started');
  });

  test('yesterday’s trip is not today’s', () => {
    const [today] = runsToday(
      [run({ serviceId: 'am' })],
      [trip({ serviceId: 'am', status: 'completed', tripDate: '2026-12-02' })],
      TODAY,
      'thursday',
    );
    assert.equal(today.state, 'not_started');
  });

  test('a run that does not run on this weekday says so', () => {
    const [today] = runsToday([run({ serviceId: 'am', applicableDays: ['saturday'] })], [], TODAY, 'thursday');
    assert.equal(today.state, 'not_today');
  });

  test('a switched-off run says so', () => {
    const [today] = runsToday([run({ serviceId: 'am', isActive: false })], [], TODAY, 'thursday');
    assert.equal(today.state, 'switched_off');
  });
});

/* -------------------------------------------------------------------------- */

const fill = (id: string, date: string, odometer: number | null, litres: number, cost: number): FuelRow => ({
  id,
  fueling_date: date,
  bill_no: null,
  odometer_reading: odometer,
  fuel_quantity: litres,
  fuel_cost: cost,
  refill_station: 'Indian Oil',
  not_documented: false,
  receipt_url: null,
});

describe('measureFuel / summariseFuel — the fuel ledger for one bus', () => {
  // The DEMO bus KA-06-C-4758's last two fills, as the Fuel log shows them.
  const rows = [
    fill('f2', '2026-08-19', 86805, 80, 7680),
    fill('f1', '2026-08-01', 86143, 74, 7000.4),
  ];

  test('mileage is the distance since the previous fill over the previous fill’s litres', () => {
    const fuel = measureFuel(rows);
    assert.deepEqual(fuel.map((f) => f.id), ['f2', 'f1'], 'newest first');
    assert.equal(fuel[0].distance, 662);
    assert.equal(fuel[0].mileage?.toFixed(2), '8.95', 'the same figure the Fuel log prints');
    assert.equal(fuel[1].mileage, null, 'the first fill has nothing to measure against');
  });

  test('an odometer that went backwards measures nothing rather than a negative mileage', () => {
    const fuel = measureFuel([fill('a', '2026-08-01', 5000, 50, 4000), fill('b', '2026-08-10', 4000, 50, 4000)]);
    assert.equal(fuel[0].mileage, null);
    assert.equal(fuel[0].distance, null);
  });

  test('a fill without a reading breaks the chain on both sides of it', () => {
    const fuel = measureFuel([
      fill('a', '2026-08-01', 1000, 50, 4000),
      fill('b', '2026-08-05', null, 50, 4000),
      fill('c', '2026-08-10', 1600, 50, 4000),
    ]);
    assert.deepEqual(fuel.map((f) => f.mileage), [null, null, null]);
  });

  test('the month counts only this month’s fills; the average is distance over litres burned', () => {
    const fuel = measureFuel([
      fill('a', '2026-11-20', 1000, 50, 5000),
      fill('b', '2026-12-01', 1500, 40, 4000), // 500 km on 50 L → 10 km/L
      fill('c', '2026-12-02', 1900, 20, 2000), // 400 km on 40 L → 10 km/L
    ]);
    const s = summariseFuel(fuel, TODAY);
    assert.equal(s.monthSpend, 6000);
    assert.equal(s.monthLitres, 60);
    assert.equal(s.monthFills, 2);
    assert.equal(s.mileage, 10);
    assert.equal(s.ratePerLitre, 100);
    assert.equal(s.costPerKm, 10);
    assert.equal(s.last?.id, 'c');
  });

  test('no fills is no figures, not zeros pretending to be measurements', () => {
    const s = summariseFuel([], TODAY);
    assert.equal(s.mileage, null);
    assert.equal(s.costPerKm, null);
    assert.equal(s.last, null);
  });
});

/* -------------------------------------------------------------------------- */

const visit = (over: Partial<BusServiceVisit> & { id: string; serviceDate: string }): BusServiceVisit => ({
  logNo: null,
  odometer: null,
  serviceType: 'General Servicing',
  cost: 0,
  station: 'Workshop',
  description: null,
  hasInvoice: false,
  ...over,
});

describe('summariseService / latestOdometer — the workshop ledger for one bus', () => {
  const visits = [
    visit({ id: 'v3', serviceDate: '2026-08-31', odometer: null, cost: 1000 }),
    visit({ id: 'v2', serviceDate: '2026-07-02', odometer: 64950, cost: 7900 }),
    visit({ id: 'v1', serviceDate: '2025-11-01', odometer: 60000, cost: 9000 }),
  ];

  test('distance since service is measured from the last visit that recorded a reading', () => {
    const s = summariseService(visits, TODAY, 66000);
    assert.equal(s.last?.id, 'v3');
    assert.equal(s.kmSinceLast, 1050);
    assert.equal(s.daysSinceLast, 94);
  });

  test('the twelve months exclude a visit from more than a year ago', () => {
    const s = summariseService(visits, TODAY, null);
    assert.equal(s.yearVisits, 2);
    assert.equal(s.yearSpend, 8900);
    assert.equal(s.totalSpend, 17900);
    assert.equal(s.kmSinceLast, null, 'no current reading, no distance');
  });

  test('the odometer is the highest reading in either ledger', () => {
    const fuel = measureFuel([fill('f', '2026-08-19', 86805, 80, 7680)]);
    assert.deepEqual(latestOdometer(fuel, visits), { km: 86805, date: '2026-08-19', source: 'fuel' });
    assert.deepEqual(latestOdometer([], visits), { km: 64950, date: '2026-07-02', source: 'service' });
    assert.equal(latestOdometer([], []), null);
  });

  test('days between two calendar dates ignores the clock', () => {
    assert.equal(daysBetween('2026-11-30', '2026-12-03'), 3);
    assert.equal(daysBetween('2026-12-03', '2026-12-03'), 0);
  });
});
