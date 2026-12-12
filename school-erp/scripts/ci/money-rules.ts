/**
 * G7 — the fee module's arithmetic.
 *
 * Every other guard in here checks structure: which module may import what,
 * whether the database and the application agree about permissions, whether a
 * route renders. None of them can tell whether 50% off ₹1,000 comes to ₹500.
 *
 * That gap matters more than it looks. The fee card, the class dues list and
 * the collection dialog all quote figures a parent is charged, and a wrong rule
 * would be wrong quietly and consistently — every screen agreeing, all of them
 * wrong. `src/features/fees/money.ts` exists with no database client and no
 * `server-only` precisely so this file can call it directly.
 *
 *   node --experimental-strip-types scripts/ci/money-rules.ts
 *
 * Node strips the types; the module has no runtime imports, so nothing else is
 * needed — no test runner, no build step, no fixtures.
 */
import {
  applyConcessions,
  daysLate,
  lateFeeFor,
  splitAcrossInstallments,
  upliftAmount,
} from '../../src/features/fees/money.ts';
import {
  capStudentFines,
  classRateFor,
  describeFineCeiling,
  describeFineCharge,
  fineStartsOn,
  finesForLine,
  parseFineSettings,
} from '../../src/features/fees/fine-policy.ts';
import { distribute, padAdmissionNo, joinAddress } from '../../src/features/fees/fee-policy.ts';
import {
  DEFAULT_CONCESSION_RULES,
  allocateConcessionBudget,
  annualConcessionCeiling,
  concessionCeiling,
  describeConcessionRules,
  lineConcessionCeiling,
  overConcessionCount,
  overConcessionTotal,
  parseConcessionRules,
  type ConcessionRules,
} from '../../src/features/fees/concession-rules.ts';
import {
  planReallocation,
  planRefunds,
  splitAcrossReceipts,
  type PaidLine,
  type ReceiptRoom,
  type TargetLine,
} from '../../src/features/fees/reallocation.ts';
import { proRataFor, proRate } from '../../src/features/fees/pro-rata.ts';
import {
  arrearKey,
  arrearsBlock,
  arrearYearsOldestFirst,
  arrearsTotal,
  type ArrearYear,
} from '../../src/features/fees/arrears.ts';
import {
  describeHeadReach,
  headCategoryMap,
  headChargesOn,
  headReaches,
} from '../../src/features/fees/head-policy.ts';
import {
  adhocChargeSchema,
  feeFineSchema,
  fineClassRateSchema,
  feeRefundSchema,
  studentFeeReceiptSchema,
} from '../../src/features/fees/schema.ts';
import {
  DEFAULT_TAX,
  describeRate,
  parseTaxSettings,
  rateForHead,
  taxComponents,
  taxOn,
  type TaxSettings,
} from '../../src/features/fees/tax-policy.ts';
import {
  MAX_TENDERS,
  dominantMode,
  splitBlocked,
  tenderTotal,
  tendersBroken,
  validateTenders,
  type TenderLeg,
} from '../../src/features/fees/tenders.ts';

let failed = 0;
function eq(label: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`  ${ok ? '✓' : '✗'} ${label}${ok ? '' : `  got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
}

const pc = (v: number, name = 'p') =>
  ({ id: name, name, concession_type: 'percent', value: v }) as never;
const amt = (v: number, name = 'a') =>
  ({ id: name, name, concession_type: 'amount', value: v }) as never;

console.log('G7 — fee arithmetic\n\nConcessions');
eq('no concession leaves the gross', applyConcessions(1000, []).net, 1000);
eq('50% off 1000', applyConcessions(1000, [pc(50)]).net, 500);
// Compounding would give 560. Schools quote "30% + 20%" meaning half off.
eq('two percentages add rather than compound', applyConcessions(1000, [pc(30), pc(20)]).net, 500);
eq('percentages cap at 100', applyConcessions(1000, [pc(80), pc(80)]).net, 0);
eq('percent applies before a fixed amount', applyConcessions(1000, [pc(50), amt(200)]).net, 300);
eq('order does not change the answer', applyConcessions(1000, [amt(200), pc(50)]).net, 300);
eq('a bill never goes negative', applyConcessions(100, [amt(500)]).net, 0);
eq('the discount is reported', applyConcessions(1000, [pc(10)]).discount, 100);
eq('one concession is named once', applyConcessions(1000, [pc(10, 'x'), pc(10, 'x')]).applied, ['x']);

/* -------------------------------------------------------------------------- */
/* Concession rules — what one student may be given (0350)                    */
/* -------------------------------------------------------------------------- */

console.log('\nConcession rules');

const rules = (over: Partial<ConcessionRules>): ConcessionRules => ({
  ...DEFAULT_CONCESSION_RULES,
  ...over,
});

// The defaults must not move a single figure. This is the assertion that lets
// 0350 ship: a school that never opens the tab is charged exactly as before.
eq(
  'default rules change nothing',
  applyConcessions(1000, [pc(30), pc(20), amt(100)], DEFAULT_CONCESSION_RULES).net,
  applyConcessions(1000, [pc(30), pc(20), amt(100)]).net,
);
eq('no rules set means nothing was ignored', applyConcessions(1000, [pc(50)]).ignored, []);
eq('no rules set means nothing was capped', applyConcessions(1000, [pc(50)]).cappedBy, null);

// ── best-N ────────────────────────────────────────────────────────────────
const best2 = rules({ max_count: 2, over_count: 'best' });

// 50% = 500, 30% = 300, ₹200 = 200. The two best are the percentages.
eq(
  'best 2 of three counts the two largest',
  applyConcessions(1000, [pc(50, 'half'), pc(30, 'third'), amt(200, 'flat')], best2).net,
  200,
);
eq(
  'best 2 names the one it dropped',
  applyConcessions(1000, [pc(50, 'half'), pc(30, 'third'), amt(200, 'flat')], best2).ignored,
  ['flat'],
);
eq(
  'best-N ranks on what each takes off THIS line',
  // On a ₹300 line the ₹200 flat beats the 50% (₹150) and the 30% (₹90).
  applyConcessions(300, [pc(50, 'half'), pc(30, 'third'), amt(200, 'flat')], best2).ignored,
  ['third'],
);
eq(
  'a flat amount cannot outrank on money the line cannot pay',
  // ₹9,000 off a ₹500 line is worth ₹500, the same as 100% — and the tie breaks
  // on the name, so the answer is the same whichever order they arrive in.
  applyConcessions(500, [amt(9000, 'zzz'), pc(100, 'aaa'), pc(10, 'mmm')], best2).ignored,
  ['mmm'],
);
eq(
  'order does not decide which are best',
  applyConcessions(1000, [amt(200, 'flat'), pc(30, 'third'), pc(50, 'half')], best2).ignored,
  applyConcessions(1000, [pc(50, 'half'), pc(30, 'third'), amt(200, 'flat')], best2).ignored,
);
eq(
  'at or under the count nothing is dropped',
  applyConcessions(1000, [pc(50), amt(200, 'b')], best2).ignored,
  [],
);
// `refuse` governs assignment, not arithmetic — a school that lowered its cap
// must not have its existing students silently re-billed. See the note on
// `ConcessionRules.over_count`.
eq(
  'refuse mode counts everything the student holds',
  applyConcessions(1000, [pc(50, 'a'), pc(30, 'b'), amt(200, 'c')], rules({ max_count: 2 })).net,
  0,
);
eq(
  'best mode with no count set counts everything',
  applyConcessions(1000, [pc(50, 'a'), pc(30, 'b')], rules({ over_count: 'best' })).net,
  200,
);

// ── the per-line ceiling ──────────────────────────────────────────────────
eq(
  'a line ceiling in percent trims the discount',
  applyConcessions(1000, [pc(80)], rules({ max_line_percent: 50 })).net,
  500,
);
eq(
  'a line ceiling in rupees trims the discount',
  applyConcessions(1000, [pc(80)], rules({ max_line_amount: 200 })).net,
  800,
);
eq(
  'the tighter line ceiling wins',
  applyConcessions(1000, [pc(90)], rules({ max_line_percent: 50, max_line_amount: 200 })).net,
  800,
);
eq(
  'a line ceiling says when it bit',
  applyConcessions(1000, [pc(80)], rules({ max_line_percent: 50 })).cappedBy,
  500,
);
eq(
  'a line ceiling that does not bite says nothing',
  applyConcessions(1000, [pc(40)], rules({ max_line_percent: 50 })).cappedBy,
  null,
);
eq(
  'a ceiling never raises a discount',
  applyConcessions(1000, [pc(10)], rules({ max_line_percent: 90 })).net,
  900,
);

// ── the ceiling arithmetic itself ─────────────────────────────────────────
// Zero means NO ceiling, not a ceiling of zero. Getting this backwards would
// refuse every discount in the product.
eq('no limits set is no ceiling', concessionCeiling(1000, 0, 0), null);
eq('a percentage alone', concessionCeiling(1000, 60, 0), 600);
eq('a figure alone', concessionCeiling(1000, 0, 250), 250);
eq('the tighter of the two', concessionCeiling(1000, 60, 250), 250);
eq('the tighter of the two, the other way', concessionCeiling(1000, 20, 250), 200);
eq('a ceiling on nothing is nothing', concessionCeiling(0, 60, 0), 0);
eq(
  'the annual pair and the line pair are read separately',
  [
    annualConcessionCeiling(1000, rules({ max_annual_percent: 60, max_line_percent: 10 })),
    lineConcessionCeiling(1000, rules({ max_annual_percent: 60, max_line_percent: 10 })),
  ],
  [600, 100],
);

// ── spending the year's allowance ─────────────────────────────────────────
const termDiscounts = [
  { key: 'apr', dueOn: '2026-04-10', discount: 400 },
  { key: 'jul', dueOn: '2026-07-10', discount: 400 },
  { key: 'oct', dueOn: '2026-10-10', discount: 400 },
];

eq(
  'no ceiling leaves every line alone',
  [...allocateConcessionBudget(termDiscounts, null).values()],
  [400, 400, 400],
);
eq(
  'a ceiling is spent oldest first',
  ['apr', 'jul', 'oct'].map((k) => allocateConcessionBudget(termDiscounts, 1000).get(k)),
  [400, 400, 200],
);
eq(
  'the straddling line keeps the remainder rather than losing the lot',
  allocateConcessionBudget(termDiscounts, 500).get('jul'),
  100,
);
eq(
  'past the ceiling nothing is given',
  allocateConcessionBudget(termDiscounts, 500).get('oct'),
  0,
);
eq(
  'a ceiling above the total changes nothing',
  ['apr', 'jul', 'oct'].map((k) => allocateConcessionBudget(termDiscounts, 5000).get(k)),
  [400, 400, 400],
);
eq(
  'a ceiling of zero gives nothing away',
  ['apr', 'jul', 'oct'].map((k) => allocateConcessionBudget(termDiscounts, 0).get(k)),
  [0, 0, 0],
);
// The order the lines arrive in must not decide who keeps their discount — the
// fee card and the dues register build them through different queries.
eq(
  'arrival order does not decide who keeps a discount',
  ['apr', 'jul', 'oct'].map((k) => allocateConcessionBudget([...termDiscounts].reverse(), 1000).get(k)),
  [400, 400, 200],
);
// A head charged as one annual figure has no due date. It takes what is left
// rather than eating the allowance the dated instalments were going to spend.
// Three heads billed on one plan share an instalment id, so a caller keying on
// it alone collapses them into one entry — the ceiling comes out under-spent and
// a head with no concession is handed another head's discount. Found on a real
// card; the loaders key by head AND instalment, and this is that shape.
eq(
  'lines sharing a due date are allocated separately',
  ['tuition:q1', 'activity:q1', 'tuition:q2'].map((k) =>
    allocateConcessionBudget(
      [
        { key: 'tuition:q1', dueOn: '2026-04-15', discount: 750 },
        { key: 'activity:q1', dueOn: '2026-04-15', discount: 250 },
        { key: 'tuition:q2', dueOn: '2026-07-15', discount: 750 },
      ],
      1200,
    ).get(k),
  ),
  [750, 250, 200],
);
// A line the concessions never reached must not be handed somebody else's
// allowance — the visible symptom of the collision above.
eq(
  'a line wanting nothing is allowed nothing',
  allocateConcessionBudget(
    [
      { key: 'transport:q1', dueOn: '2026-04-15', discount: 0 },
      { key: 'tuition:q1', dueOn: '2026-04-15', discount: 750 },
    ],
    5000,
  ).get('transport:q1'),
  0,
);
eq(
  'the whole allowance is spent when the demand exceeds it',
  (() => {
    const out = allocateConcessionBudget(
      [
        { key: 'tuition:q1', dueOn: '2026-04-15', discount: 750 },
        { key: 'activity:q1', dueOn: '2026-04-15', discount: 250 },
        { key: 'tuition:q2', dueOn: '2026-07-15', discount: 750 },
        { key: 'activity:q2', dueOn: '2026-07-15', discount: 250 },
      ],
      2000,
    );
    return [...out.values()].reduce((a, b) => a + b, 0);
  })(),
  2000,
);

eq(
  'an undated line is served last',
  allocateConcessionBudget(
    [{ key: 'year', dueOn: null, discount: 900 }, ...termDiscounts],
    1000,
  ).get('year'),
  0,
);

/* ── the refusals, in the words the clerk reads ──────────────────────────── */

eq('no count set refuses nobody', overConcessionCount(rules({}), 9), null);
eq('under the count is allowed', overConcessionCount(rules({ max_count: 2 }), 1), null);
eq(
  'at the count is refused',
  typeof overConcessionCount(rules({ max_count: 2 }), 2),
  'string',
);
// `best` accepts the row and lets the bill choose, so there is nothing to refuse.
eq('best mode refuses nobody', overConcessionCount(best2, 9), null);

eq('no ceiling set refuses nobody', overConcessionTotal(rules({}), 50000, 49000, 5000), null);
eq(
  'inside the ceiling is allowed',
  overConcessionTotal(rules({ max_annual_percent: 60 }), 50000, 20000, 5000),
  null,
);
eq(
  'the overshoot is refused',
  typeof overConcessionTotal(rules({ max_annual_percent: 60 }), 50000, 29000, 5000),
  'string',
);
// Counted against what is ALREADY given plus what is being added, not the
// addition alone — which is the whole reason this takes two figures.
eq(
  'a small addition over a large standing total is refused',
  typeof overConcessionTotal(rules({ max_annual_amount: 40000 }), 50000, 39000, 2000),
  'string',
);
eq(
  'a student exactly at the ceiling gets nothing more',
  typeof overConcessionTotal(rules({ max_annual_amount: 40000 }), 50000, 40000, 0),
  'string',
);
eq(
  'a student under the ceiling is not refused for adding nothing',
  overConcessionTotal(rules({ max_annual_amount: 40000 }), 50000, 39000, 0),
  null,
);

/* ── reading the bag ───────────────────────────────────────────────────── */

eq('an empty bag is no rules', parseConcessionRules({}), DEFAULT_CONCESSION_RULES);
eq('a missing bag is no rules', parseConcessionRules(undefined), DEFAULT_CONCESSION_RULES);
eq('rubbish is no rules', parseConcessionRules({ concession_rules: 'yes' }), DEFAULT_CONCESSION_RULES);
// The move out of General (0350). A school's cap must survive a row the
// migration has not reached, because the alternative reading is "no cap".
eq(
  'a pre-0350 cap is still read',
  parseConcessionRules({ general: { max_concessions: 3 } }).max_count,
  3,
);
eq(
  'the new bag wins over the old key',
  parseConcessionRules({
    general: { max_concessions: 3 },
    concession_rules: { max_count: 1 },
  }).max_count,
  1,
);
eq(
  'a zero in the new bag is a real answer, not a missing one',
  parseConcessionRules({
    general: { max_concessions: 3 },
    concession_rules: { max_count: 0 },
  }).max_count,
  0,
);
eq(
  'an unknown mode reads as refuse',
  parseConcessionRules({ concession_rules: { over_count: 'whatever' } }).over_count,
  'refuse',
);
eq(
  'a percentage over 100 is clamped',
  parseConcessionRules({ concession_rules: { max_annual_percent: 400 } }).max_annual_percent,
  100,
);
eq(
  'a negative ceiling reads as none',
  parseConcessionRules({ concession_rules: { max_line_amount: -5 } }).max_line_amount,
  0,
);
eq(
  'a rupee ceiling keeps its paise',
  parseConcessionRules({ concession_rules: { max_annual_amount: 4999.5 } }).max_annual_amount,
  4999.5,
);

eq('no rules describes as nothing', describeConcessionRules(DEFAULT_CONCESSION_RULES), []);
eq(
  'every rule set describes as three sentences',
  describeConcessionRules(
    rules({
      max_count: 2,
      over_count: 'best',
      max_annual_percent: 60,
      max_line_percent: 80,
    }),
  ).length,
  3,
);

const fine = (o: Record<string, unknown>) =>
  ({
    id: 'f', school_id: 's', name: 'Late', fine_type: 'fixed', value: 0, grace_days: 0,
    is_active: true, max_amount: null, effective_from: null,
    mapping_mode: 'fee_type', fine_kind: 'late', slab_mode: 'applicable',
    archived_at: null, archived_by: null,
    created_at: '', ...o,
  }) as never;

const slab = (from: number, to: number | null, type: string, value: number) =>
  ({ id: `s${from}`, school_id: 's', fine_id: 'f', from_day: from, to_day: to,
     slab_type: type, value, created_at: '' }) as never;

const head = (fineId: string, feeTypeId: string) =>
  ({ id: `${fineId}:${feeTypeId}`, school_id: 's', fine_id: fineId,
     fee_type_id: feeTypeId, created_at: '' }) as never;

const target = (fineId: string, classId: string, installmentId: string | null) =>
  ({ id: `${fineId}:${classId}:${installmentId ?? '*'}`, school_id: 's', fine_id: fineId,
     academic_session_id: 'y', class_id: classId, installment_id: installmentId,
     created_at: '' }) as never;

console.log('\nLate fees');
eq('nothing outstanding, no fine', lateFeeFor(fine({ value: 50 }), '2026-01-01', 0, '2026-08-12'), 0);
eq('no due date, no fine', lateFeeFor(fine({ value: 50 }), null, 500, '2026-08-12'), 0);
eq('not yet due, no fine', lateFeeFor(fine({ value: 50 }), '2026-09-01', 500, '2026-08-12'), 0);
eq('due today is not late', lateFeeFor(fine({ value: 50 }), '2026-08-12', 500, '2026-08-12'), 0);
eq('fixed, one day late', lateFeeFor(fine({ value: 50 }), '2026-08-11', 500, '2026-08-12'), 50);
eq('a fixed fine does not grow', lateFeeFor(fine({ value: 50 }), '2026-01-01', 500, '2026-08-12'), 50);
eq('daily: ten days at ten', lateFeeFor(fine({ fine_type: 'daily', value: 10 }), '2026-08-02', 500, '2026-08-12'), 100);
eq('grace delays the start, not the rate', lateFeeFor(fine({ fine_type: 'daily', value: 10, grace_days: 5 }), '2026-08-02', 500, '2026-08-12'), 50);
eq('inside grace, nothing', lateFeeFor(fine({ fine_type: 'daily', value: 10, grace_days: 30 }), '2026-08-02', 500, '2026-08-12'), 0);
eq('the cap holds', lateFeeFor(fine({ fine_type: 'daily', value: 10, max_amount: 60 }), '2026-08-02', 500, '2026-08-12'), 60);
eq('percent is of what is still open', lateFeeFor(fine({ fine_type: 'percent', value: 2 }), '2026-08-01', 500, '2026-08-12'), 10);
// A rule introduced in November must not invent arrears going back to July.
eq('effective_from excludes older dues', lateFeeFor(fine({ value: 50, effective_from: '2026-08-01' }), '2026-07-10', 500, '2026-08-12'), 0);
eq('effective_from includes newer dues', lateFeeFor(fine({ value: 50, effective_from: '2026-08-01' }), '2026-08-05', 500, '2026-08-12'), 50);

/* -------------------------------------------------------------------------- */
/* 0178 — how a fine climbs, and 0179 — how its slab table is read            */
/* -------------------------------------------------------------------------- */
console.log('\nClimbing fines (0178, 0179)');

eq('days late are counted from the due date',
   daysLate('2026-08-02', 0, '2026-08-12'), 10);
eq('grace moves the start, so the count starts later',
   daysLate('2026-08-02', 5, '2026-08-12'), 5);
eq('inside the grace period nothing is late',
   daysLate('2026-08-02', 30, '2026-08-12'), 0);

// Half a per cent a day on ₹20,000, ten days late.
eq('percent per day is off what is open, per day',
   lateFeeFor(fine({ fine_type: 'daily_percent', value: 0.5 }), '2026-08-02', 20000, '2026-08-12'),
   1000);
eq('percent per day respects the ceiling',
   lateFeeFor(fine({ fine_type: 'daily_percent', value: 0.5, max_amount: 400 }),
              '2026-08-02', 20000, '2026-08-12'),
   400);

/* -- The two readings of a slab table (0179) ------------------------------ */
//
// "₹300 for days 1–30, ₹600 for 31–60." A payment 31 days late costs ₹600 if
// only the band it lands in is charged, and ₹900 if every band it passed
// through is. Both are in use; the rule says which, and getting it wrong is
// three hundred rupees on a real bill.
const flat = [slab(1, 30, 'fixed', 300), slab(31, 60, 'fixed', 600)];
const applicable = fine({ fine_type: 'slab', slab_mode: 'applicable' });
const cumulative = fine({ fine_type: 'slab', slab_mode: 'cumulative' });

eq('applicable: one day late is the first band',
   lateFeeFor(applicable, '2026-08-01', 5000, '2026-08-02', { slabs: flat }), 300);
eq('applicable: fifteen days is still the first band',
   lateFeeFor(applicable, '2026-08-01', 5000, '2026-08-16', { slabs: flat }), 300);
eq('applicable: thirty-one days is the second band, and ONLY the second',
   lateFeeFor(applicable, '2026-08-01', 5000, '2026-09-01', { slabs: flat }), 600);
eq('applicable: forty-five days is the same band, so the same figure',
   lateFeeFor(applicable, '2026-08-01', 5000, '2026-09-15', { slabs: flat }), 600);
eq('applicable: past the last band, nothing — the table says nothing about day 90',
   lateFeeFor(applicable, '2026-08-01', 5000, '2026-10-30', { slabs: flat }), 0);
eq('cumulative: thirty-one days owes both bands',
   lateFeeFor(cumulative, '2026-08-01', 5000, '2026-09-01', { slabs: flat }), 900);

// ₹10 a day for the first week, ₹20 a day after it. Read cumulatively — which
// is what a table of daily rates means — a fortnight is 7×10 + 7×20, NOT
// 14×20, which would overcharge the families who are latest.
const bands = [slab(1, 7, 'daily', 10), slab(8, null, 'daily', 20)];
eq('cumulative: each band charges its own days',
   lateFeeFor(fine({ fine_type: 'slab', slab_mode: 'cumulative' }),
              '2026-08-01', 5000, '2026-08-15', { slabs: bands }),
   210);
eq('applicable: the band the delay lands in charges the whole delay',
   lateFeeFor(fine({ fine_type: 'slab' }), '2026-08-01', 5000, '2026-08-15', { slabs: bands }),
   280);
eq('cumulative: only the bands reached are charged',
   lateFeeFor(fine({ fine_type: 'slab', slab_mode: 'cumulative' }),
              '2026-08-01', 5000, '2026-08-04', { slabs: bands }),
   30);
eq('a slab table with no bands charges nothing rather than falling back',
   lateFeeFor(fine({ fine_type: 'slab', value: 500 }), '2026-08-01', 5000, '2026-08-15'),
   0);
eq('a flat band charges once however long it is stood in',
   lateFeeFor(fine({ fine_type: 'slab' }), '2026-08-01', 5000, '2026-09-30',
              { slabs: [slab(1, null, 'fixed', 250)] }),
   250);
eq('a percentage band is of what is open',
   lateFeeFor(fine({ fine_type: 'slab' }), '2026-08-01', 5000, '2026-08-15',
              { slabs: [slab(1, null, 'percent', 2)] }),
   100);
eq('the fine’s own ceiling caps the whole slab table',
   lateFeeFor(fine({ fine_type: 'slab', max_amount: 150, slab_mode: 'cumulative' }),
              '2026-08-01', 5000, '2026-08-15', { slabs: bands }),
   150);

console.log('\nWho is spared (0178 settings)');
eq('a child admitted after the due date was never late for it',
   lateFeeFor(fine({ value: 50 }), '2026-07-10', 500, '2026-08-12', { joinedOn: '2026-08-01' }),
   0);
eq('a child admitted before it is charged as usual',
   lateFeeFor(fine({ value: 50 }), '2026-07-10', 500, '2026-08-12', { joinedOn: '2026-06-01' }),
   50);
eq('a part payment stops the fine when the school asks for that',
   lateFeeFor(fine({ fine_type: 'daily', value: 10 }), '2026-08-02', 500, '2026-08-12',
              { paid: 200, stopWhenPartlyPaid: true }),
   0);
eq('and does not when it does not',
   lateFeeFor(fine({ fine_type: 'daily', value: 10 }), '2026-08-02', 500, '2026-08-12',
              { paid: 200 }),
   100);

/* -------------------------------------------------------------------------- */
/* 0181 — which date the fine counts from                                     */
/* -------------------------------------------------------------------------- */
console.log('\nWhich date the fine counts from (0181)');

const dateRule = (o: Record<string, unknown>) =>
  ({ id: 'd', school_id: 's', fee_type_id: 'T', mode: 'offset', offset_days: null,
     day_of_month: null, fixed_date: null, created_at: '', updated_at: '', ...o }) as never;

// No rule is the instalment's own date — what every school did before the
// setting existed, and what a school that never opens it goes on doing.
eq('no rule leaves the due date alone', fineStartsOn('2026-06-10', null), '2026-06-10');
eq('and a missing one does too', fineStartsOn('2026-06-10', undefined), '2026-06-10');
eq('an unscheduled line has no date to move', fineStartsOn(null, dateRule({ offset_days: 14 })), null);

eq('an offset moves it forward',
   fineStartsOn('2026-06-10', dateRule({ offset_days: 14 })), '2026-06-24');
eq('across a month boundary',
   fineStartsOn('2026-06-25', dateRule({ offset_days: 14 })), '2026-07-09');
// A school whose bill is dated the 10th but whose rule is "pay by the 5th".
eq('a negative offset starts the penalty earlier',
   fineStartsOn('2026-06-10', dateRule({ offset_days: -5 })), '2026-06-05');

eq('a day of the month, in the month it fell due',
   fineStartsOn('2026-06-10', dateRule({ mode: 'day_of_month', day_of_month: 28 })),
   '2026-06-28');
eq('and before the due date if that is what it says',
   fineStartsOn('2026-06-25', dateRule({ mode: 'day_of_month', day_of_month: 5 })),
   '2026-06-05');
// "The 31st" means month end. Rolling over would land in MARCH and spare the
// very families the rule was written about.
eq('the 31st of February is the 28th, not the 3rd of March',
   fineStartsOn('2026-02-14', dateRule({ mode: 'day_of_month', day_of_month: 31 })),
   '2026-02-28');
eq('and the 29th in a leap year',
   fineStartsOn('2024-02-14', dateRule({ mode: 'day_of_month', day_of_month: 31 })),
   '2024-02-29');

eq('a fixed date is the same whatever the instalment',
   fineStartsOn('2026-06-10', dateRule({ mode: 'fixed', fixed_date: '2026-07-01' })),
   '2026-07-01');
eq('a fixed rule with no date falls back rather than computing nothing',
   fineStartsOn('2026-06-10', dateRule({ mode: 'fixed', fixed_date: null })),
   '2026-06-10');

// The whole point: the fine moves, the bill does not. A ₹10-a-day rule on a
// bill due the 10th, read on the 24th, is 14 days — or none at all if the head
// is not chased until month end.
eq('a moved start date is what the fine actually counts from',
   lateFeeFor(fine({ fine_type: 'daily', value: 10 }),
              fineStartsOn('2026-06-10', dateRule({ offset_days: 14 })), 5000, '2026-06-24'),
   0);
eq('and without the override the same bill is a fortnight late',
   lateFeeFor(fine({ fine_type: 'daily', value: 10 }), '2026-06-10', 5000, '2026-06-24'),
   140);

console.log('\nThe ceiling on one family');
// Spent oldest debt first: the earliest line carries the penalty and the later
// ones show nothing, so a clerk settling line by line cannot collect past it.
eq('the cap is spent in order', capStudentFines([300, 300, 300], 500), [300, 200, 0]);
eq('no cap changes nothing', capStudentFines([300, 300], 0), [300, 300]);
eq('a cap larger than the total changes nothing', capStudentFines([100, 100], 999), [100, 100]);

console.log('\nWhich fines reach a line');
const blanket = fine({ id: 'blanket' });
const tuition = fine({ id: 'tuition' });
const transport = fine({ id: 'transport' });
const inactive = fine({ id: 'off', is_active: false });
const retired = fine({ id: 'gone', archived_at: '2026-01-01' });
const headLine = { classId: null, feeTypeId: 'T', installmentId: 'i1' };

// The heads are a list now (0180). NO ROWS for a rule is the blanket rule —
// the statement the old nullable column made as null.
const headMap = [head('tuition', 'T'), head('transport', 'B')];

eq(
  'the blanket rule and its own, not another head’s',
  finesForLine([blanket, tuition, transport, inactive], [], headLine, headMap).map((f) => f.id),
  ['blanket', 'tuition'],
);
eq('an inactive fine never applies', finesForLine([inactive], [], headLine).length, 0);
eq('a retired fine never applies', finesForLine([retired], [], headLine).length, 0);

/* -- A rule may name SEVERAL heads (0180) -------------------------------- */
//
// "We fine late tuition and late transport, and not late hostel." One rule,
// one amount, one grace period — which took two rules kept in step by hand
// before the head became a list.
const twoHeads = fine({ id: 'two' });
const pair = [head('two', 'T'), head('two', 'B')];

eq('a rule naming two heads reaches the first',
   finesForLine([twoHeads], [], { classId: null, feeTypeId: 'T', installmentId: null }, pair)
     .map((f) => f.id),
   ['two']);
eq('and the second',
   finesForLine([twoHeads], [], { classId: null, feeTypeId: 'B', installmentId: null }, pair)
     .map((f) => f.id),
   ['two']);
eq('and not the head it left out',
   finesForLine([twoHeads], [], { classId: null, feeTypeId: 'H', installmentId: null }, pair).length,
   0);
eq('a rule naming no head at all still reaches every one of them',
   finesForLine([blanket], [], { classId: null, feeTypeId: 'H', installmentId: null }, pair)
     .map((f) => f.id),
   ['blanket']);

// The head list narrows a MAPPED rule too, and the narrowing runs first — a
// rule that does not reach this head must not consume the line and block the
// rule that does.
const mapped = fine({ id: 'mapped', mapping_mode: 'installment' });
const mappedHeads = [head('mapped', 'T')];
const mappedTargets = [target('mapped', 'VIII', 'i1')];

eq('an instalment rule that names a head charges it on that line',
   finesForLine([mapped, blanket], mappedTargets,
                { classId: 'VIII', feeTypeId: 'T', installmentId: 'i1' }, mappedHeads)
     .map((f) => f.id),
   ['mapped']);
eq('and leaves the other heads on that line to the blanket rule',
   finesForLine([mapped, blanket], mappedTargets,
                { classId: 'VIII', feeTypeId: 'B', installmentId: 'i1' }, mappedHeads)
     .map((f) => f.id),
   ['blanket']);

// A bounce fine is charged by a bank returning a cheque, not by a due date.
// Letting one through here would add its figure to every overdue line in the
// school — the loudest possible way to be wrong.
const bounceRule = fine({ id: 'bounce', fine_kind: 'cheque_bounce', value: 500 });
eq('a cheque bounce fine is never charged for being late',
   finesForLine([bounceRule, blanket], [], headLine).map((f) => f.id),
   ['blanket']);
eq('and not even when it is the only rule there is',
   finesForLine([bounceRule], [], headLine).length, 0);

// One line, one answer. A rule that names this exact instalment takes the line
// alone — the head-mapped rules do not also pile on top, or a family would be
// told two penalties for one late payment.
const byLine = fine({ id: 'byLine', mapping_mode: 'installment' });
const byClass = fine({ id: 'byClass', mapping_mode: 'class' });
const inVIII = { classId: 'VIII', feeTypeId: 'T', installmentId: 'i1' };

eq(
  'a rule naming the instalment takes it alone',
  finesForLine([blanket, tuition, byLine, byClass],
               [target('byLine', 'VIII', 'i1'), target('byClass', 'VIII', null)],
               inVIII).map((f) => f.id),
  ['byLine'],
);
eq(
  'a class rule takes lines the instalment rules do not name',
  finesForLine([blanket, byLine, byClass],
               [target('byLine', 'VIII', 'i1'), target('byClass', 'VIII', null)],
               { classId: 'VIII', feeTypeId: 'T', installmentId: 'i2' }).map((f) => f.id),
  ['byClass'],
);
eq(
  'a class nobody has mapped falls back to the head rules, not to nothing',
  finesForLine([blanket, byLine], [target('byLine', 'VIII', 'i1')],
               { classId: 'IX', feeTypeId: 'T', installmentId: 'i1' }).map((f) => f.id),
  ['blanket'],
);
eq(
  'another class’s target does not reach this one',
  finesForLine([byLine], [target('byLine', 'VIII', 'i1')],
               { classId: 'IX', feeTypeId: 'T', installmentId: 'i1' }).length,
  0,
);

/* -------------------------------------------------------------------------- */
/* A fine that differs by class — 0494                                        */
/*                                                                            */
/* The sentence: "ten rupees a day for the seniors, five for the primary, and */
/* we don't fine LKG at all." Until 0494 that meant three rules that were the */
/* same rule with a different number in it. These are the rules that make it  */
/* one, and every one of them decides what a family is charged.               */
/* -------------------------------------------------------------------------- */
console.log('\nWhat each class pays (0494)');

const rate = (fineId: string, classId: string, o: Record<string, unknown> = {}) =>
  ({ id: `${fineId}:${classId}`, school_id: 's', fine_id: fineId,
     academic_session_id: 'y', class_id: classId,
     value: null, max_amount: null, is_exempt: false,
     created_at: '', updated_at: '', ...o }) as never;

const perDay = fine({ id: 'perDay', fine_type: 'daily', value: 10, max_amount: 500 });

eq('a class nobody has touched is charged the rule',
   classRateFor(perDay, [], 'VIII')?.value, 10);
eq('and so is a class with rows against OTHER classes',
   classRateFor(perDay, [rate('perDay', 'IX', { value: 5 })], 'VIII')?.value, 10);
eq('a line with no class at all is charged the rule',
   classRateFor(perDay, [rate('perDay', 'VIII', { value: 5 })], null)?.value, 10);

eq('a class with its own rate is charged that rate',
   classRateFor(perDay, [rate('perDay', 'VIII', { value: 5 })], 'VIII')?.value, 5);
eq('and keeps the rule’s ceiling, because a null inherits rather than uncaps',
   classRateFor(perDay, [rate('perDay', 'VIII', { value: 5 })], 'VIII')?.max_amount, 500);
eq('a class may move the ceiling alone',
   classRateFor(perDay, [rate('perDay', 'VIII', { max_amount: 200 })], 'VIII')?.max_amount, 200);
eq('and keep the rule’s rate while doing it',
   classRateFor(perDay, [rate('perDay', 'VIII', { max_amount: 200 })], 'VIII')?.value, 10);

// Zero is a rate. "We charge them nothing" and "this rule does not apply to
// them" print differently on a register and a school says both.
eq('a rate of nothing is a rate, not an absence',
   classRateFor(perDay, [rate('perDay', 'VIII', { value: 0 })], 'VIII')?.value, 0);
eq('a spared class is not charged at all',
   classRateFor(perDay, [rate('perDay', 'VIII', { is_exempt: true })], 'VIII'), null);

// The override has to reach the ENGINE, not merely the row, or the figure on
// the bill is the rule's.
eq('ten days at the class’s own five is fifty, not a hundred',
   lateFeeFor(classRateFor(perDay, [rate('perDay', 'VIII', { value: 5 })], 'VIII')!,
              '2026-08-02', 5000, '2026-08-12'),
   50);
eq('and the class’s own ceiling holds it',
   lateFeeFor(classRateFor(perDay, [rate('perDay', 'VIII', { max_amount: 60 })], 'VIII')!,
              '2026-08-02', 5000, '2026-08-12'),
   60);

// `finesForLine` is the one door every screen that prices a fine comes
// through, so the override has to be folded in there — a caller that had to
// remember would eventually not.
const classy = { classId: 'VIII', feeTypeId: 'T', installmentId: 'i1' };
eq('the door that every screen uses hands back the class’s figure',
   finesForLine([perDay], [], classy, [], [rate('perDay', 'VIII', { value: 5 })])
     .map((f) => f.value),
   [5]);
eq('and hands back nothing for a class the rule spares',
   finesForLine([perDay], [], classy, [], [rate('perDay', 'VIII', { is_exempt: true })]).length,
   0);

// The whole point of carving a class out of a BLANKET rule: there is no target
// row to remove, so the exemption is the only way to say it — and it must not
// leave the class falling through to some other head rule either.
eq('a class spared by the only blanket rule is charged nothing',
   finesForLine([blanket], [], { classId: 'LKG', feeTypeId: 'T', installmentId: null }, [],
                [rate('blanket', 'LKG', { is_exempt: true })]).length,
   0);
eq('while its neighbours go on being charged',
   finesForLine([blanket], [], { classId: 'UKG', feeTypeId: 'T', installmentId: null }, [],
                [rate('blanket', 'LKG', { is_exempt: true })]).map((f) => f.id),
   ['blanket']);

// A rate belongs to ONE rule. Two rules reaching the same class must not share
// an override, or correcting one would silently move the other.
eq('a rate written for one rule does not price another',
   finesForLine([perDay], [], classy, [], [rate('someOtherRule', 'VIII', { value: 5 })])
     .map((f) => f.value),
   [10]);

// Specificity still decides WHICH rule; the class decides what it costs.
eq('the targeted rule wins, and is charged at the class’s rate',
   finesForLine([blanket, byLine], [target('byLine', 'VIII', 'i1')], classy, [],
                [rate('byLine', 'VIII', { value: 7 }), rate('blanket', 'VIII', { value: 99 })])
     .map((f) => [f.id, f.value]),
   [['byLine', 7]]);

// No rates at all is every call written before 0494 existed.
eq('a call that passes no rates behaves exactly as it did',
   finesForLine([blanket], [], headLine).map((f) => f.id),
   ['blanket']);

console.log('\nSaying what a rule charges, in words');
const plain = (amount: number) => `Rs${amount}`;
eq('a flat fine', describeFineCharge(fine({ value: 50 }), plain), 'Rs50');
eq('a per-day fine', describeFineCharge(fine({ fine_type: 'daily', value: 10 }), plain),
   'Rs10 per day');
eq('a percentage', describeFineCharge(fine({ fine_type: 'percent', value: 2 }), plain),
   '2% of what is open');
eq('a percentage a day',
   describeFineCharge(fine({ fine_type: 'daily_percent', value: 0.5 }), plain),
   '0.5% of what is open, per day');
eq('a slab table is counted, not priced',
   describeFineCharge(fine({ fine_type: 'slab' }), plain, { slabCount: 3 }), '3 bands');
eq('one band reads as one band',
   describeFineCharge(fine({ fine_type: 'slab' }), plain, { slabCount: 1 }), '1 band');
eq('a ceiling is named', describeFineCeiling(fine({ max_amount: 500 }), plain),
   'Capped at Rs500');
// The one shape that reaches four figures on its own says so.
eq('an uncapped per-day rule is called out rather than left blank',
   describeFineCeiling(fine({ fine_type: 'daily', max_amount: null }), plain),
   'Uncapped — it never stops climbing');
eq('an uncapped flat fine is merely uncapped',
   describeFineCeiling(fine({ max_amount: null }), plain), 'Uncapped');

console.log('\nFine settings, read from a bag of anything');
eq('nothing configured is how the product behaved before the screen existed',
   parseFineSettings({}),
   { charge_on: 'fee_type', skip_before_joining: false, stop_when_partly_paid: false, student_cap: 0 });
eq('junk does not become a policy',
   parseFineSettings({ fine: { charge_on: 'whenever', student_cap: 'lots', skip_before_joining: 'yes' } }),
   { charge_on: 'fee_type', skip_before_joining: false, stop_when_partly_paid: false, student_cap: 0 });
eq('a negative ceiling is no ceiling',
   parseFineSettings({ fine: { student_cap: -50 } }).student_cap, 0);
eq('what was saved is what is read',
   parseFineSettings({ fine: { charge_on: 'installment', stop_when_partly_paid: true, student_cap: 2000 } }),
   { charge_on: 'installment', skip_before_joining: false, stop_when_partly_paid: true, student_cap: 2000 });

console.log('\nCopying a price list with an uplift');
eq('no change means no change', upliftAmount(1200, 0), 1200);
eq('five per cent up', upliftAmount(1200, 5), 1260);
eq('rounds to whole rupees', upliftAmount(1250, 5), 1313);
eq('rounds down as readily as up', upliftAmount(1210, 5), 1271);
eq('down is allowed', upliftAmount(1000, -10), 900);
// Not a refund — a mistake that would credit every family in the class.
eq('never negative', upliftAmount(1000, -150), 0);
eq('zero stays zero', upliftAmount(0, 25), 0);
eq('a junk amount is nothing, not NaN', upliftAmount(undefined, 10), 0);
eq('a junk percentage leaves the price alone', upliftAmount(500, Number.NaN), 500);


console.log('\nSplitting an annual price across a plan');
const split = (amount: unknown, count: number, weights?: number[]) =>
  splitAcrossInstallments(amount, count, weights).join(',');
eq('an even year divides evenly', split(24000, 4), '6000,6000,6000,6000');
eq('one instalment takes the lot', split(24000, 1), '24000');
// Somebody must be charged the odd rupee, and the school reconciles the
// opening term against the published figure.
eq('the remainder lands on the first', split(25000, 4), '6250,6250,6250,6250');
eq('an indivisible total rounds forward', split(1000, 3), '334,333,333');
eq('two rupees over goes to the first two', split(10001, 3), '3334,3334,3333');
eq('monthly plans divide too', split(12000, 12), '1000,1000,1000,1000,1000,1000,1000,1000,1000,1000,1000,1000');
eq('nothing splits to nothing', split(0, 4), '0,0,0,0');
eq('no plan is no prices', split(24000, 0), '');
// A negative price is not a refund; it is a mistake that would credit a class.
eq('never negative', split(-500, 2), '0,0');
eq('a junk amount is nothing, not NaN', split(undefined, 2), '0,0');
eq('paise are rounded before they are divided', split(1000.6, 2), '501,500');
// A school that bills half the year up front says so in weights.
eq('weights price an uneven plan', split(24000, 3, [2, 1, 1]), '12000,6000,6000');
eq('weights carry their own remainder', split(1000, 3, [2, 1, 1]), '500,250,250');
eq('all-zero weights mean an even split', split(1200, 3, [0, 0, 0]), '400,400,400');
// Every split must still add up to what the school agreed — the one property
// that matters, checked across a spread of awkward totals.
for (const total of [1, 7, 999, 25000, 123457]) {
  for (const parts of [1, 2, 3, 4, 7, 12]) {
    eq(
      `${total} over ${parts} still totals ${total}`,
      splitAcrossInstallments(total, parts).reduce((sum, value) => sum + value, 0),
      total,
    );
  }
}


/* -------------------------------------------------------------------------- */
/* Fee and fine consumption — Fee Settings → Global                           */
/*                                                                            */
/* The example the settings screen prints is generated by this same function,  */
/* so a school reading "₹100 to fine, ₹900 to dues" is reading what will       */
/* actually happen rather than prose somebody typed once.                      */
/* -------------------------------------------------------------------------- */
console.log('\nFee and fine consumption');

const one = [{ due: 1000, fine: 100 }];

eq('fee first: 1000 clears the dues and leaves the fine open',
   distribute(1000, one, 'fee_first'), [{ fee: 1000, fine: 0 }]);
eq('fine first: 100 clears the fine, 900 goes to dues',
   distribute(1000, one, 'fine_first'), [{ fee: 900, fine: 100 }]);
eq('enough for both settles both, either way',
   distribute(1100, one, 'fine_first'), [{ fee: 1000, fine: 100 }]);
eq('nothing offered allocates nothing',
   distribute(0, one, 'fee_first'), [{ fee: 0, fine: 0 }]);
// More than is owed must not over-allocate: the surplus is unattributed money,
// which the fee card already has a name and a rule for.
eq('a surplus is not forced onto the line',
   distribute(5000, one, 'fee_first'), [{ fee: 1000, fine: 100 }]);

const two = [{ due: 500, fine: 50 }, { due: 800, fine: 0 }];
eq('lines are consumed in order, the first exhausted before the second',
   distribute(700, two, 'fee_first'), [{ fee: 500, fine: 50 }, { fee: 150, fine: 0 }]);
eq('and the order within a line does not change the total taken',
   distribute(700, two, 'fine_first'), [{ fee: 500, fine: 50 }, { fee: 150, fine: 0 }]);

console.log('\nChallan admission numbers');
eq('padded to width', padAdmissionNo('7', 6), '000007');
eq('already long enough is left alone', padAdmissionNo('3276', 4), '3276');
eq('longer than the width is never truncated', padAdmissionNo('1234567', 4), '1234567');
// 2024/117 is a different SHAPE, not a short number. Zero-padding it would
// produce a value that matches nothing on the bank's side.
eq('a non-numeric admission number is left exactly as it is',
   padAdmissionNo('2024/117', 10), '2024/117');
eq('width zero is off', padAdmissionNo('7', 0), '7');

console.log('\nAddresses');
eq('empty parts are dropped rather than printed as commas',
   joinAddress({ addr_line1: '12 Mount Rd', addr_line2: '', city: 'Chennai', pincode: '600002' }),
   '12 Mount Rd, Chennai, 600002');
eq('nothing at all is an empty string, not "undefined"', joinAddress(null), '');

/* -------------------------------------------------------------------------- */
/**
 * What the forms refuse.
 *
 * These are arithmetic rules as much as the ones above — "the lines cannot
 * exceed the total", "a percentage cannot exceed a hundred" — and they belong
 * here for the same reason those do: they fail quietly. A form that accepts a
 * 500% fine does not error, it charges every overdue family five times their
 * instalment, on every screen, consistently.
 */
console.log('\nWhat the forms refuse');

type Checkable = { safeParse(value: unknown): { success: boolean } };
const rejects = (label: string, schema: Checkable, value: unknown) =>
  eq(label, schema.safeParse(value).success, false);
const accepts = (label: string, schema: Checkable, value: unknown) =>
  eq(label, schema.safeParse(value).success, true);

const fineRule = (over: Record<string, unknown>) => ({
  name: 'Late fee',
  fine_type: 'fixed',
  value: 50,
  grace_days: 0,
  is_active: true,
  ...over,
});

accepts('a fixed fine of 500 rupees', feeFineSchema, fineRule({ value: 500 }));
rejects(
  'a PERCENT fine of 500 — it would multiply the instalment, not penalise it',
  feeFineSchema,
  fineRule({ fine_type: 'percent', value: 500 }),
);
accepts('a percent fine of 100, the ceiling', feeFineSchema,
  fineRule({ fine_type: 'percent', value: 100 }));
rejects('a negative fine', feeFineSchema, fineRule({ value: -1 }));
rejects('money with three decimal places', feeFineSchema, fineRule({ value: 10.005 }));
accepts('money with two', feeFineSchema, fineRule({ value: 10.05 }));
rejects('a mistyped effective date', feeFineSchema, fineRule({ effective_from: '12-03-2026' }));
accepts('a real one', feeFineSchema, fineRule({ effective_from: '2026-03-12' }));
rejects('a ceiling below the fine it caps', feeFineSchema,
  fineRule({ value: 500, max_amount: 100 }));

/* -- A blank ceiling is no ceiling, NOT a ceiling of nothing -------------- */
//
// `money()` is built on `z.coerce.number()` and `Number('')` is 0. With the
// numeric branch first in the union, an empty ceiling field parsed to ZERO,
// `saveFine` stored the zero, and `lateFeeFor` then applied `Math.min(raw, 0)`
// — so every rule created with the ceiling left blank charged nothing, on
// every screen, while reading as fully configured. Branch order is the whole
// fix, and this is the test that keeps it in order.
eq('a blank ceiling survives as blank, not as zero',
   feeFineSchema.safeParse(fineRule({ max_amount: '' })).data?.max_amount, '');
eq('and a null one survives as null',
   feeFineSchema.safeParse(fineRule({ max_amount: null })).data?.max_amount, null);
eq('a real ceiling is still a number',
   feeFineSchema.safeParse(fineRule({ value: 50, max_amount: '500' })).data?.max_amount, 500);

/* -- One class's rate, as the editor sends it (0494) ---------------------- */
const RATE_CLASS = '00000000-0000-4000-8000-0000000000c1';
const classRate = (over: Record<string, unknown>) =>
  ({ classId: RATE_CLASS, value: '', max_amount: '', is_exempt: false, ...over });

accepts('a class given its own rate', fineClassRateSchema, classRate({ value: '5' }));
accepts('a class given only a ceiling', fineClassRateSchema, classRate({ max_amount: '1500' }));
accepts('a class spared outright', fineClassRateSchema, classRate({ is_exempt: true }));
// Zero is a rate a school may mean; blank is not.
accepts('a rate of nothing, which is a rate', fineClassRateSchema, classRate({ value: '0' }));
eq('and it survives as zero rather than as blank',
   fineClassRateSchema.safeParse(classRate({ value: '0' })).data?.value, 0);
eq('while a blank rate survives as blank, so it can inherit',
   fineClassRateSchema.safeParse(classRate({ max_amount: '1500' })).data?.value, '');
rejects('a row that says nothing at all', fineClassRateSchema, classRate({}));
rejects('a spared class that is also given a rate', fineClassRateSchema,
  classRate({ value: '5', is_exempt: true }));
rejects('a spared class that is also given a ceiling', fineClassRateSchema,
  classRate({ max_amount: '1500', is_exempt: true }));
rejects('a negative rate', fineClassRateSchema, classRate({ value: '-5' }));

const HEAD = '00000000-0000-4000-8000-000000000001';
const line = (amount: number, fine_amount = 0) => ({
  fee_type_id: HEAD,
  installment_id: null,
  amount,
  fine_amount,
});
const receipt = (over: Record<string, unknown>) => ({
  student_id: '00000000-0000-4000-8000-000000000002',
  amount: 1000,
  fee_for: 'Tuition',
  payment_mode: 'cash',
  allocations: [],
  ...over,
});

accepts('lines adding up to the receipt exactly', studentFeeReceiptSchema,
  receipt({ allocations: [line(600), line(400)] }));
accepts('lines adding up to less — a part payment', studentFeeReceiptSchema,
  receipt({ allocations: [line(600)] }));
rejects('lines adding up to more than was collected', studentFeeReceiptSchema,
  receipt({ allocations: [line(600), line(500)] }));
rejects('a fine that pushes the lines past the total', studentFeeReceiptSchema,
  receipt({ allocations: [line(1000, 50)] }));
// The float trap the rule is written in paise to avoid: 0.1 * 3 is
// 0.30000000000000004, and a naive `<=` rejects lines that add up exactly.
accepts('lines summing to the total in awkward thirds', studentFeeReceiptSchema,
  receipt({ amount: 0.3, allocations: [line(0.1), line(0.1), line(0.1)] }));

const refundLine = (amount: number) => ({ fee_type_id: HEAD, installment_id: null, amount });
const refund = (over: Record<string, unknown>) => ({
  receipt_id: '00000000-0000-4000-8000-000000000003',
  amount: 500,
  reason: 'Left the school in November',
  mode: 'cash',
  allocations: [],
  ...over,
});

accepts('a refund whose lines match it', feeRefundSchema,
  refund({ allocations: [refundLine(500)] }));
rejects('a refund reopening more than it returns', feeRefundSchema,
  refund({ allocations: [refundLine(900)] }));

/* -------------------------------------------------------------------------- */
/* Raising an adhoc charge — migration 0271                                    */
/*                                                                            */
/* This is the only line on a bill no price list produced, so the form is the  */
/* only thing between a typo and a demand made on a family. The ceiling is NOT */
/* checked here on purpose — it lives on the head, and the action reads it —   */
/* so what this section pins is everything the schema alone can decide.        */
/* -------------------------------------------------------------------------- */
console.log('\nAdhoc charges');

const STUDENT = '00000000-0000-4000-8000-000000000004';
const SESSION = '00000000-0000-4000-8000-000000000005';
const charge = (over: Record<string, unknown> = {}) => ({
  fee_type_id: HEAD,
  academic_session_id: SESSION,
  student_ids: [STUDENT],
  amount: 500,
  reason: 'Broke a classroom window',
  ...over,
});

accepts('one child, one figure, one reason', adhocChargeSchema, charge());
accepts('a batch — one decision, several children', adhocChargeSchema,
  charge({ student_ids: [STUDENT, '00000000-0000-4000-8000-000000000006'] }));
rejects('nobody selected', adhocChargeSchema, charge({ student_ids: [] }));
// A charge of nothing is not a charge; it is a line on a bill that explains
// nothing and settles nothing.
rejects('a charge of zero', adhocChargeSchema, charge({ amount: 0 }));
rejects('a negative charge', adhocChargeSchema, charge({ amount: -100 }));
rejects('money below the paisa', adhocChargeSchema, charge({ amount: 12.345 }));
// The reason IS the line's name on the bill. "x" explains nothing three months
// later, which is exactly when it is asked about.
rejects('a reason too short to explain anything', adhocChargeSchema, charge({ reason: 'x' }));
rejects('no reason at all', adhocChargeSchema, charge({ reason: '   ' }));
accepts('a due date after the day it was raised', adhocChargeSchema,
  charge({ charged_on: '2026-08-14', due_on: '2026-08-31' }));
accepts('due the same day it was raised', adhocChargeSchema,
  charge({ charged_on: '2026-08-14', due_on: '2026-08-14' }));
rejects('due before it was raised', adhocChargeSchema,
  charge({ charged_on: '2026-08-14', due_on: '2026-08-01' }));
// Blank is not a bad date: no `charged_on` means today, and no `due_on` means
// payable on sight — which is what a charge slip handed over at the office is.
accepts('neither date given', adhocChargeSchema, charge({ charged_on: '', due_on: '' }));
// The ceiling is the head's, read on the server. A schema that enforced a copy
// of it would be enforcing whatever the page held when it was rendered.
accepts('a figure the schema cannot judge against a ceiling', adhocChargeSchema,
  charge({ amount: 9_999_999 }));

/* -------------------------------------------------------------------------- */
/* Which head reaches which child — migration 0188                            */
/*                                                                            */
/* The rule this section is written against: a head nobody has narrowed must   */
/* behave exactly as it did before 0188 existed. Every head in every school on */
/* the day that migration ran is in that state, so a regression here does not  */
/* break a new feature — it silently changes what every family is billed.      */
/* -------------------------------------------------------------------------- */
console.log('\nHead applicability');

const YEAR = { startsOn: '2026-04-01', endsOn: '2027-03-31' };

const feeHead = (o: Record<string, unknown> = {}) =>
  ({
    id: 'h', name: 'Tuition', nature: 'mandatory',
    applies_to_gender: null, effective_from: null, effective_to: null,
    is_active: true, archived_at: null,
    ...o,
  }) as never;

const child = (o: Record<string, unknown> = {}) =>
  ({
    gender: 'Male',
    categoryId: 'cat-general',
    joinedOn: '2020-06-01',
    // The ordinary case: a child the Admission module enrolled. The narrowing
    // this defaults past has its own block below.
    fromAdmission: true,
    ...o,
  }) as never;

const reaches = (h: unknown, c: unknown, cats?: Set<string>) =>
  headReaches(h as never, c as never, YEAR, cats).reaches;

// The state every pre-0188 head is in, from both ends.
eq('a head nobody narrowed reaches everybody', reaches(feeHead(), child()), true);
eq('…including a child with nothing filled in',
  reaches(feeHead(), child({ gender: null, categoryId: null, joinedOn: null })), true);

// Retired and switched off — 0126's two columns, which mean different things.
eq('a retired head charges nothing', reaches(feeHead({ archived_at: 'now' }), child()), false);
eq('a switched-off head charges nothing', reaches(feeHead({ is_active: false }), child()), false);

// Gender, matched across the spellings the students table actually holds.
const girls = feeHead({ applies_to_gender: 'female' });
eq('a girls-only head skips a boy', reaches(girls, child({ gender: 'Male' })), false);
eq('a girls-only head reaches a girl', reaches(girls, child({ gender: 'Female' })), true);
eq('…whatever case it was typed in', reaches(girls, child({ gender: 'FEMALE' })), true);
eq('…and with stray spacing', reaches(girls, child({ gender: ' female ' })), true);
// A blank gender is a record to complete, not a child correctly excluded, and
// the two are told apart by `gap` so only one reaches a fee card.
eq('a child with no gender is not charged a gendered head',
  reaches(girls, child({ gender: null })), false);
eq('…and that exclusion is reported as a gap',
  headReaches(girls, child({ gender: null }) as never, YEAR).gap, true);
eq('a boy skipped by a girls-only head is not a gap',
  headReaches(girls, child({ gender: 'Male' }) as never, YEAR).gap, false);

// Categories. No rows means every category — the convention from 0180.
const rte = new Set(['cat-rte']);
eq('a head naming no categories reaches every category',
  reaches(feeHead(), child(), new Set<string>()), true);
eq('a head naming no categories reaches an unallocated child',
  reaches(feeHead(), child({ categoryId: null }), undefined), true);
eq('a head naming RTE skips a General child', reaches(feeHead(), child(), rte), false);
eq('a head naming RTE reaches an RTE child',
  reaches(feeHead(), child({ categoryId: 'cat-rte' }), rte), true);
eq('an unallocated child is not charged a category-narrowed head',
  reaches(feeHead(), child({ categoryId: null }), rte), false);

eq('the category map treats no rows and no entry alike',
  headCategoryMap([{ fee_type_id: 'a', category_id: 'x' }]).get('b'), undefined);

// New admission — a label since 0044, a rule since 0188.
const joiners = feeHead({ nature: 'new_admission' });
eq('a new-admission head reaches a child who joined this year',
  reaches(joiners, child({ joinedOn: '2026-06-15' })), true);
eq('…on the first day of the session', reaches(joiners, child({ joinedOn: '2026-04-01' })), true);
eq('…and the last', reaches(joiners, child({ joinedOn: '2027-03-31' })), true);
eq('…but not a child who joined last year',
  reaches(joiners, child({ joinedOn: '2025-06-15' })), false);
eq('a child with no admission date is not charged it',
  reaches(joiners, child({ joinedOn: null })), false);
// An undated session cannot answer the question. Charging is the safe answer —
// refusing would drop a real fee over a missing setting — and the card says so.
eq('an undated session charges it and says why',
  headReaches(joiners, child({ joinedOn: '2019-01-01' }) as never,
    { startsOn: null, endsOn: null }).reaches, true);
eq('…reported as undecided rather than silently',
  headReaches(joiners, child() as never, { startsOn: null, endsOn: null }).undecided !== null,
  true);

// …and, since the admission narrowing, the head asks where they came from too.
// A record typed straight into the roll went through no admission at all, so an
// admission fee is charged for something that did not happen to them.
eq('a child added straight to the roll is not charged an admission fee',
  reaches(joiners, child({ joinedOn: '2026-06-15', fromAdmission: false })), false);
eq('…and one enrolled through Admissions is',
  reaches(joiners, child({ joinedOn: '2026-06-15', fromAdmission: true })), true);
// The order the two tests are asked in is the order the REASONS read in. A
// returning child fails on the date, and saying "not through Admissions" would
// be true, useless, and not the thing to fix.
eq('a returning child is refused on the date, not the route',
  headReaches(joiners, child({ joinedOn: '2025-06-15', fromAdmission: false }) as never, YEAR)
    .because?.includes('admitted in this session') ?? false,
  true);
// Not a gap: a child with no enquiry behind them is a complete record of an
// enrolment made another way, not a record somebody failed to fill in.
eq('being outside Admissions is not reported as a missing record',
  headReaches(joiners, child({ joinedOn: '2026-06-15', fromAdmission: false }) as never, YEAR).gap,
  false);
// Every other nature ignores the question entirely — a mandatory head does not
// care how a child was enrolled, and nor does an optional or an adhoc one.
eq('a mandatory head reaches a child who never went through Admissions',
  reaches(feeHead(), child({ fromAdmission: false })), true);

// The date window, at the CHILD level: does it overlap the year at all.
const october = feeHead({ effective_from: '2026-10-01' });
eq('a head starting mid-session still reaches the child', reaches(october, child()), true);
eq('a head whose window ended before the session does not',
  reaches(feeHead({ effective_to: '2026-03-31' }), child()), false);
eq('a head whose window starts after the session does not',
  reaches(feeHead({ effective_from: '2027-04-01' }), child()), false);
eq('a window touching the first day of the session counts',
  reaches(feeHead({ effective_to: '2026-04-01' }), child()), true);

// …and at the LINE level: which instalments it actually charges. This is the
// half that stops a bill losing history — tested against the instalment's own
// due date, never against today.
eq('no window charges every line', headChargesOn(feeHead(), '2026-05-10'), true);
eq('a line before the window is not charged', headChargesOn(october, '2026-09-30'), false);
eq('a line on the first day of the window is', headChargesOn(october, '2026-10-01'), true);
eq('a line after it is', headChargesOn(october, '2027-01-10'), true);
const autumn = feeHead({ effective_from: '2026-10-01', effective_to: '2026-12-31' });
eq('a closed window keeps the lines inside it', headChargesOn(autumn, '2026-11-01'), true);
eq('…and drops the ones after', headChargesOn(autumn, '2027-01-01'), false);
// The failure this shape exists to prevent: an October instalment must stay
// chargeable in January, when "today" is long past the window's end.
eq('a past instalment inside the window is still charged',
  headChargesOn(autumn, '2026-10-05'), true);
eq('an undated line is charged rather than guessed at',
  headChargesOn(autumn, null), true);

// What the screens print. Empty for a head that reaches everybody, so a grid of
// ordinary heads carries no noise.
eq('an unnarrowed head describes itself as nothing', describeHeadReach(feeHead()), []);
eq('a narrowed head names every narrowing',
  describeHeadReach(feeHead({ applies_to_gender: 'Female', nature: 'new_admission',
    effective_from: '2026-10-01', effective_to: '2026-12-31' }), ['RTE']),
  ['Girls only', 'RTE only', 'New admissions only', '2026-10-01 to 2026-12-31']);

/* -------------------------------------------------------------------------- */
/* Pro rata by joining date                                                   */
/*                                                                            */
/* The rule that re-bills a school if it is wrong, so it is checked from both */
/* ends: what it DOES to a mid-year joiner, and — far more important — every  */
/* case where it must do nothing at all.                                      */
/* -------------------------------------------------------------------------- */
console.log('\nPro rata — the cases where nothing must happen');

const PR_YEAR = { sessionStart: '2026-04-01', sessionEnd: '2027-03-31' } as const;
const PR_OCT = { start: '2026-10-01', end: '2026-10-31' } as const;
const PR_SEP = { start: '2026-09-01', end: '2026-09-30' } as const;

const share = (over: Partial<Parameters<typeof proRataFor>[0]> = {}) =>
  proRataFor({ basis: 'day', joinedOn: '2026-10-12', ...PR_YEAR, period: PR_OCT, ...over });

eq('off charges the whole line', proRate(2400, share({ basis: 'off' })), 2400);

// THE safety property. `date_of_admission` on a Grade 9 roll is the day they
// joined the school years ago; a rule that read it naively would zero out an
// entire year of arrears for every continuing student in the building.
eq('a student admitted before this session is never prorated',
  proRate(2400, share({ joinedOn: '2019-06-01' })), 2400);
eq('a student admitted ON the first day of the session is not prorated',
  proRate(2400, share({ joinedOn: '2026-04-01' })), 2400);
eq('a joining date after the session ends is a typo, and charges in full',
  proRate(2400, share({ joinedOn: '2027-09-01' })), 2400);

// Missing records charge IN FULL and say so. Silently reducing a bill over a
// blank field is the one outcome nobody can audit.
eq('no date of admission charges in full', proRate(2400, share({ joinedOn: null })), 2400);
eq('and says why', share({ joinedOn: null }).gap !== null, true);
eq('an undated session charges in full',
  proRate(2400, share({ sessionStart: null, sessionEnd: null })), 2400);
eq('a new-admission head is never split',
  proRate(2400, share({ isNewAdmissionHead: true })), 2400);

// The span is the instalment's own period, from the schedule the FEE TYPE is
// on — so two heads on two schedules split differently on the same joining
// date, which is the whole point of configuring two schedules.
console.log('\nPro rata — each head splits on its own schedule');
eq('a monthly head splits on the month',
  proRate(2400, share({ period: { start: '2026-10-01', end: '2026-10-31' } })), 1548);
eq('a quarterly head splits on the quarter',
  proRate(6000, share({ period: { start: '2026-10-01', end: '2026-12-31' } })), 5283);
eq('and the quarter that closed before they joined is not charged',
  proRate(6000, share({ period: { start: '2026-07-01', end: '2026-09-30' } })), 0);

// When a schedule was built without period dates the session stands in. The
// cost is stated rather than hidden: a periodless April line is charged at the
// YEAR's fraction instead of being dropped, because the session has not closed.
console.log('\nPro rata — a line with no period dates falls back to the session');
const noPeriod = { start: null, end: null } as const;
eq('the session is used as the span',
  proRate(2400, share({ period: noPeriod })), 1124);
eq('and the line says which span it used',
  share({ period: noPeriod }).note?.includes('academic session') ?? false, true);
eq('a periodless line is charged even for a month before they joined — the cost of the fallback',
  proRate(2400, share({ period: noPeriod })) > 0, true);
eq('whole-instalment basis still charges a periodless line in full',
  proRate(2400, share({ basis: 'period', period: noPeriod })), 2400);
eq('but an undated SESSION still charges in full, since there is nothing left to measure',
  proRate(2400, share({ period: noPeriod, sessionStart: null, sessionEnd: null })), 2400);

console.log('\nPro rata — what it does to a mid-year joiner');

// 12 Oct to 31 Oct inclusive is 20 days of a 31-day month. 2400 × 20/31 =
// 1548.387…, and a counter cannot take 38 paise.
eq('the joining month is split on days enrolled, inclusive of both ends',
  proRate(2400, share()), 1548);
eq('a month that closed before they arrived is not charged',
  proRate(2400, share({ period: PR_SEP })), 0);
eq('a month wholly after joining is charged in full',
  proRate(2400, share({ period: { start: '2026-11-01', end: '2026-11-30' } })), 2400);
eq('joining on the first day of a period charges the whole period',
  proRate(2400, share({ joinedOn: '2026-10-01' })), 2400);
eq('joining on the last day charges one day of it',
  proRate(2400, share({ joinedOn: '2026-10-31' })), 77);

console.log('\nPro rata — whole-instalment basis');

// The other convention: do not split, but still do not charge for months the
// school had not met the child.
eq('the joining instalment is charged in full',
  proRate(2400, share({ basis: 'period' })), 2400);
eq('but an earlier instalment is still not charged',
  proRate(2400, share({ basis: 'period', period: PR_SEP })), 0);

console.log('\nPro rata — it cannot invent money');
eq('a zero price stays zero', proRate(0, share()), 0);
eq('the result never exceeds the listed price',
  proRate(2400, share()) <= 2400, true);
eq('a full-year student is left byte-identical, not re-rounded',
  proRate(2399.5, share({ joinedOn: '2019-06-01' })), 2399.5);

/* -------------------------------------------------------------------------- */
/* Tax (0270)                                                                 */
/* -------------------------------------------------------------------------- */

/*
 * The rule this section exists for: turning the DISCLOSURE on must not move one
 * balance, and turning the CHARGE on must move every one of them. Those are the
 * two bases, and a school picks between them on a settings screen from a
 * sentence. If the arithmetic underneath disagrees with that sentence, every
 * screen agrees with every other screen and all of them are wrong — which is
 * the exact failure this whole file was written to catch.
 */
const taxRule: TaxSettings = { ...DEFAULT_TAX, enabled: true, percent: 5 };

console.log('\nTax — the price list is BEFORE tax');
eq('5% on 1000 is charged on top', taxOn(1000, 5, 'exclusive').tax, 50);
eq('and the family owes 1050', taxOn(1000, 5, 'exclusive').payable, 1050);
eq('the base is untouched', taxOn(1000, 5, 'exclusive').base, 1000);

console.log('\nTax — the price list ALREADY contains it');
eq('nobody owes a rupee more', taxOn(1000, 5, 'inclusive').payable, 1000);
eq('the fee underneath is 952.38', taxOn(1000, 5, 'inclusive').base, 952.38);
eq('and the tax inside is 47.62', taxOn(1000, 5, 'inclusive').tax, 47.62);
// Computed as a subtraction, not a second rounding: a bill whose column does
// not add to its own total is one an auditor sends back.
eq('base + tax is exactly the price',
  Math.round((taxOn(1000, 5, 'inclusive').base + taxOn(1000, 5, 'inclusive').tax) * 100) / 100,
  1000);

console.log('\nTax — it cannot invent a charge');
eq('a rate of zero charges nothing', taxOn(1000, 0, 'exclusive').payable, 1000);
eq('a zero-priced line is not taxed', taxOn(0, 18, 'exclusive').tax, 0);
eq('a nonsense rate charges nothing', taxOn(1000, Number.NaN, 'exclusive').tax, 0);
eq('a negative rate charges nothing', taxOn(1000, -5, 'exclusive').payable, 1000);

console.log('\nTax — what a head does about the rule');
eq('a head with no answer follows the school',
  rateForHead({ ...taxRule, percent: 18 }, { tax_mode: 'default', tax_percent: null }), 18);
eq('an exempt head is charged nothing',
  rateForHead({ ...taxRule, percent: 18 }, { tax_mode: 'exempt', tax_percent: null }), 0);
eq('and stays exempt when the school raises its rate',
  rateForHead({ ...taxRule, percent: 28 }, { tax_mode: 'exempt', tax_percent: null }), 0);
eq('a custom head uses its own rate',
  rateForHead({ ...taxRule, percent: 18 }, { tax_mode: 'custom', tax_percent: 5 }), 5);
// The editor's number box holds a string while it is being typed into.
eq('a rate arriving as a string is still a rate',
  rateForHead(taxRule, { tax_mode: 'custom', tax_percent: '12' }), 12);
// 0270 refuses this row, but an unreadable head must not quietly go untaxed.
eq('a custom head naming no rate falls back to the school rather than to zero',
  rateForHead({ ...taxRule, percent: 18 }, { tax_mode: 'custom', tax_percent: null }), 18);
eq('the master switch beats every head',
  rateForHead({ ...taxRule, enabled: false }, { tax_mode: 'custom', tax_percent: 5 }), 0);
eq('a head nobody narrowed follows the school', rateForHead(taxRule, null), 5);

console.log('\nTax — how it prints');
eq('one line names the school\u2019s own word', describeRate(taxRule, 5), 'GST 5%');
eq('a split names both halves',
  describeRate({ ...taxRule, split: 'cgst_sgst' }, 5), 'CGST 2.5% + SGST 2.5%');
eq('an untaxed line names nothing', describeRate(taxRule, 0), '');
// 47.62 does not halve into two equal paisa-clean figures. The second half
// absorbs the difference so the document adds up to itself.
const halves = taxComponents({ ...taxRule, split: 'cgst_sgst' }, 47.62, 5);
eq('the halves add back to exactly the tax charged',
  Math.round((halves[0].amount + halves[1].amount) * 100) / 100, 47.62);
eq('each half carries half the rate', [halves[0].percent, halves[1].percent], [2.5, 2.5]);
eq('nothing charged prints no component at all', taxComponents(taxRule, 0, 5).length, 0);

console.log('\nTax — a settings row written by something that is not the form');
eq('no row at all means no tax', parseTaxSettings(undefined).enabled, false);
eq('an empty object means no tax', parseTaxSettings({}).enabled, false);
eq('only a real boolean switches it on', parseTaxSettings({ enabled: 'yes' }).enabled, false);
eq('an impossible rate is clamped', parseTaxSettings({ percent: 900 }).percent, 100);
eq('a negative rate is clamped', parseTaxSettings({ percent: -4 }).percent, 0);
eq('an unknown basis falls back to the documented one',
  parseTaxSettings({ basis: 'nonsense' }).basis, 'exclusive');
eq('an unknown split falls back to one line',
  parseTaxSettings({ split: 'nonsense' }).split, 'single');
eq('a blank label would print a bare number, so it is replaced',
  parseTaxSettings({ label: '   ' }).label, 'GST');
eq('the shape the retired action used to write is still readable',
  parseTaxSettings({ enabled: true, label: 'VAT', percent: 12 }).percent, 12);

console.log('\nTax — where it sits in the arithmetic');
// The order the settings screen states: concession first, then tax on what is
// left. Taxing the gross would charge tax on money nobody was asked for.
const discounted = applyConcessions(1000, [pc(20)]).net;
eq('a head discounted to 800 is taxed on 800', taxOn(discounted, 5, 'exclusive').tax, 40);
eq('and the family owes 840', taxOn(discounted, 5, 'exclusive').payable, 840);

/* -------------------------------------------------------------------------- */
/* Moving a child between fee categories, after money has come in (0274)      */
/* -------------------------------------------------------------------------- */

/*
 * The rules this section exists for. A category move re-prices a year that has
 * been partly paid for, and there are exactly two ways to get it wrong, both
 * silent:
 *
 *   place too little — the family is shown owing a year they have paid, and
 *   the difference sits in the day book with nothing to say what it settled
 *
 *   place too much — instalments read as settled by money the school does not
 *   hold, and the excess never becomes the refund somebody is owed
 *
 * Every assertion below is one or the other.
 */

const HEAD_A = 'head-tuition';
const HEAD_B = 'head-transport';

function newLine(
  feeTypeId: string,
  installmentId: string | null,
  capacity: number,
  sortOrder: number,
): TargetLine {
  return {
    feeTypeId,
    installmentId,
    adhocChargeId: null,
    headName: feeTypeId,
    installmentName: installmentId,
    capacity,
    sortOrder,
  };
}

function paidFor(feeTypeId: string, installmentId: string | null, amount: number): PaidLine {
  return { feeTypeId, installmentId, adhocChargeId: null, amount };
}

console.log('\nReallocation — money stays where the family put it');

// The ordinary move: same plan, cheaper category. Two terms paid, two terms
// still charged, and both payments stay on their own line.
const samePlan = planReallocation({
  collected: 6000,
  paid: [paidFor(HEAD_A, 'q1', 3000), paidFor(HEAD_A, 'q2', 3000)],
  targets: [newLine(HEAD_A, 'q1', 2000, 0), newLine(HEAD_A, 'q2', 2000, 1)],
});
eq('what the new list has room for is re-attached', samePlan.reallocated, 4000);
eq('and the rest is excess, not a line nobody paid for', samePlan.excess, 2000);
eq('Q1 is settled to its new price', samePlan.lines[0].reallocated, 2000);
eq('never beyond it', samePlan.lines[0].pending, 0);

// The case the whole feature is named for: ₹10,000 in, a category charging
// ₹5,000, so ₹5,000 has to go back.
const excessive = planReallocation({
  collected: 10000,
  paid: [paidFor(HEAD_A, null, 10000)],
  targets: [newLine(HEAD_A, null, 5000, 0)],
});
eq('ten thousand against a five thousand year re-attaches five', excessive.reallocated, 5000);
eq('and refunds five', excessive.excess, 5000);
eq('with nothing left owing', excessive.pending, 0);

console.log('\nReallocation — when the new plan redraws the instalments');

// Four terms under General, two under Staff Ward. The money was paid for
// Tuition and stays on Tuition, even though no line it was paid for survives.
const redrawn = planReallocation({
  collected: 6000,
  paid: [paidFor(HEAD_A, 'q1', 3000), paidFor(HEAD_A, 'q2', 3000)],
  targets: [newLine(HEAD_A, 'h1', 4000, 0), newLine(HEAD_A, 'h2', 4000, 1)],
});
eq('every rupee stays on the head it was paid for', redrawn.reallocated, 6000);
eq('the earliest line is settled first', redrawn.lines[0].reallocated, 4000);
eq('and the remainder falls to the next', redrawn.lines[1].reallocated, 2000);
eq('what moved off its own line is reported', redrawn.moved, 6000);

// A head the new category does not charge at all. The money does not vanish and
// is not refunded while something is still open — it goes to what is open.
const droppedHead = planReallocation({
  collected: 5000,
  paid: [paidFor(HEAD_B, 'q1', 5000)],
  targets: [newLine(HEAD_A, 'q1', 8000, 0)],
});
eq('money paid for a head nobody charges now settles what is open',
  droppedHead.lines[0].reallocated, 5000);
eq('and none of it is refunded while the family still owes', droppedHead.excess, 0);
eq('the balance is what is left of the new bill', droppedHead.pending, 3000);

console.log('\nReallocation — the pool is what the school HOLDS');

// A receipt written as a round figure "towards fees" allocates nothing. The
// move is the one moment that money can be attached to a line honestly.
const unattributed = planReallocation({
  collected: 4000,
  paid: [],
  targets: [newLine(HEAD_A, 'q1', 2500, 0), newLine(HEAD_A, 'q2', 2500, 1)],
});
eq('unallocated money is placed, oldest line first', unattributed.lines[0].reallocated, 2500);
eq('and then the next', unattributed.lines[1].reallocated, 1500);

// The opposite: allocation rows worth more than the school still holds, because
// part of the receipt has already been refunded. Placing them all would settle
// instalments with money that has left the building.
const partlyRefunded = planReallocation({
  collected: 6000,
  paid: [paidFor(HEAD_A, 'q1', 5000), paidFor(HEAD_A, 'q2', 5000)],
  targets: [newLine(HEAD_A, 'q1', 5000, 0), newLine(HEAD_A, 'q2', 5000, 1)],
});
eq('never more than is held is placed', partlyRefunded.reallocated, 6000);
eq('and the shortfall shows as owing', partlyRefunded.pending, 4000);

console.log('\nReallocation — it cannot invent or lose money');
eq('placed plus refunded is exactly what was collected',
  samePlan.reallocated + samePlan.excess, samePlan.collected);
eq('a category that prices nothing refunds the lot',
  planReallocation({ collected: 7000, paid: [paidFor(HEAD_A, 'q1', 7000)], targets: [] }).excess, 7000);
eq('nothing collected places nothing',
  planReallocation({ collected: 0, paid: [], targets: [newLine(HEAD_A, 'q1', 5000, 0)] }).reallocated,
  0);
// Paise, not floats: three ₹0.10 lines must not come to 0.30000000000000004.
eq('the arithmetic is done in paise',
  planReallocation({
    collected: 0.3,
    paid: [],
    targets: [newLine(HEAD_A, 'q1', 0.1, 0), newLine(HEAD_A, 'q2', 0.1, 1), newLine(HEAD_A, 'q3', 0.1, 2)],
  }).reallocated,
  0.3);

console.log('\nReallocation — cutting the plan into receipt rows');

// Two part payments of ₹3,000 covering the ₹6,000 that came in above.
const purse: ReceiptRoom[] = [
  { id: 'r1', amount: 3000, claimed: 0, paidOn: '2026-04-10' },
  { id: 'r2', amount: 3000, claimed: 0, paidOn: '2026-07-10' },
];

const writes = splitAcrossReceipts(samePlan.lines, purse);
// Q1 comes out of April alone; Q2 exhausts April and finishes in July.
eq('a line settled by two receipts is two rows', writes.length, 3);
eq('every row is drawn oldest first', writes[0].receiptId, 'r1');
eq('and no receipt carries more than it collected',
  writes.filter((w) => w.receiptId === 'r1').reduce((sum, w) => sum + w.amount, 0) <= 3000, true);
eq('the rows add up to the plan',
  writes.reduce((sum, w) => sum + w.amount, 0), samePlan.reallocated);

const { refunds, unplaced } = planRefunds(samePlan.excess, purse, writes);
eq('the excess is placed in full', unplaced, 0);
eq('and comes off the newest money first', refunds[0].receiptId, 'r2');
eq('for exactly the excess',
  refunds.reduce((sum, r) => sum + r.amount, 0), samePlan.excess);

// A refund already claiming a receipt leaves it with less room, and 0067 counts
// that claim — so a plan that ignored it would be refused at commit.
const claimedPurse: ReceiptRoom[] = [
  { id: 'r1', amount: 10000, claimed: 4000, paidOn: '2026-04-10' },
];
const claimedWrites = splitAcrossReceipts(
  [{ feeTypeId: HEAD_A, installmentId: 'q1', adhocChargeId: null, reallocated: 9000 }],
  claimedPurse,
);
eq('a receipt already being refunded carries only what is left',
  claimedWrites.reduce((sum, w) => sum + w.amount, 0), 6000);

/* -------------------------------------------------------------------------
 * Arrears carried forward (0275)
 *
 * The gate is what stops a counter, so it is the one rule in this feature that
 * has to be provably right: it is checked in the browser AND in
 * `recordStudentFee`, from this same function, and a disagreement between the
 * two is a clerk told one thing by the screen and another by a failed save.
 * ------------------------------------------------------------------------- */
console.log('\nArrears brought forward (0275)');

const rupees = (value: number) => `INR ${value.toFixed(2)}`;

const year = (id: string, name: string, endsOn: string, fee: number, fine: number): ArrearYear => ({
  studentId: `stu-${id}`,
  sessionId: id,
  sessionName: name,
  endsOn,
  lines: [],
  fee,
  fine,
  total: fee + fine,
});

const y2526 = year('s1', '2025-26', '2026-03-31', 1200, 0);
const y2627 = year('s2', '2026-27', '2027-03-31', 4000, 300);

eq('a year owes its fee and its frozen fine', y2627.total, 4300);
eq('two open years add up', arrearsTotal([y2526, y2627]), 5500);

// Oldest first is the ORDER the money is asked for in, so it cannot depend on
// the order the loader happened to return the years in.
eq('years are read oldest first, whatever order they arrive in',
  arrearYearsOldestFirst([y2627, y2526]).map((y) => y.sessionName),
  ['2025-26', '2026-27']);

// The key carries the year, and has to: `fee_types` are school-level, so
// "Tuition charged for the year" is the same head with the same null instalment
// in both years. Keyed without it, one payment would close both.
const yearCharged = { feeTypeId: 'tuition', installmentId: null, adhocChargeId: null };
eq('one head charged for two years is two keys',
  arrearKey('s1', yearCharged) === arrearKey('s2', yearCharged), false);
eq('and an adhoc charge is keyed by the charge, not the head',
  arrearKey('s1', { feeTypeId: 'breakage', installmentId: null, adhocChargeId: 'c1' }) ===
    arrearKey('s1', { feeTypeId: 'breakage', installmentId: null, adhocChargeId: 'c2' }),
  false);

const gate = (enabled: boolean, outstanding: number, years: ArrearYear[] = [y2526, y2627]) =>
  arrearsBlock({ enabled, outstanding, years, format: rupees });

eq('the rule off never blocks, however much is owed', gate(false, 5500), null);
eq('nothing owed never blocks', gate(true, 0), null);
eq('a negative remainder never blocks', gate(true, -50), null);

// The whole point: a payment that clears the arrears and starts this year is
// measured on what is LEFT, so it passes. Measuring the screen's opening figure
// would make the rule impossible to satisfy in one visit.
eq('a receipt that clears the arrears may take this year too', gate(true, 0, [y2526, y2627]), null);
eq('a receipt that clears only part of them is refused',
  typeof gate(true, 1200) === 'string', true);

// Float noise is not an arrear. A counter stopped by a twentieth of a paisa is
// a counter nobody can use.
eq('a remainder below half a paisa is not an arrear', gate(true, 0.004), null);
eq('but half a paisa is', typeof gate(true, 0.005) === 'string', true);

const message = gate(true, 5500) ?? '';
eq('the refusal quotes what is left', message.includes(rupees(5500)), true);
eq('and names both years, oldest first',
  message.indexOf('2025-26') < message.indexOf('2026-27') && message.includes('2026-27'),
  true);
eq('a year that owes nothing is not named',
  (gate(true, 4300, [year('s0', '2024-25', '2025-03-31', 0, 0), y2627]) ?? '').includes('2024-25'),
  false);

/* -------------------------------------------------------------------------- */
/* One payment, several modes (0317)                                          */
/*                                                                            */
/* The legs of a receipt are the only breakdown a cash box can be counted      */
/* against, so the arithmetic deciding whether a split is takeable belongs     */
/* here rather than in a screen: the counter and `recordStudentFee` both run   */
/* this one function, and a bursar reconciling a drawer is relying on it.      */
/* -------------------------------------------------------------------------- */

console.log('\nSplit tender (0317)');

const splitRules = {
  modes: ['cash', 'cheque', 'online', 'card'],
  require_reference: false,
  require_bank: false,
  require_allocation: false,
  allow_inactive: true,
  block_on_arrears: false,
} as never;

const leg = (mode: string, amount: number, reference: string | null = null): TenderLeg =>
  ({
    payment_mode: mode,
    amount,
    reference_no: reference,
    instrument_date: null,
    instrument_bank: null,
    bank_account_id: null,
  }) as TenderLeg;

const legsOf = (...parts: TenderLeg[]) => validateTenders(parts, splitRules, 10000, '2026-09-05');

// The case the whole feature exists for: ₹2,000 across the counter and ₹8,000
// transferred, against one ₹10,000 bill.
eq('cash and a transfer adding up are takeable',
  tendersBroken(legsOf(leg('cash', 2000), leg('online', 8000, 'UTR1'))), false);

// Exactly, not "at most". A receipt whose parts fall short is a receipt that
// cannot account for itself, which defeats the only purpose legs have.
eq('parts that fall short are refused',
  tendersBroken(legsOf(leg('cash', 2000), leg('online', 7000, 'UTR1'))), true);
eq('and parts that overshoot are refused',
  tendersBroken(legsOf(leg('cash', 2000), leg('online', 9000, 'UTR1'))), true);
eq('the shortfall is quoted, not merely flagged',
  (legsOf(leg('cash', 2000), leg('online', 7000, 'UTR1')).split ?? '').includes('1000.00'), true);

// Paise, not floats. Three parts that add up exactly must not be refused over a
// hundredth of a rupee that exists only in binary floating point.
eq('three parts adding up in paise are takeable',
  tendersBroken(
    validateTenders(
      [leg('cash', 33.33), leg('online', 33.33, 'U'), leg('card', 33.34, 'C')],
      splitRules,
      100,
      '2026-09-05',
    ),
  ),
  false);
eq('and tenderTotal agrees with them',
  tenderTotal([leg('cash', 33.33), leg('online', 33.33), leg('card', 33.34)]), 100);

// One part is not a split — it is a single-mode payment described twice, with
// the receipt's own mode left free to drift from it.
eq('one part is not a split', tendersBroken(legsOf(leg('cash', 10000))), true);
eq('more parts than the ceiling are refused',
  tendersBroken(
    validateTenders(
      Array.from({ length: MAX_TENDERS + 1 }, () => leg('cash', 1000)),
      splitRules,
      (MAX_TENDERS + 1) * 1000,
      '2026-09-05',
    ),
  ),
  true);

// A mode the school does not take is refused on its own leg — the receipt's own
// mode check cannot see the smaller half of a split.
eq('a mode the school does not take is refused on its own part',
  legsOf(leg('cash', 2000), leg('qr', 8000, 'U')).legs[1] !== undefined, true);

// Each part is held to what ITS mode asks for, not to the receipt's.
eq('a cash part may not carry a reference',
  legsOf(leg('cash', 2000, 'X1'), leg('online', 8000, 'U')).legs[0] !== undefined, true);

// The same cheque number twice inside one payment is a clerk who meant to type
// two — and the school's cross-receipt rule cannot see inside one receipt.
eq('the same reference twice in one payment is refused',
  legsOf(leg('cheque', 2000, '004417'), leg('cheque', 8000, '004417')).legs[1] !== undefined, true);
eq('and the message points at the part it clashes with',
  (legsOf(leg('cheque', 2000, '004417'), leg('cheque', 8000, '004417')).legs[1] ?? '').includes(
    'part 1',
  ),
  true);

// The receipt is filed under its largest part — the value every existing
// report, filter, receipt design and merge field reads.
eq('the receipt is filed under its largest part',
  dominantMode([leg('cash', 2000), leg('online', 8000)]), 'online');
eq('a tie goes to the part entered first, so the answer is stable',
  dominantMode([leg('cash', 5000), leg('online', 5000)]), 'cash');
eq('no parts names no mode', dominantMode([]), null);

// The two payments that cannot be split at all, refused before the panel opens
// rather than at the save.
const blockedSplit = (o: Record<string, unknown>) =>
  typeof splitBlocked({
    fromWallet: false,
    pooled: false,
    modes: ['cash', 'online'],
    ...o,
  } as never) === 'string';

eq('an ordinary payment may be split', blockedSplit({}), false);
eq('a wallet payment may not — the balance is debited for the whole receipt',
  blockedSplit({ fromWallet: true }), true);
eq('a pooled cheque may not — the instrument is drawn for the whole receipt',
  blockedSplit({ pooled: true }), true);
eq('a school taking one mode has nothing to split across',
  blockedSplit({ modes: ['cash'] }), true);

console.log(
  failed === 0
    ? '\nG7: PASS — the fee arithmetic holds.\n'
    : `\nG7: FAIL — ${failed} rule(s) broken.\n`,
);
process.exit(failed === 0 ? 0 : 1);
