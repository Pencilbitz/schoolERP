/**
 * G-TR — what a stop change does to a year's transport fare.
 *
 * A bus fare is never stored. It is derived on every read from the child's
 * assignments and the stop's price list, which means a stop change silently
 * rewrites money that has in many cases already been invoiced and collected.
 * The failures are all quiet ones — nobody gets an error, a family gets a
 * figure nobody decided — so the split is proven here against the real module:
 *
 *   node --experimental-strip-types --no-warnings \
 *        --import ./scripts/ci/alias-register.mjs \
 *        scripts/ci/transport-fee-reallocation.ts
 *
 * The same function runs on the fee card and behind the assign screen's
 * preview. If those two ever disagree the office is shown one number and the
 * counter asks for another, so there is deliberately only one implementation
 * and this guard points at it.
 */
import {
  classPricingFor,
  matchClassKey,
  resolveTransportBilling,
  type ScheduleInstalment,
  type StopInstallmentPricing,
} from '@/features/transport/fee-reallocation.ts';

let failed = 0;

function ok(what: string, condition: unknown, detail?: string) {
  if (!condition) failed += 1;
  console.log(
    `  ${condition ? '✓' : '✗'} ${what}${condition || !detail ? '' : `\n      ${detail}`}`,
  );
}

function eq(what: string, got: unknown, want: unknown) {
  ok(what, JSON.stringify(got) === JSON.stringify(want), `got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`);
}

/* ── the fixture: a quarterly year, two stops at different fares ─────────── */

const Q = ['q1', 'q2', 'q3', 'q4'].map((id, index) => ({
  id: `0000000${index + 1}-0000-4000-8000-000000000000`,
  name: `Quarter ${index + 1}`,
  seq: index + 1,
  due_start_date: ['2026-04-01', '2026-07-01', '2026-10-01', '2027-01-01'][index],
  due_end_date: ['2026-04-15', '2026-07-15', '2026-10-15', '2027-01-15'][index],
})) as ScheduleInstalment[];

const INSTALMENTS = new Map(Q.map((row) => [row.id, row]));

const NEAR = 'stop-near';
const FAR = 'stop-far';
const NOHEAD = 'stop-nohead';

const STOPS = [
  { id: NEAR, name: 'Kumaran Nagar', fee_type_id: 'head-near' },
  { id: FAR, name: 'Samalapuram Junction', fee_type_id: 'head-far' },
  { id: NOHEAD, name: 'Vellakinar Gate', fee_type_id: null },
];

const priceRow = (amount: number) =>
  Object.fromEntries(Q.map((inst) => [inst.id, amount])) as Record<string, number>;

const PRICING: StopInstallmentPricing = {
  [NEAR]: { LKG: priceRow(1500), 'class-uuid-ukg': priceRow(1500) },
  [FAR]: { LKG: priceRow(2400), 'class-uuid-ukg': priceRow(2400) },
  [NOHEAD]: { LKG: priceRow(900) },
};

const TODAY = '2026-09-02';

const resolve = (
  assignments: Parameters<typeof resolveTransportBilling>[0]['assignments'],
  paid?: Record<string, number>,
) =>
  resolveTransportBilling({
    assignments,
    stops: STOPS,
    pricing: PRICING,
    classKeys: ['LKG'],
    instalments: INSTALMENTS,
    paidByLine: new Map(Object.entries(paid ?? {})),
    today: TODAY,
  });

/** A segment as `stop:Q1,Q2` — the shape a failure is readable in. */
const shape = (result: ReturnType<typeof resolveTransportBilling>) =>
  result.segments.map(
    (segment) => `${segment.stopName}:${segment.lines.map((line) => line.name).join(',')}=${segment.total}`,
  );

console.log('\nG-TR  transport fare reallocation');

/* 1 ── one ride, one fare ────────────────────────────────────────────────── */
console.log('\n  a whole year on one stop');
{
  const result = resolve([
    { id: 'a1', stop_id: NEAR, starts_on: '2026-04-01', ends_on: null },
  ]);
  eq('all four quarters at the near stop', shape(result), [
    'Kumaran Nagar:Quarter 1,Quarter 2,Quarter 3,Quarter 4=6000',
  ]);
  eq('nothing to report', result.problems, []);
}

/* 2 ── the change the whole feature exists for ───────────────────────────── */
console.log('\n  a stop change effective Quarter 3');
{
  const result = resolve([
    { id: 'a1', stop_id: NEAR, starts_on: '2026-04-01', ends_on: '2026-10-01' },
    {
      id: 'a2',
      stop_id: FAR,
      starts_on: '2026-10-01',
      ends_on: null,
      fee_effective_installment_id: Q[2].id,
    },
  ]);

  eq('the year splits at Quarter 3', shape(result), [
    'Kumaran Nagar:Quarter 1,Quarter 2=3000',
    'Samalapuram Junction:Quarter 3,Quarter 4=4800',
  ]);

  // The bug this replaced: the live stop priced the whole year, so Quarters 1
  // and 2 were re-billed at the new fare — quarters already invoiced.
  const all = result.segments.flatMap((segment) => segment.lines.map((line) => line.name));
  eq('no quarter is billed twice', all.length, new Set(all).size);
  eq('the year costs the two halves added up', result.segments.reduce((sum, s) => sum + s.total, 0), 7800);
}

/* 3 ── money already taken closes a quarter ──────────────────────────────── */
console.log('\n  a quarter that has already been paid');
{
  const result = resolve(
    [
      { id: 'a1', stop_id: NEAR, starts_on: '2026-04-01', ends_on: '2026-10-01' },
      {
        id: 'a2',
        stop_id: FAR,
        starts_on: '2026-10-01',
        ends_on: null,
        // The office asks for the new fare from Quarter 3 …
        fee_effective_installment_id: Q[2].id,
      },
    ],
    // … but Quarter 3 was settled at the old stop's fare.
    { [`head-near:${Q[2].id}`]: 1500 },
  );

  eq('the boundary moves past the settled quarter', shape(result), [
    'Kumaran Nagar:Quarter 1,Quarter 2,Quarter 3=4500',
    'Samalapuram Junction:Quarter 4=2400',
  ]);

  const settled = result.segments[0].lines.find((line) => line.name === 'Quarter 3');
  eq('the settled quarter keeps the fare it was paid at', settled?.amount, 1500);
  eq('and the payment stays attached to it', settled?.paid, 1500);
}

/* 4 ── ending a ride stops the future, not the past ──────────────────────── */
console.log('\n  ending the service in October');
{
  const result = resolve([
    { id: 'a1', stop_id: NEAR, starts_on: '2026-04-01', ends_on: '2026-10-20' },
  ]);

  // Quarter 4 opens in January, after the child got off the bus.
  eq('quarters up to the last ridden one survive', shape(result), [
    'Kumaran Nagar:Quarter 1,Quarter 2,Quarter 3=4500',
  ]);

  // The bug this replaced: an ended assignment dropped out of the filter
  // entirely, so the whole year vanished off the card — including the receipts
  // that had settled it, which then read as unattributed cash.
  ok('the ridden quarters are still billed', result.segments.length === 1);
}

/* 5 ── a class the stop was never priced for ─────────────────────────────── */
console.log('\n  a class with no price on the stop');
{
  const result = resolveTransportBilling({
    assignments: [{ id: 'a1', stop_id: NEAR, starts_on: '2026-04-01', ends_on: null }],
    stops: STOPS,
    pricing: PRICING,
    // Grade 7 is not in the stop's price list. LKG is, and is listed first.
    classKeys: ['Grade 7'],
    instalments: INSTALMENTS,
    today: TODAY,
  });

  eq('nothing is charged', result.segments, []);
  ok(
    'and the gap is stated, not guessed',
    result.problems.some((line) => line.includes('no fare set for this class')),
    JSON.stringify(result.problems),
  );

  // The failure mode: reaching for the first class in a JSON object charges a
  // fare the school never set for this child, and it is not reproducible from
  // their own settings.
  eq('no fallback to another class’s fare', matchClassKey(PRICING[NEAR], ['Grade 7']), null);
}

/* 6 ── a stop nobody attached a head to ──────────────────────────────────── */
console.log('\n  a stop with no fee head');
{
  const result = resolve([
    { id: 'a1', stop_id: NOHEAD, starts_on: '2026-04-01', ends_on: null },
  ]);
  eq('priced, but unbillable, so nothing is billed', result.segments, []);
  ok(
    'and it says which stop and where to fix it',
    result.problems.some(
      (line) => line.includes('Vellakinar Gate') && line.includes('Transport → Stops'),
    ),
    JSON.stringify(result.problems),
  );
}

/* 7 ── rows written before the boundary was recorded ─────────────────────── */
console.log('\n  an assignment with no stored boundary (pre-0291)');
{
  const result = resolve([
    { id: 'a1', stop_id: NEAR, starts_on: '2026-04-01', ends_on: '2026-10-05' },
    // No `fee_effective_installment_id` — every row written before 0291.
    { id: 'a2', stop_id: FAR, starts_on: '2026-10-05', ends_on: null },
  ]);

  // 5 October falls after Quarter 3 closed on the 15th of… no: Q3 closes
  // 2026-10-15, so the first instalment still open on 5 October is Quarter 3.
  eq('the date picks the boundary', shape(result), [
    'Kumaran Nagar:Quarter 1,Quarter 2=3000',
    'Samalapuram Junction:Quarter 3,Quarter 4=4800',
  ]);
}

/* 8 ── a fare is billed in a fee-schedule instalment or not at all ───────── */
console.log('\n  fares priced against something that is not an instalment');
{
  // Sample captions from a settings screen that invented schedules, and an id
  // shaped like an instalment that Fees → Fee Schedules no longer holds.
  const GONE = '99999999-0000-4000-8000-000000000000';
  const legacy: StopInstallmentPricing = {
    [NEAR]: { LKG: { 't-inst-1': 1500, 't-inst-2': 1500 } },
    [FAR]: { LKG: { ...priceRow(2400), [GONE]: 2400 } },
  };
  const run = (stopId: string) =>
    resolveTransportBilling({
      assignments: [{ id: 'a1', stop_id: stopId, starts_on: '2026-04-01', ends_on: null }],
      stops: STOPS,
      pricing: legacy,
      classKeys: ['LKG'],
      instalments: INSTALMENTS,
      today: TODAY,
    });

  const captions = run(NEAR);
  eq('captions bill nothing', captions.segments, []);
  eq('and offer no instalment to start a fare from', captions.order, []);
  ok(
    'the stop is named, with where to re-price it',
    captions.problems.some(
      (line) => line.includes('Kumaran Nagar') && line.includes('Fees → Fee Schedules'),
    ),
    JSON.stringify(captions.problems),
  );
  ok(
    'and it is not mistaken for an unpriced stop',
    !captions.problems.some((line) => line.includes('no fare set')),
    JSON.stringify(captions.problems),
  );

  const mixed = run(FAR);
  eq('the real quarters still bill', shape(mixed), [
    'Samalapuram Junction:Quarter 1,Quarter 2,Quarter 3,Quarter 4=9600',
  ]);
  ok(
    'every billed line names a real instalment',
    mixed.segments.every((segment) => segment.lines.every((line) => INSTALMENTS.has(line.instalmentId))),
  );
  ok(
    'the stray fare is reported once',
    mixed.problems.filter((line) => line.includes('Samalapuram Junction')).length === 1,
    JSON.stringify(mixed.problems),
  );
}

/* 9 ── the price list reader itself ──────────────────────────────────────── */
console.log('\n  reading a stop’s price list');
{
  eq('by the class id as readily as the name', Object.keys(classPricingFor(PRICING, NEAR, ['class-uuid-ukg'])).length, 4);
  eq('case does not decide a fare', Object.keys(classPricingFor(PRICING, NEAR, ['lkg'])).length, 4);
  eq('an unpriced stop reads empty', classPricingFor(PRICING, 'stop-unknown', ['LKG']), {});
}

console.log(
  failed === 0
    ? '\nG-TR: PASS — a stop change hands the fare over; it does not rewrite the year.\n'
    : `\nG-TR: FAIL — ${failed} check(s).\n`,
);
process.exit(failed === 0 ? 0 : 1);
