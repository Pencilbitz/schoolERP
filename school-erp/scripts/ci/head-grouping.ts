/**
 * G12 — heads that print as one line.
 *
 * `fee_types.label` decides which heads a family's documents itemise together
 * (0288). Three surfaces apply the rule — the receipt, the challan and the fee
 * card — and the failure mode is quiet: a receipt that names the wrong head, or
 * drops one, or double-counts a merged line, still adds up to a plausible
 * number on a document somebody is holding.
 *
 * `src/features/fees/head-grouping.ts` has no database client and no
 * `server-only`, precisely so this file can call it directly.
 *
 *   node --experimental-strip-types scripts/ci/head-grouping.ts
 */
import {
  headDisplayNames,
  headGroupKey,
  mergeInOrder,
  sharedRate,
} from '../../src/features/fees/head-grouping.ts';

let failed = 0;
function eq(label: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(
    `  ${ok ? '✓' : '✗'} ${label}${ok ? '' : `  got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`,
  );
}

console.log('\nWhich heads group at all');

const tuition = { id: 'a', name: 'Tuition Fee', label: 'tuition', sortOrder: 1 };
const composite = { id: 'b', name: 'Composite Fee', label: 'Tuition', sortOrder: 4 };
const transport = { id: 'c', name: 'Transport Fee', label: null, sortOrder: 3 };
const activity = { id: 'd', name: 'Activity Fee', label: '   ', sortOrder: 2 };

eq('a label groups regardless of case and space',
  headGroupKey(tuition) === headGroupKey(composite), true);
eq('two unlabelled heads never group with each other',
  headGroupKey(transport) === headGroupKey(activity), false);
eq('a whitespace-only label is no label',
  headGroupKey(activity), 'head:d');
eq('an unlabelled head keys on itself, not on the empty string',
  headGroupKey(transport), 'head:c');

console.log('\nWhich word the group prints under');

/*
 * The LABEL, on every fee document (0542). 0288 printed one member's real name
 * here and the school that sets the labels asked for the opposite: a line
 * merging "Tuition Fee" and "Composite Fee" headed "Tuition Fee" reads as though
 * the composite half were missing.
 */
const names = headDisplayNames([composite, tuition, transport, activity]);

eq('a labelled group prints the label, not a member’s name', names.get('a'), 'tuition');
eq('and every member of the group reads the same', names.get('b'), 'tuition');
eq('an unlabelled head prints its own name — there is no other word',
  names.get('c'), 'Transport Fee');
eq('a whitespace-only label is no label, so the name prints',
  names.get('d'), 'Activity Fee');
eq('an unlabelled head is in the map too, so no caller needs a fallback',
  names.has('d'), true);

// A label is what a school typed, not what this module thinks it should have
// typed: "PTA fund" title-cased comes back "Pta Fund", and a document is not the
// place to guess. Only the surrounding space goes, because `headGroupKey` trims
// when it decides the group and the two must agree.
eq('a school’s own spelling is printed verbatim',
  headDisplayNames([{ id: 'v', name: 'PTA Fee', label: 'PTA fund', sortOrder: 1 }]).get('v'),
  'PTA fund');
eq('but a label typed with a stray space does not print one',
  headDisplayNames([{ id: 'w', name: 'Bus Fee', label: '  Transport  ', sortOrder: 1 }]).get('w'),
  'Transport');

/*
 * Which SPELLING of a shared label wins has to be as fixed as which name did.
 * `Tuition` and `tuition` are one group, so the group holds two spellings and
 * must choose — and a receipt is read beside the challan it settles and beside
 * last term's receipt.
 */
eq('the lowest sort order decides the spelling, not the first seen',
  names.get('a'), headDisplayNames([tuition, composite]).get('a'));

const tied = headDisplayNames([
  { id: 'y', name: 'Zeta Fee', label: 'Zed', sortOrder: 2 },
  { id: 'z', name: 'Alpha Fee', label: 'Aye', sortOrder: 2 },
]);
eq('two heads that do not share a label each keep their own', tied.get('y'), 'Zed');
eq('and the other keeps its own too', tied.get('z'), 'Aye');

// The name must not follow the money: a name that moved with whichever head was
// larger today would print differently on every document it appeared on.
const spelling = headDisplayNames([
  { id: 'p', name: 'Composite Fee', label: 'Tuition', sortOrder: 4 },
  { id: 'q', name: 'Tuition Fee', label: 'tuition', sortOrder: 1 },
]);
eq('a tie-break exists and is fixed, so the choice cannot drift',
  spelling.get('p'), 'tuition');
eq('and both members of the group read it identically',
  spelling.get('p'), spelling.get('q'));

console.log('\nMerging the lines');

interface Line { key: string; amount: number; tax: number; rate: number }
const merged = mergeInOrder<Line>(
  [
    { key: 'tuition|q1', amount: 3000, tax: 0, rate: 0 },
    { key: 'transport|q1', amount: 1200, tax: 60, rate: 5 },
    { key: 'tuition|q1', amount: 400, tax: 0, rate: 0 },
    { key: 'tuition|q2', amount: 3000, tax: 0, rate: 0 },
  ],
  (line) => line.key,
  (held, next) => ({
    ...held,
    amount: held.amount + next.amount,
    tax: held.tax + next.tax,
    rate: sharedRate(held.rate, next.rate),
  }),
);

eq('four rows become three lines', merged.length, 3);
eq('the two tuition rows add up', merged[0].amount, 3400);
eq('the order is first appearance, not the order they merged in',
  merged.map((line) => line.key), ['tuition|q1', 'transport|q1', 'tuition|q2']);
eq('nothing is lost — the merged total equals the raw total',
  merged.reduce((sum, line) => sum + line.amount, 0), 7600);

console.log('\nThe tax rate on a merged line');

eq('two lines at one rate keep it', sharedRate(18, 18), 18);
// Two heads under one label may be taxed differently, and the merged line then
// has no rate it can honestly print — the same rule the receipt footer already
// applies to a receipt settling heads at two rates.
eq('two lines at different rates print no rate at all', sharedRate(5, 18), 0);
eq('an exempt head merged with a taxed one prints no rate', sharedRate(0, 18), 0);
eq('a missing rate reads as nothing charged', sharedRate(undefined, undefined), 0);

console.log(
  failed === 0
    ? '\nG12: PASS — labelled heads print as one line, under their label, and still add up.\n'
    : `\nG12: FAIL — ${failed} rule(s) broken.\n`,
);
process.exit(failed === 0 ? 0 : 1);
