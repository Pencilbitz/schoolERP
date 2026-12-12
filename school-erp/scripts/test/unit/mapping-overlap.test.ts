/**
 * Two report cards may never both be reachable for one class on one assessment
 * — the rule, pinned down where 0575 widened it.
 *
 * ── What 0575 changed underneath it ───────────────────────────────────────
 * A design used to claim ONE term or ONE assessment (scalar columns); it may
 * now claim sets of either. The overlap test went from scalar equality to set
 * intersection, and the two ways that generalisation goes wrong are opposite
 * and both quiet:
 *
 *   too wide — a Term I card and a Term II card reported as a clash. The save
 *   is refused with a rival named, and the school cannot see why, because the
 *   two are genuinely about different occasions.
 *
 *   too narrow — two cards sharing one unit test NOT reported. Both save, and
 *   which one a family receives depends on scoring order, which is the exact
 *   coin toss the rule exists to forbid.
 *
 * The scalar fold matters too: a card saved before 0575 carries only its
 * mirror columns, and it must clash exactly as it did the day it was saved.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  findClaimConflicts,
  type MappingClaim,
  type RivalClaim,
} from '@/features/templates/mapping-overlap';

const TERM_1 = 'term-1';
const TERM_2 = 'term-2';
const UT1 = 'ut1';
const UT2 = 'ut2';
const ANNUAL = 'annual';

/** ut1 and ut2 sit in Term 1; the annual sits in Term 2. */
const TERM_OF_EXAM = new Map<string, string | null>([
  [UT1, TERM_1],
  [UT2, TERM_1],
  [ANNUAL, TERM_2],
]);

const claim = (over: Partial<MappingClaim>): MappingClaim => ({
  classIds: [],
  headIds: [],
  ...over,
});

const rival = (id: string, over: Partial<MappingClaim>): RivalClaim => ({
  id,
  name: id,
  ...claim(over),
});

const clashes = (mine: MappingClaim, theirs: RivalClaim) =>
  findClaimConflicts('report_card', mine, [theirs], TERM_OF_EXAM).length > 0;

test('two cards sharing one assessment clash, on any member of either set', () => {
  assert.ok(
    clashes(claim({ examIds: [UT1, UT2] }), rival('r', { examIds: [UT2] })),
    'ut2 is in both sets',
  );
  assert.ok(
    clashes(claim({ examIds: [UT2] }), rival('r', { examIds: [UT1, UT2] })),
    'and it is symmetric',
  );
});

test('two cards naming disjoint assessments never clash', () => {
  assert.ok(!clashes(claim({ examIds: [UT1] }), rival('r', { examIds: [UT2] })));
  // Even across fifty classes in common — the occasions are different.
  assert.ok(
    !clashes(
      claim({ examIds: [UT1], classIds: ['c1'] }),
      rival('r', { examIds: [UT2], classIds: ['c1'] }),
    ),
  );
});

test('a term card clashes with an assessment card inside that term, and only there', () => {
  assert.ok(
    clashes(claim({ termIds: [TERM_1] }), rival('r', { examIds: [UT1] })),
    'ut1 sits in Term 1',
  );
  assert.ok(
    !clashes(claim({ termIds: [TERM_2] }), rival('r', { examIds: [UT1] })),
    'ut1 does not sit in Term 2',
  );
  assert.ok(
    clashes(claim({ examIds: [ANNUAL] }), rival('r', { termIds: [TERM_2] })),
    'the other direction reads the same map',
  );
});

test('term sets clash only where they intersect', () => {
  assert.ok(clashes(claim({ termIds: [TERM_1, TERM_2] }), rival('r', { termIds: [TERM_2] })));
  assert.ok(!clashes(claim({ termIds: [TERM_1] }), rival('r', { termIds: [TERM_2] })));
});

test('a card claiming nothing reaches every occasion, so it clashes with anything', () => {
  assert.ok(clashes(claim({}), rival('r', { examIds: [UT1] })));
  assert.ok(clashes(claim({ examIds: [UT1] }), rival('r', {})));
  assert.ok(clashes(claim({}), rival('r', {})));
});

test('an assessment the term map has never heard of stays a clash', () => {
  // Conservative on purpose: letting it through is two cards for one child,
  // and a refusal is the failure a school notices and can act on.
  assert.ok(clashes(claim({ examIds: ['exam-unknown'] }), rival('r', { termIds: [TERM_1] })));
});

test('a pre-0575 card — scalar only — clashes exactly as it always did', () => {
  // The mirror folds into a one-member set; no sets given at all.
  assert.ok(
    clashes(claim({ examId: UT1 }), rival('r', { examId: UT1 })),
    'same assessment, both scalar',
  );
  assert.ok(
    !clashes(claim({ examId: UT1 }), rival('r', { examId: UT2 })),
    'different assessments, both scalar',
  );
  assert.ok(
    clashes(claim({ examIds: [UT1, UT2] }), rival('r', { examId: UT2 })),
    'a set meets a scalar mirror',
  );
  assert.ok(
    !clashes(claim({ termId: TERM_2 }), rival('r', { examId: UT1 })),
    'a Term 2 scalar card and a Term 1 assessment are different occasions',
  );
});

test('classes still narrow a clash away, and empty still means every class', () => {
  const sameOccasion = { examIds: [UT1] };
  assert.ok(
    !clashes(
      claim({ ...sameOccasion, classIds: ['c1'] }),
      rival('r', { ...sameOccasion, classIds: ['c2'] }),
    ),
    'different classes on the same assessment coexist',
  );
  assert.ok(
    clashes(claim({ ...sameOccasion, classIds: ['c1'] }), rival('r', { ...sameOccasion })),
    'a rival naming no classes serves every one, including c1',
  );
});
